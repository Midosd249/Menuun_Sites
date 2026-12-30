// Batch 7: booking root-cause regression, specific error copy, Web Push
// (payload privacy, subscription validation, RFC 8291/8292 crypto), AI
// guard with verified slots, and PGlite behaviour simulating the live
// broken state (missing private.hash_client_ip) then the repair.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  bookingErrorKind, bookingErrorMessage, nearestAlternativeSlots,
  parseRetryAfterSeconds, rateLimitMessage,
} from "../lib/booking-errors.mjs";
import { buildPushPayload, validatePushSubscription } from "../lib/push.mjs";
import { validateAssistantAnswer } from "../lib/ai-guard.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const migration = readFileSync(
  join(root, "supabase/migrations/20270104090000_batch7_booking_fix_push_ai.sql"),
  "utf8",
);

test("every booking failure kind has specific Arabic and English copy", () => {
  const cases = [
    [{ message: "APPOINTMENT_CONFLICT", code: "23P01" }, "conflict"],
    [{ message: "exclusion_violation" }, "conflict"],
    [{ message: "INVALID_APPOINTMENT_TIME" }, "outside_hours"],
    [{ message: "SALON_NOT_AVAILABLE" }, "salon_unavailable"],
    [{ message: "SERVICE_NOT_AVAILABLE" }, "service_unavailable"],
    [{ message: "BARBER_DOES_NOT_OFFER_SERVICE" }, "barber_unavailable"],
    [{ message: "INVALID_CUSTOMER_NAME" }, "invalid_name"],
    [{ message: "INVALID_CUSTOMER_PHONE" }, "invalid_phone"],
    [{ message: "CUSTOMER_NOTE_TOO_LONG" }, "note_too_long"],
    [{ message: "SALON_SUBSCRIPTION_INACTIVE" }, "subscription_inactive"],
    [{ message: "BOOKING_RATE_LIMITED" }, "rate_limited"],
    [{ message: "Failed to fetch" }, "network"],
    [new TypeError("fetch failed"), "network"],
    [{ message: "function private.hash_client_ip(text, text) does not exist", code: "42883" }, "server"],
    [{ message: "something else", code: "22023" }, "invalid_request"],
  ];
  const arabic = new Set();
  for (const [error, kind] of cases) {
    assert.equal(bookingErrorKind(error), kind, JSON.stringify(error));
    const ar = bookingErrorMessage(error, false);
    const en = bookingErrorMessage(error, true);
    assert.equal(ar.kind, kind);
    assert.ok(ar.text.length > 15 && /[؀-ۿ]/.test(ar.text), ar.text);
    assert.ok(en.text.length > 15 && !/[؀-ۿ]/.test(en.text), en.text);
    assert.ok(!ar.text.includes("hash_client_ip"), "raw DB text must never leak");
    arabic.add(ar.text);
  }
  assert.equal(arabic.size, cases.length - 2, "messages are distinct per kind");
});

test("rate limit copy carries the real wait from the error detail", () => {
  const error = {
    message: "BOOKING_RATE_LIMITED",
    details: JSON.stringify({ retry_after_seconds: 1500 }),
  };
  assert.equal(parseRetryAfterSeconds(error), 1500);
  assert.match(bookingErrorMessage(error, false).text, /25 دقائق/);
  assert.match(bookingErrorMessage(error, true).text, /25 minutes/);
  assert.match(rateLimitMessage(60, false), /دقيقة/);
  assert.match(rateLimitMessage(null, true), /wait a while/);
});

test("nearest alternatives are the closest real slots, deduped and sorted", () => {
  const base = Date.now() + 86400_000;
  const slot = (offsetMin, barber = "سمير") => ({
    starts_at: new Date(base + offsetMin * 60_000).toISOString(),
    barber_id: barber, barber_name: barber,
  });
  const wanted = slot(0).starts_at;
  const alternatives = nearestAlternativeSlots(
    [slot(120), slot(30), slot(-30), slot(30, "خالد"), slot(600), slot(0)],
    wanted, 3,
  );
  assert.deepEqual(
    alternatives.map((s) => s.starts_at),
    [slot(-30).starts_at, slot(30).starts_at, slot(120).starts_at],
  );
});

test("push payloads never carry client name, phone or service", () => {
  for (const kind of ["booking_created", "client_cancelled", "reminder_due", "test"]) {
    for (const locale of ["ar", "en"]) {
      const payload = buildPushPayload({ kind, salonName: "أتيليه 09", locale });
      const text = JSON.stringify(payload);
      assert.ok(!/فؤاد|0549598317|قص ولحية/.test(text), text);
      assert.ok(payload.title && payload.body && payload.url.startsWith("/owner"));
    }
  }
});

test("push subscription validation rejects junk and accepts a real shape", () => {
  const ecdh = crypto.createECDH("prime256v1");
  const point = ecdh.generateKeys();
  const good = {
    endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
    keys: {
      p256dh: point.toString("base64url"),
      auth: crypto.randomBytes(16).toString("base64url"),
    },
  };
  assert.ok(validatePushSubscription(good));
  assert.equal(validatePushSubscription({ ...good, endpoint: "http://x.example/p" }), null);
  assert.equal(validatePushSubscription({ endpoint: good.endpoint, keys: { p256dh: "AA", auth: good.keys.auth } }), null);
  assert.equal(validatePushSubscription(null), null);
});

test("web push encryption round-trips and VAPID JWT verifies (RFC 8291/8292)", async () => {
  const vapid = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pubJwk = vapid.publicKey.export({ format: "jwk" });
  const privJwk = vapid.privateKey.export({ format: "jwk" });
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(pubJwk.x, "base64url"),
    Buffer.from(pubJwk.y, "base64url"),
  ]);
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = point.toString("base64url");
  process.env.VAPID_PRIVATE_KEY = privJwk.d;
  const { encryptPushPayload, vapidAuthorization, sendWebPush } =
    await import("../lib/push-server.mjs");

  const ua = crypto.createECDH("prime256v1");
  const uaPublic = ua.generateKeys();
  const authSecret = crypto.randomBytes(16);
  const subscription = {
    endpoint: "https://push.example.com/send/xyz",
    p256dh: uaPublic.toString("base64url"),
    auth: authSecret.toString("base64url"),
  };
  const payload = buildPushPayload({ kind: "booking_created", salonName: "أتيليه 09" });
  const body = encryptPushPayload(subscription, JSON.stringify(payload));

  // Decrypt as the user agent would.
  const salt = body.subarray(0, 16);
  const keyLen = body[20];
  const asPublic = body.subarray(21, 21 + keyLen);
  const ciphertext = body.subarray(21 + keyLen);
  const shared = ua.computeSecret(asPublic);
  const hkdf = (s, ikm, info, len) =>
    Buffer.from(crypto.hkdfSync("sha256", ikm, s, info, len));
  const ikm = hkdf(authSecret, shared, Buffer.concat([
    Buffer.from("WebPush: info\0"), uaPublic, asPublic,
  ]), 32);
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
  const decipher = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const plain = Buffer.concat([
    decipher.update(ciphertext.subarray(0, ciphertext.length - 16)),
    decipher.final(),
  ]);
  assert.equal(plain[plain.length - 1], 2, "padding delimiter");
  assert.deepEqual(
    JSON.parse(plain.subarray(0, plain.length - 1).toString("utf8")),
    payload,
  );

  const authorization = vapidAuthorization(subscription.endpoint);
  const jwt = authorization.match(/vapid t=([^,]+), k=(.+)/);
  assert.ok(jwt, authorization);
  const [header, claims, signature] = jwt[1].split(".");
  assert.equal(JSON.parse(Buffer.from(claims, "base64url")).aud, "https://push.example.com");
  assert.ok(crypto.verify(
    "sha256", Buffer.from(`${header}.${claims}`),
    { key: vapid.publicKey, dsaEncoding: "ieee-p1363" },
    Buffer.from(signature, "base64url"),
  ));

  const gone = await sendWebPush(subscription, payload,
    async () => ({ status: 410 }));
  assert.deepEqual([gone.ok, gone.gone], [false, true]);
  const ok = await sendWebPush(subscription, payload,
    async () => ({ status: 201 }));
  assert.equal(ok.ok, true);
});

test("AI guard allows only verified slot times, rejects invented ones", () => {
  const salon = {
    timezone: "Asia/Riyadh", phone: "966549598317", whatsapp: null,
    services: [{ name_ar: "قص كلاسيكي", name_en: "Classic cut", price_sar: 60, duration_minutes: 30 }],
  };
  const slotIso = "2026-12-31T07:00:00.000Z"; // 10:00 Riyadh
  const good = validateAssistantAnswer(
    "يوجد موعد متاح الساعة 10:00 لخدمة قص كلاسيكي بسعر 60 ريالاً.",
    salon, { verifiedSlots: [slotIso] },
  );
  assert.equal(good.ok, true, JSON.stringify(good));
  const invented = validateAssistantAnswer(
    "يوجد موعد متاح الساعة 11:30 لخدمة قص كلاسيكي.",
    salon, { verifiedSlots: [slotIso] },
  );
  assert.equal(invented.ok, false);
  assert.ok(invented.reasons.includes("invented_availability"));
  const noSlots = validateAssistantAnswer(
    "يوجد موعد متاح الساعة 10:00.", salon, { verifiedSlots: [] },
  );
  assert.equal(noSlots.ok, false);
  const wrongPrice = validateAssistantAnswer(
    "قص كلاسيكي بسعر 45 ريالاً.", salon, { verifiedSlots: [slotIso] },
  );
  assert.equal(wrongPrice.ok, false);
});

test("batch7 migration contract: root fix, push RPCs, plan AI caps", () => {
  for (const needle of [
    "create table if not exists private.rate_limit_config",
    "create or replace function private.hash_client_ip",
    "retry_after_seconds",
    "create table if not exists private.push_subscriptions",
    "create table if not exists private.push_outbox",
    "appointments_enqueue_push",
    "current_actor_kind() = 'client_link'",
    "register_push_subscription",
    "list_my_push_subscriptions",
    "set_push_subscription_active",
    "delete_push_subscription",
    "claim_push_outbox",
    "complete_push_outbox",
    "enqueue_due_reminder_push",
    "when 'solo' then 20",
    "when 'growth' then 120",
  ]) {
    assert.ok(migration.includes(needle), needle);
  }
  // Push tables are RPC-only: no direct grants to API roles.
  assert.ok(!/grant[^;]*on table private\.push_(subscriptions|outbox)[^;]*to (anon|authenticated)/.test(migration));
});

async function loadPGlite() {
  const candidates = [];
  if (process.env.MENUUN_PGLITE_PATH) candidates.push(process.env.MENUUN_PGLITE_PATH);
  candidates.push("@electric-sql/pglite");
  for (const candidate of candidates) {
    try {
      const mod = await import(
        candidate.startsWith("/") ? pathToFileURL(candidate).href : candidate);
      const base = candidate.startsWith("/") ? dirname(candidate) : null;
      const contrib = async (name) => import(base
        ? pathToFileURL(join(base, "contrib", `${name}.js`)).href
        : `@electric-sql/pglite/contrib/${name}`);
      const { btree_gist } = await contrib("btree_gist");
      const { pgcrypto } = await contrib("pgcrypto");
      return { PGlite: mod.PGlite, extensions: { btree_gist, pgcrypto } };
    } catch { /* next */ }
  }
  return null;
}

test("batch7 behaviour (PGlite): live break reproduced, repair, push, AI caps", async (t) => {
  const loaded = await loadPGlite();
  if (!loaded) {
    t.skip("PGlite not available (set MENUUN_PGLITE_PATH)");
    return;
  }
  const db = new loaded.PGlite({ extensions: loaded.extensions });
  t.after(async () => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema extensions; create schema auth; create schema storage;
    create table auth.users(id uuid primary key, email varchar(255));
    create or replace function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('test.uid', true),'')::uuid $$;
    create table storage.buckets(id text primary key, name text,
      public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),
      bucket_id text, name text, owner uuid);
    create or replace function storage.foldername(text) returns text[]
      language sql immutable as $$ select string_to_array($1,'/') $$;
    create publication supabase_realtime;
  `);
  const files = readdirSync(join(root, "supabase/migrations"))
    .filter((f) => f.endsWith(".sql")).sort();
  // Cap before batch 8: hardening references batch-7 objects.
  for (const file of files.filter((f) => !f.includes("batch7") && f < "20270105090000")) {
    await db.exec(readFileSync(join(root, "supabase/migrations", file), "utf8"));
  }

  const q = async (text, params = []) => (await db.query(text, params)).rows;
  const one = async (text, params) => (await q(text, params))[0];
  const owner = "11111111-1111-1111-1111-111111111111";
  await q("insert into auth.users(id,email) values ($1,'o@x.sa')", [owner]);
  const salon = await one(
    `insert into public.salons(slug,name_ar,name_en,timezone,is_active,is_published,created_by)
     values ('atelier-09','أتيليه 09','Atelier 09','Asia/Riyadh',true,true,$1) returning id`,
    [owner]);
  await q("insert into public.salon_members(salon_id,user_id,role) values ($1,$2,'owner')",
    [salon.id, owner]);
  const service = await one(
    `insert into public.services(salon_id,name_ar,name_en,price_sar,duration_minutes)
     values ($1,'قص كلاسيكي','Classic cut',60,30) returning id`, [salon.id]);
  const barber = await one(
    `insert into public.barbers(salon_id,display_name) values ($1,'سمير') returning id`,
    [salon.id]);
  await q(
    `insert into public.business_hours(salon_id,weekday,opens_at,closes_at,is_closed)
     select $1, d, '10:00', '22:00', false from generate_series(0,6) d`, [salon.id]);
  await q("select set_config('request.headers', $1, false)",
    [JSON.stringify({ "x-forwarded-for": "203.0.113.10" })]);
  const day = new Date(Date.now() + 3 * 86400_000);
  const startIso = new Date(Date.UTC(
    day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 7)).toISOString();
  const book = (startsAt = startIso, phone = "0549598317") => one(
    `select public.request_salon_appointment_with_manage_link(
       'atelier-09', $1, $2, 'فؤاد السليمان', $3, $4, 'هل يمكن أن تتأخر') as result`,
    [service.id, barber.id, phone, startsAt]);

  // --- reproduce the live break: objects missing, booking fails 42883 ---
  await db.exec(`
    drop function private.hash_client_ip(text, text);
    drop table private.rate_limit_config;
  `);
  await assert.rejects(book(), /hash_client_ip.*does not exist/);
  assert.equal((await one("select count(*)::int as n from public.appointments")).n, 0);

  // --- apply batch 7 (twice: idempotent) and booking works end to end ---
  await db.exec(migration);
  await db.exec(migration);
  const serverSecret = "test-server-secret-0123456789abcdef0123456789";
  const secretHash = crypto.createHash("sha256").update(serverSecret).digest("hex");
  await q(`insert into private.server_secrets(key, secret_hash)
           values ('dispatch', $1) on conflict (key) do update
           set secret_hash = excluded.secret_hash`, [secretHash]);
  const booked = (await book()).result;
  assert.ok(booked.appointment_id && booked.manage_token, JSON.stringify(booked));
  assert.equal((await one(
    "select count(*)::int as n from private.booking_rate_events")).n, 1);

  // Conflict on the same slot is a specific, mappable error.
  await assert.rejects(book(), /APPOINTMENT_CONFLICT/);

  // --- push: register device, claim the booking_created row, complete ---
  await q("select set_config('test.uid', $1, false)", [owner]);
  const ecdh = crypto.createECDH("prime256v1");
  const point = ecdh.generateKeys().toString("base64url");
  const authSecret = crypto.randomBytes(16).toString("base64url");
  const registered = (await one(
    `select public.register_push_subscription($1,$2,$3,$4,'Test phone','ar') as result`,
    [salon.id, "https://fcm.googleapis.com/fcm/send/device1", point, authSecret])).result;
  assert.ok(registered.id);
  const devices = (await one(
    "select public.list_my_push_subscriptions($1) as result", [salon.id])).result;
  assert.equal(devices.length, 1);
  assert.ok(!JSON.stringify(devices).includes(point), "keys never listed");

  // B1: anon without the server secret is rejected everywhere.
  await q("select set_config('test.uid', '', false)");
  await assert.rejects(one(
    "select public.claim_push_outbox('atelier-09', null) as result"),
    /SERVER_SECRET_REQUIRED/);
  await assert.rejects(one(
    "select public.claim_push_outbox('atelier-09', 'wrong-secret-wrong-secret-wrong-1') as result"),
    /SERVER_SECRET_REQUIRED/);
  await assert.rejects(one(
    "select public.complete_push_outbox(gen_random_uuid(), '[]'::jsonb, null) as n"),
    /SERVER_SECRET_REQUIRED/);
  await assert.rejects(one(
    "select public.claim_ai_usage('atelier-09', null) as result"),
    /SERVER_SECRET_REQUIRED/);
  await q("select set_config('test.uid', $1, false)", [owner]);

  const claim = (await one(
    "select public.claim_push_outbox('atelier-09', $1) as result",
    [serverSecret])).result;
  assert.equal(claim.rows.length, 1);
  assert.equal(claim.rows[0].kind, "booking_created");
  assert.equal(claim.rows[0].subscriptions.length, 1);
  const done = await one(
    "select public.complete_push_outbox($1, $2::jsonb, $3) as n",
    [claim.claim_token, JSON.stringify([{
      outbox_id: claim.rows[0].outbox_id, ok: true,
      subscriptions: [{ id: registered.id, ok: true, gone: false }],
    }]), serverSecret]);
  assert.equal(done.n, 1);
  assert.equal((await one(
    "select status from private.push_outbox limit 1")).status, "sent");

  // Dead subscription cleanup on 410.
  const claim2 = (await one(
    `select public.enqueue_test_push($1) as result`, [salon.id])).result;
  assert.ok(claim2.outbox_id);
  const claim3 = (await one(
    "select public.claim_push_outbox('atelier-09', $1) as result",
    [serverSecret])).result;
  assert.equal(claim3.rows[0].kind, "test");
  await one("select public.complete_push_outbox($1, $2::jsonb, $3) as n",
    [claim3.claim_token, JSON.stringify([{
      outbox_id: claim3.rows[0].outbox_id, ok: true,
      subscriptions: [{ id: registered.id, ok: false, gone: true }],
    }]), serverSecret]);
  assert.equal((await one(
    "select count(*)::int as n from private.push_subscriptions")).n, 0);

  // B2: SSRF / poisoned subscriptions rejected at registration.
  await q("select set_config('test.uid', $1, false)", [owner]);
  for (const bad of [
    "https://169.254.169.254/latest/meta-data",
    "https://localhost:8443/push",
    "https://evil.example.com/push",
    "http://fcm.googleapis.com/fcm/send/x",
  ]) {
    await assert.rejects(one(
      `select public.register_push_subscription($1,$2,$3,$4,'x','ar') as result`,
      [salon.id, bad, point, authSecret]), /INVALID_PUSH_SUBSCRIPTION/, bad);
  }
  await assert.rejects(one(
    `select public.register_push_subscription($1,$2,'short',$3,'x','ar') as result`,
    [salon.id, "https://fcm.googleapis.com/fcm/send/device2", authSecret]),
    /INVALID_PUSH_SUBSCRIPTION/);

  // B3: test push reaches only the sender, even with another member device.
  const other = (await one(
    `insert into auth.users(id) values (gen_random_uuid()) returning id`)).id;
  await q(`insert into public.salon_members(salon_id,user_id,role,is_active)
           values ($1,$2,'manager',true)`, [salon.id, other]);
  const point2 = crypto.createECDH("prime256v1").generateKeys().toString("base64url");
  const ownerReg = (await one(
    `select public.register_push_subscription($1,$2,$3,$4,'Owner','ar') as result`,
    [salon.id, "https://fcm.googleapis.com/fcm/send/owner1", point, authSecret])).result;
  await q("select set_config('test.uid', $1, false)", [other]);
  await one(
    `select public.register_push_subscription($1,$2,$3,$4,'Other','ar') as result`,
    [salon.id, "https://fcm.googleapis.com/fcm/send/other1", point2, authSecret]);
  // Endpoint hijack by another member is refused.
  await assert.rejects(one(
    `select public.register_push_subscription($1,$2,$3,$4,'Hijack','ar') as result`,
    [salon.id, "https://fcm.googleapis.com/fcm/send/owner1", point2, authSecret]),
    /PUSH_ENDPOINT_IN_USE/);
  await q("select set_config('test.uid', $1, false)", [owner]);
  await one("select public.enqueue_test_push($1) as result", [salon.id]);
  const testClaim = (await one(
    "select public.claim_push_outbox('atelier-09', $1) as result",
    [serverSecret])).result;
  const testRow = testClaim.rows.find((row) => row.kind === "test");
  assert.equal(testRow.subscriptions.length, 1);
  assert.equal(testRow.subscriptions[0].id, ownerReg.id);

  // --- AI claim works again (hash repaired) and respects plan caps ---
  await q("select set_config('test.uid', '', false)");
  const aiClaim = (await one(
    "select public.claim_ai_usage('atelier-09', $1) as result",
    [serverSecret])).result;
  assert.ok(aiClaim.usage_id && aiClaim.record_token, JSON.stringify(aiClaim));

  // --- rate limit detail carries retry_after_seconds ---
  await db.exec(`
    insert into private.booking_rate_events (salon_id, ip_hash)
    select '${salon.id}',
           private.hash_client_ip('booking:${salon.id}', '203.0.113.10')
    from generate_series(1, 10);
  `);
  const laterIso = new Date(Date.parse(startIso) + 3600_000).toISOString();
  await assert.rejects(book(laterIso, "0551234567"), (error) => {
    assert.match(String(error.message), /BOOKING_RATE_LIMITED/);
    return true;
  });
});
