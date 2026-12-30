import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const root = new URL("..", import.meta.url).pathname;
const sql = readFileSync(
  join(root, "supabase/migrations/20270102090000_batch4_client_self_service.sql"),
  "utf8",
);
const lib = await import("../lib/manage-link.mjs");

const has = (needle) => assert.ok(sql.includes(needle), `missing: ${needle}`);
const lacks = (needle) =>
  assert.ok(!sql.includes(needle), `must not contain: ${needle}`);

// ---------------------------------------------------------------------------
// Library logic (mirrors the DB rules)
// ---------------------------------------------------------------------------

test("lib: token shape, generation, link build/extract", () => {
  const token = lib.generateManageToken((n) =>
    Array.from({ length: n }, (_, i) => i),
  );
  assert.equal(token.length, 43);
  assert.ok(lib.isManageTokenShape(token));
  assert.equal(lib.bytesToBase64Url([255, 255, 255]), "____");
  assert.equal(lib.bytesToBase64Url([0]), "AA");
  for (const bad of ["", "short", "A".repeat(44), "A".repeat(42) + "+", null, 42]) {
    assert.equal(lib.isManageTokenShape(bad), false, String(bad));
  }
  const link = lib.buildManageLink("https://salon.menuun.com/", token);
  assert.equal(link, `https://salon.menuun.com/booking/${token}`);
  assert.equal(lib.extractManageToken(link), token);
  assert.equal(lib.extractManageToken(`/booking/${token}?x=1`), token);
  assert.equal(lib.extractManageToken(token), token);
  assert.equal(lib.extractManageToken("https://example.com/nope"), null);
  assert.equal(lib.buildManageLink("javascript:alert(1)", token), null);
  assert.equal(lib.buildManageLink("https://salon.menuun.com", "bad"), null);
  // Real randomness path produces distinct well-shaped tokens.
  const a = lib.generateManageToken();
  const b = lib.generateManageToken();
  assert.ok(lib.isManageTokenShape(a) && lib.isManageTokenShape(b));
  assert.notEqual(a, b);
});

test("lib: reminder template rendering sanitizes untrusted values", () => {
  const token = "A".repeat(43);
  const message = lib.buildWhatsAppReminderMessage({
    template:
      "مرحباً {client_name}، موعدك في {salon_name} لخدمة {service} يوم {date} الساعة {time}. {manage_link} {unknown}",
    client_name: "سارة {manage_link}\n<script>",
    salon_name: "أتيليه 09",
    service: "قص شعر",
    date: "الخميس",
    time: "10:00",
    manage_link: `https://salon.menuun.com/booking/${token}`,
  });
  assert.ok(message.includes("سارة manage_link <script>"));
  assert.ok(!message.includes("{unknown}"));
  assert.ok(message.includes(`https://salon.menuun.com/booking/${token}`));
  // A forged link is dropped, never sent: foreign host (origin is
  // pinned), plain http on a real host, and non-booking paths.
  const forged = lib.renderReminderTemplate("رابطك {manage_link}", {
    manage_link: "https://evil.example/booking/" + token,
    expected_origin: "https://salon.menuun.com",
  });
  assert.ok(!forged.includes("evil.example"));
  assert.equal(
    lib.isSafeManageLink(
      "http://salon.menuun.com/booking/" + token,
      "https://salon.menuun.com",
    ),
    false,
  );
  assert.equal(
    lib.isSafeManageLink("http://evil.example/booking/" + token),
    false,
  );
  assert.equal(
    lib.isSafeManageLink(
      `https://salon.menuun.com/booking/${token}`,
      "https://salon.menuun.com",
    ),
    true,
  );
  assert.equal(lib.buildManageLink("http://salon.menuun.com", token), null);
  assert.equal(
    lib.buildManageLink("http://127.0.0.1:3100", token),
    `http://127.0.0.1:3100/booking/${token}`,
  );
  assert.equal(
    lib.renderReminderTemplate("رابطك {manage_link}", {
      manage_link: "javascript:alert(1)",
    }).trim(),
    "رابطك",
  );
  assert.equal(lib.sanitizeTemplateValue("a\u202eb\u0007c"), "a b c");
  // Invisible characters are stripped and URL shapes are broken so a
  // value cannot become a clickable phishing link in WhatsApp.
  const dirty = lib.sanitizeTemplateValue(
    "زور https://evil.com/x أو www.bad.sa\u200b\ufeff الآن",
  );
  assert.ok(!dirty.includes("https://"), dirty);
  assert.ok(!dirty.includes("www.bad"), dirty);
  assert.ok(!/[\u200b\ufeff]/.test(dirty), dirty);
});

test("lib: .ics is RFC 5545 escaped/folded and carries no manage link", () => {
  const ics = lib.buildAppointmentIcs({
    startsAt: "2027-01-10T07:00:00.000Z",
    durationMinutes: 95,
    serviceName: "قص; لحية, عناية \\ خاصة\nسطر",
    salonName: "أتيليه 09 ".repeat(12),
    specialistName: "سامي",
    bookingCode: "M-4821",
    appointmentId: "44444444-4444-4444-8444-444444444449",
    now: "2027-01-01T00:00:00.000Z",
  });
  assert.ok(!ics.includes("/booking/"), "manage link must not be in .ics");
  assert.ok(ics.includes("قص\\; لحية\\, عناية \\\\ خاصة\\nسطر"));
  for (const line of ics.split("\r\n")) {
    assert.ok(
      Buffer.byteLength(line, "utf8") <= 75,
      `folded line over 75 bytes: ${Buffer.byteLength(line, "utf8")}`,
    );
  }
  // Unfolding restores the logical lines.
  const unfolded = ics.replace(/\r\n /g, "");
  assert.ok(unfolded.includes("DTSTART:20270110T070000Z"));
  assert.ok(unfolded.includes("SUMMARY:"));
  assert.ok(ics.endsWith("\r\n"));
});

test("lib: WhatsApp deep link normalizes Saudi numbers", () => {
  assert.equal(
    lib.buildWhatsAppUrl("0551234567", "مرحباً"),
    `https://wa.me/966551234567?text=${encodeURIComponent("مرحباً")}`,
  );
  assert.equal(lib.buildWhatsAppUrl("+966551234567", ""), "https://wa.me/966551234567");
  assert.equal(lib.buildWhatsAppUrl("123", "x"), null);
});

test("lib: notice policy deadlines mirror the DB rule", () => {
  const startsAt = "2027-01-10T07:00:00.000Z";
  assert.equal(lib.policyDeadline(startsAt, 4), "2027-01-10T03:00:00.000Z");
  assert.equal(
    lib.canCancelWithinPolicy({
      starts_at: startsAt,
      cancel_notice_hours: 4,
      now: "2027-01-10T03:00:00.000Z",
      status: "confirmed",
    }),
    true,
  );
  assert.equal(
    lib.canCancelWithinPolicy({
      starts_at: startsAt,
      cancel_notice_hours: 4,
      now: "2027-01-10T03:00:01.000Z",
      status: "confirmed",
    }),
    false,
  );
  // Zero notice still requires acting before the start.
  assert.equal(
    lib.canRescheduleWithinPolicy({
      startsAt,
      rescheduleNoticeHours: 0,
      now: startsAt,
      status: "pending",
    }),
    false,
  );
  assert.equal(
    lib.canCancelWithinPolicy({
      startsAt,
      cancelNoticeHours: 4,
      now: "2027-01-01T00:00:00.000Z",
      status: "cancelled",
    }),
    false,
  );
});

test("lib: due reminder offset = smallest due, sent suppresses all", () => {
  const startsAt = "2027-01-10T07:00:00.000Z";
  const base = { startsAt, offsets: [24, 2], status: "confirmed" };
  assert.equal(
    lib.dueReminderOffset({ ...base, now: "2027-01-08T07:00:00.000Z" }),
    null,
  );
  assert.equal(
    lib.dueReminderOffset({ ...base, now: "2027-01-09T08:00:00.000Z" }),
    24,
  );
  // Inside 2h with 24h unsent: only the 2h reminder is offered.
  assert.equal(
    lib.dueReminderOffset({ ...base, now: "2027-01-10T06:00:00.000Z" }),
    2,
  );
  // 2h sent: the missed 24h never resurfaces.
  assert.equal(
    lib.dueReminderOffset({
      ...base,
      now: "2027-01-10T06:00:00.000Z",
      sentOffsets: [2],
    }),
    null,
  );
  assert.equal(
    lib.dueReminderOffset({
      ...base,
      now: "2027-01-10T06:00:00.000Z",
      remindersEnabled: false,
    }),
    null,
  );
  assert.equal(
    lib.isReminderDue({ ...base, now: "2027-01-10T07:00:00.000Z" }),
    false,
  );
});

test("lib: policy validation mirrors SQL bounds", () => {
  assert.deepEqual(
    lib.validateClientPolicy({
      cancel_notice_hours: 4,
      reschedule_notice_hours: 4,
      reminder_offsets_hours: [24, 2],
      reminder_template: lib.DEFAULT_REMINDER_TEMPLATE,
    }),
    [],
  );
  const errors = lib.validateClientPolicy({
    cancel_notice_hours: 200,
    reschedule_notice_hours: -1,
    reminder_offsets_hours: [24, 24],
    reminder_template: "تذكير {bogus} بدون رابط",
  });
  assert.ok(errors.includes("INVALID_CANCEL_NOTICE_HOURS"));
  assert.ok(errors.includes("INVALID_RESCHEDULE_NOTICE_HOURS"));
  assert.ok(errors.includes("INVALID_REMINDER_OFFSETS"));
  assert.ok(errors.includes("REMINDER_TEMPLATE_REQUIRES_MANAGE_LINK"));
  assert.ok(
    lib
      .validateClientPolicy({
        cancel_notice_hours: 4,
        reschedule_notice_hours: 4,
        reminder_offsets_hours: [24],
        reminder_template: "رابط {manage_link} و {bogus} هنا",
      })
      .includes("UNKNOWN_TEMPLATE_PLACEHOLDER"),
  );
});

test("lib: unified error messages", () => {
  assert.match(
    lib.manageLinkErrorMessage({ error: "MANAGE_LINK_INVALID" }, "ar"),
    /غير صالح/,
  );
  assert.match(
    lib.manageLinkErrorMessage("CANCEL_NOTICE_PERIOD_PASSED", "en"),
    /deadline/i,
  );
});

// ---------------------------------------------------------------------------
// Migration contract
// ---------------------------------------------------------------------------

test("batch4 migration: header pins salons ref, deploy order, txn", () => {
  has("kphypflbkbcvgcaupxxm");
  has("ublxptcqefujkbeepylc"); // named only as the never-apply warning
  has("DEPLOY ORDER");
  assert.ok(sql.trimStart().startsWith("-- Menuun Sites / Batch 4"));
  assert.match(sql, /\nbegin;\n/);
  assert.ok(sql.trimEnd().endsWith("commit;"));
  // Pre-existing appointments: documented, no unsafe backfill.
  has("have no token until");
  has("no backfill");
  // Honest channel limits.
  has("NO automatic sending, NO WhatsApp API");
  has("no mail");
});

test("batch4 migration: token storage is hash-only, private, revoked on terminal", () => {
  has("create table if not exists private.appointment_manage_tokens");
  has("token_hash bytea not null unique");
  has("octet_length(token_hash) = 32");
  has("extensions.gen_random_bytes(32)");
  has("revoke all on table private.appointment_manage_tokens");
  has("appointments_manage_token_lifecycle");
  has("new.status in ('cancelled', 'completed', 'no_show')");
  has("interval '48 hours'");
  has("salon_clients_revoke_manage_tokens");
  // Plaintext is never a column.
  lacks("manage_token text");
  lacks("token text not null");
});

test("batch4 migration: unified errors + rate limits", () => {
  has("MANAGE_LINK_INVALID");
  has("MANAGE_LINK_RATE_LIMITED");
  has("create table if not exists private.manage_link_rate_events");
  has("private.hash_client_ip('manage-link', v_ip)");
  has(">= 20");
  has(">= 10");
  has("interval '15 minutes'");
  // Failures return jsonb (so the rate event commits), never raise.
  lacks("raise exception 'MANAGE_LINK_INVALID'");
  for (const fn of [
    "get_managed_appointment",
    "get_managed_slots",
    "cancel_managed_appointment",
    "reschedule_managed_appointment",
  ]) {
    has(`create or replace function public.${fn}(`);
    has(`grant execute on function public.${fn}(`);
  }
});

test("batch4 migration: policy + reminders tables and bounds", () => {
  has("create table if not exists public.salon_client_policies");
  has("cancel_notice_hours integer not null default 4");
  has("reschedule_notice_hours integer not null default 4");
  has("reminder_offsets_hours integer[] not null default array[24, 2]");
  has("create table if not exists public.appointment_reminders");
  has("unique (appointment_id, offset_hours)");
  has("channel = 'whatsapp_manual'");
  has("revoke all on table public.salon_client_policies");
  has("revoke all on table public.appointment_reminders");
  has("private.list_due_reminders");
  has("private.mark_reminder_sent");
  has("already_sent");
  has("manage_link_requires_rotation");
  // Update is owner/manager; read adds receptionist.
  has("array['owner', 'manager']");
});

test("batch4 migration: creation returns token once, legacy shapes kept", () => {
  has("request_salon_appointment_with_manage_link");
  has("request_salon_appointment_multi_with_manage_link");
  has("create_manual_appointment_with_manage_link");
  has("'manage_token', v_token");
  // Legacy uuid RPCs are not redefined with a new return type here.
  lacks("create or replace function public.request_salon_appointment(");
  lacks("create or replace function public.request_salon_appointment_multi(");
  has("rotate_appointment_manage_token");
  has("get_appointment_manage_link_status");
  has("APPOINTMENT_MANAGE_WINDOW_CLOSED");
});

test("batch4 migration: actor audit + client notifications", () => {
  has("actor_kind");
  has("العميل عبر الرابط");
  has("menuun.actor_kind");
  has("appointment_client_cancelled");
  has("appointment_client_rescheduled");
  has("manage_token_rotated");
  has("reminder_sent");
});

test("batch4 migration: reschedule reuses batch-3 availability", () => {
  const calls = sql.split("private.barber_available(").length - 1;
  assert.ok(calls >= 2, `barber_available calls: ${calls}`);
  has("when exclusion_violation then");
  has("CANCEL_NOTICE_PERIOD_PASSED");
  has("RESCHEDULE_NOTICE_PERIOD_PASSED");
  lacks("grant all");
  // Every function pins an empty search_path.
  const fns = sql.split("create or replace function").length - 1;
  const pinned = sql.split("set search_path = ''").length - 1;
  assert.ok(pinned >= fns, `search_path pinned ${pinned}/${fns}`);
});

test("batch4 security review: rate-limit trust, valid token, caps", () => {
  // Last x-forwarded-for hop only, inet-validated.
  has("private.parse_client_ip");
  has("v_hops[array_length(v_hops, 1)]");
  has("v::inet");
  lacks("split_part(coalesce(\n    v_headers ->> 'x-forwarded-for'");
  // Length/shape gate before hashing attacker input.
  has("menuun:invalid-token-shape:");
  has("left(coalesce(p_token, ''), 64)");
  // A valid token is never blocked by the IP failure budget.
  has("Validity first");
  // Rate-event cleanup + hard cap.
  has("interval '1 day'");
  has("max(e2.id), 0) - 10000");
});

test("batch4 security review: reschedule cap + salon-local grid", () => {
  has("RESCHEDULE_LIMIT_REACHED");
  has("v_recent_reschedules >= 5");
  has("interval '24 hours'");
  has("actor_kind = 'client_link'");
  has("extract(minute from v_local_start)::integer % 30 <> 0");
  has("at time zone v_salon.timezone");
});

test("batch4 security review: salon state + snapshot + public policy", () => {
  has("cancel_notice_hours_snapshot");
  has("reschedule_notice_hours_snapshot");
  has("appointments_snapshot_policy");
  has("grandfathering");
  has("get_public_salon_policy");
  has("SALON_NOT_AVAILABLE");
  has("'salon_available'");
  // Public policy returns only the two hours.
  const pub = sql.slice(sql.indexOf("private.get_public_salon_policy"));
  assert.ok(!pub.slice(0, 1600).includes("reminder_template"));
  // Anonymize cancels/revokes unlinked same-phone appointments.
  has("unlinked rows that only share the old phone");
  has("t.appointment_id = any (v_appt_ids)");
  // mark_reminder_sent due/offset validation.
  has("REMINDER_NOT_DUE");
  has("p_offset_hours <> v_due_offset");
  has("REMINDERS_DISABLED");
  // Notification dedup per user.
  assert.ok(sql.split("distinct on (sm.user_id)").length - 1 >= 3);
});

// ---------------------------------------------------------------------------
// Behavioural: real PostgreSQL via PGlite when available.
// Set MENUUN_PGLITE_PATH to @electric-sql/pglite's dist/index.js, or
// install the package. Without it this test skips (documented, not
// silently passed) — CI has no PostgreSQL either.
// ---------------------------------------------------------------------------

async function loadPGlite() {
  const candidates = [];
  if (process.env.MENUUN_PGLITE_PATH) {
    candidates.push(process.env.MENUUN_PGLITE_PATH);
  }
  candidates.push("@electric-sql/pglite");
  for (const candidate of candidates) {
    try {
      const mod = await import(
        candidate.startsWith("/") ? pathToFileURL(candidate).href : candidate
      );
      const base = candidate.startsWith("/")
        ? dirname(candidate)
        : null;
      const contrib = async (name) =>
        import(
          base
            ? pathToFileURL(join(base, "contrib", `${name}.js`)).href
            : `@electric-sql/pglite/contrib/${name}`
        );
      const { btree_gist } = await contrib("btree_gist");
      const { pgcrypto } = await contrib("pgcrypto");
      return { PGlite: mod.PGlite, extensions: { btree_gist, pgcrypto } };
    } catch {
      // try next candidate
    }
  }
  return null;
}

test("batch4 behaviour on PostgreSQL (PGlite): full manage-link lifecycle", async (t) => {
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
  // Cap at batch 4: later migrations legitimately change shapes this
  // test re-applies batch 4 against (e.g. batch-8 token kinds).
  const migrations = readdirSync(join(root, "supabase/migrations"))
    .filter((f) => f.endsWith(".sql") && f <= "20270102090000_batch4_client_self_service.sql")
    .sort();
  for (const file of migrations) {
    await db.exec(readFileSync(join(root, "supabase/migrations", file), "utf8"));
  }
  // Idempotency: batch 4 applies cleanly a second time.
  await db.exec(sql);

  const q = async (text, params = []) => (await db.query(text, params)).rows;
  const one = async (text, params) => (await q(text, params))[0];
  const rpc = async (text, params) => (await one(text, params)).result;
  const setUid = (uid) =>
    q("select set_config('test.uid', $1, false)", [uid || ""]);
  let ipCounter = 0;
  let lastIp = "";
  const setIp = async () => {
    lastIp = `10.0.0.${++ipCounter}`;
    await q("select set_config('request.headers', $1, false)", [
      JSON.stringify({ "x-forwarded-for": lastIp }),
    ]);
    return lastIp;
  };
  const setHeaders = (headers) =>
    q("select set_config('request.headers', $1, false)", [
      JSON.stringify(headers),
    ]);

  const owner = "11111111-1111-1111-1111-111111111111";
  const receptionist = "22222222-2222-2222-2222-222222222222";
  const outsider = "33333333-3333-3333-3333-333333333333";
  await q(
    "insert into auth.users(id,email) values ($1,'o@x.sa'),($2,'r@x.sa'),($3,'x@x.sa')",
    [owner, receptionist, outsider],
  );
  const salon = await one(
    `insert into public.salons(slug,name_ar,name_en,timezone,is_active,is_published,created_by,whatsapp)
     values ('test-salon','صالون الاختبار','Test Salon','Asia/Riyadh',true,true,$1,'966551234567')
     returning id`,
    [owner],
  );
  const salonId = salon.id;
  await q(
    `insert into public.salon_members(salon_id,user_id,role)
     values ($1,$2,'owner'),($1,$3,'receptionist')`,
    [salonId, owner, receptionist],
  );
  const service = await one(
    `insert into public.services(salon_id,name_ar,name_en,price_sar,duration_minutes)
     values ($1,'قص شعر','Haircut',50,30) returning id`,
    [salonId],
  );
  const barber = await one(
    `insert into public.barbers(salon_id,display_name,display_name_en)
     values ($1,'أحمد','Ahmed') returning id`,
    [salonId],
  );
  await q(
    `insert into public.business_hours(salon_id,weekday,opens_at,closes_at,is_closed)
     select $1, d, '09:00', '21:00', false from generate_series(0,6) d`,
    [salonId],
  );

  // A start 3 days out at 10:00 Riyadh (07:00 UTC), safely future.
  const day = new Date(Date.now() + 3 * 86400_000);
  const at = (hourUtc) =>
    new Date(
      Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hourUtc),
    ).toISOString();
  const dateStr = at(7).slice(0, 10);

  // --- public booking returns the token once -------------------------------
  await setUid(null);
  await setIp();
  const booked = await rpc(
    `select public.request_salon_appointment_with_manage_link(
       'test-salon',$1,$2,'سارة','0551234567',$3,null) as result`,
    [service.id, barber.id, at(7)],
  );
  assert.ok(lib.isManageTokenShape(booked.manage_token));
  assert.ok(booked.booking_code);
  assert.equal(booked.status, "pending");

  // Stored value is a 32-byte hash, never the plaintext.
  const stored = await one(
    `select encode(token_hash,'hex') as hash_hex,
            octet_length(token_hash) as len, expires_at
     from private.appointment_manage_tokens where appointment_id=$1`,
    [booked.appointment_id],
  );
  assert.equal(stored.len, 32);
  assert.notEqual(stored.hash_hex, booked.manage_token);
  assert.equal(
    new Date(stored.expires_at).getTime(),
    new Date(booked.ends_at).getTime() + 48 * 3600_000,
  );

  const viewed = await rpc(
    "select public.get_managed_appointment($1) as result",
    [booked.manage_token],
  );
  assert.equal(viewed.ok, true);
  assert.equal(viewed.appointment.booking_code, booked.booking_code);
  assert.equal(viewed.appointment.can_cancel, true);
  assert.equal(viewed.appointment.can_reschedule, true);
  assert.equal(viewed.appointment.policy.cancel_notice_hours, 4);
  assert.deepEqual(viewed.appointment.policy.reminder_offsets_hours, [24, 2]);
  assert.equal(viewed.appointment.services[0].service_name_ar_snapshot, "قص شعر");
  assert.equal(viewed.appointment.barber.display_name, "أحمد");
  assert.ok(!("customer_phone" in viewed.appointment));

  // --- enumeration: wrong / malformed / expired / revoked identical -------
  await setIp();
  const wrong = await rpc("select public.get_managed_appointment($1) as result", [
    "B".repeat(43),
  ]);
  const malformed = await rpc(
    "select public.get_managed_appointment($1) as result",
    ["not-a-token"],
  );
  assert.deepEqual(wrong, { ok: false, error: "MANAGE_LINK_INVALID" });
  assert.deepEqual(malformed, wrong);

  // --- legacy public booking still returns a bare uuid --------------------
  await setIp();
  const legacy = await one(
    `select public.request_salon_appointment(
       'test-salon',$1,$2,'نورة','0559876543',$3,null) as id`,
    [service.id, barber.id, at(8)],
  );
  assert.match(
    legacy.id,
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );

  // --- slots exclude current + occupied -----------------------------------
  await setIp();
  const slots = await rpc(
    "select public.get_managed_slots($1,$2::date) as result",
    [booked.manage_token, dateStr],
  );
  assert.equal(slots.ok, true);
  assert.equal(slots.can_reschedule, true);
  const slotTimes = slots.slots.map((s) => new Date(s.starts_at).toISOString());
  assert.ok(!slotTimes.includes(at(7)), "current start not offered");
  assert.ok(!slotTimes.includes(at(8)), "occupied start not offered");
  assert.ok(slotTimes.includes(at(9)), "free start offered");

  // --- reschedule: conflict, too-soon, then success -----------------------
  const conflict = await rpc(
    "select public.reschedule_managed_appointment($1,$2) as result",
    [booked.manage_token, at(8)],
  );
  assert.deepEqual(conflict, { ok: false, error: "APPOINTMENT_CONFLICT" });
  const tooSoon = await rpc(
    "select public.reschedule_managed_appointment($1,$2) as result",
    [booked.manage_token, new Date(Date.now() + 3600_000).toISOString()],
  );
  assert.equal(tooSoon.error, "RESCHEDULE_NOTICE_PERIOD_PASSED");
  // Off-grid start (12:15 Riyadh) is refused server-side.
  const offGrid = await rpc(
    "select public.reschedule_managed_appointment($1,$2) as result",
    [booked.manage_token,
      new Date(new Date(at(9)).getTime() + 15 * 60_000).toISOString()],
  );
  assert.equal(offGrid.error, "INVALID_APPOINTMENT_TIME");
  const moved = await rpc(
    "select public.reschedule_managed_appointment($1,$2) as result",
    [booked.manage_token, at(9)],
  );
  assert.equal(moved.ok, true);
  assert.equal(new Date(moved.appointment.starts_at).toISOString(), at(9));
  const rescheduleEvent = await one(
    `select actor_kind, actor_label from public.appointment_events
     where appointment_id=$1 and event_kind='rescheduled'`,
    [booked.appointment_id],
  );
  assert.equal(rescheduleEvent.actor_kind, "client_link");
  assert.equal(rescheduleEvent.actor_label, "العميل عبر الرابط");
  const rescheduleNotice = await one(
    `select count(*)::int as n from public.notifications
     where appointment_id=$1 and kind='appointment_client_rescheduled'`,
    [booked.appointment_id],
  );
  assert.ok(rescheduleNotice.n >= 1);
  // Expiry re-anchored to the new end + 48h.
  const expiryAfterMove = await one(
    `select expires_at from private.appointment_manage_tokens
     where appointment_id=$1`,
    [booked.appointment_id],
  );
  assert.equal(
    new Date(expiryAfterMove.expires_at).getTime(),
    new Date(at(9)).getTime() + 30 * 60_000 + 48 * 3600_000,
  );

  // --- policy: receptionist cannot update, owner can; deadline enforced ---
  await setUid(receptionist);
  await assert.rejects(
    q(
      `select public.update_salon_client_policy($1,100,4,true,array[24,2],$2)`,
      [salonId, lib.DEFAULT_REMINDER_TEMPLATE],
    ),
    /SALON_ROLE_REQUIRED/,
  );
  await setUid(owner);
  await assert.rejects(
    q(`select public.update_salon_client_policy($1,4,4,true,array[24,24],$2)`, [
      salonId,
      lib.DEFAULT_REMINDER_TEMPLATE,
    ]),
    /INVALID_REMINDER_OFFSETS/,
  );
  await assert.rejects(
    q(`select public.update_salon_client_policy($1,4,4,true,array[24,2],$2)`, [
      salonId,
      "تذكير بلا رابط {date}",
    ]),
    /REMINDER_TEMPLATE_REQUIRES_MANAGE_LINK/,
  );
  const strictPolicy = await rpc(
    `select public.update_salon_client_policy($1,100,4,true,array[24,2],$2) as result`,
    [salonId, lib.DEFAULT_REMINDER_TEMPLATE],
  );
  assert.equal(strictPolicy.cancel_notice_hours, 100);
  // Grandfathering: the pre-existing booking keeps its snapshot
  // terms (4h) even though the policy now says 100h.
  const snapshot = await one(
    `select cancel_notice_hours_snapshot as c,
            reschedule_notice_hours_snapshot as r
     from public.appointments where id=$1`,
    [booked.appointment_id],
  );
  assert.equal(snapshot.c, 4);
  assert.equal(snapshot.r, 4);
  await setUid(null);
  await setIp();
  const stillCancellable = await rpc(
    "select public.get_managed_appointment($1) as result",
    [booked.manage_token],
  );
  assert.equal(stillCancellable.appointment.can_cancel, true);
  assert.equal(stillCancellable.appointment.policy.cancel_notice_hours, 4);
  // A NEW booking under the strict policy snapshots 100h and is
  // blocked; loosening the policy afterwards does not rewrite it.
  await setUid(owner);
  const strictManual = await rpc(
    `select public.create_manual_appointment(
       $1::uuid,array[$2::uuid],$3::uuid,'سارة','0551112228',$4::timestamptz) as result`,
    [salonId, service.id, barber.id, at(10)],
  );
  await rpc(
    `select public.update_salon_client_policy($1,4,4,true,array[24,2],$2) as result`,
    [salonId, lib.DEFAULT_REMINDER_TEMPLATE],
  );
  await setUid(null);
  await setIp();
  const blockedCancel = await rpc(
    "select public.cancel_managed_appointment($1,null) as result",
    [strictManual.manage_token],
  );
  assert.equal(blockedCancel.error, "CANCEL_NOTICE_PERIOD_PASSED");
  assert.equal(blockedCancel.appointment.can_cancel, false);
  assert.equal(blockedCancel.appointment.policy.cancel_notice_hours, 100);
  // Public policy announcement: only the two hours, unified error.
  const publicPolicy = await rpc(
    "select public.get_public_salon_policy('test-salon') as result",
  );
  assert.deepEqual(publicPolicy, {
    cancel_notice_hours: 4,
    reschedule_notice_hours: 4,
  });
  await assert.rejects(
    q("select public.get_public_salon_policy('no-such-salon')"),
    /SALON_NOT_AVAILABLE/,
  );
  await setUid(owner);

  // --- manual booking gains token fields; client cancels ------------------
  const manual = await rpc(
    `select public.create_manual_appointment(
       $1::uuid,array[$2::uuid],$3::uuid,'ليلى','0551112223',$4::timestamptz) as result`,
    [salonId, service.id, barber.id, at(11)],
  );
  assert.ok(lib.isManageTokenShape(manual.manage_token));
  assert.equal(manual.status, "confirmed");
  await setUid(null);
  await setIp();
  const cancelled = await rpc(
    "select public.cancel_managed_appointment($1,$2) as result",
    [manual.manage_token, "ظرف طارئ"],
  );
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.appointment.status, "cancelled");
  assert.equal(cancelled.appointment.manage_token_expires_at, null);
  const afterCancel = await rpc(
    "select public.get_managed_appointment($1) as result",
    [manual.manage_token],
  );
  assert.deepEqual(afterCancel, wrong);
  const cancelNotice = await one(
    `select count(*)::int as n from public.notifications
     where appointment_id=$1 and kind='appointment_client_cancelled'`,
    [manual.id],
  );
  assert.ok(cancelNotice.n >= 1);
  const cancelEvent = await one(
    `select actor_kind, reason from public.appointment_events
     where appointment_id=$1 and event_kind='status_changed'
       and to_status='cancelled'`,
    [manual.id],
  );
  assert.equal(cancelEvent.actor_kind, "client_link");
  assert.equal(cancelEvent.reason, "ظرف طارئ");

  // --- terminal status revokes (completed) --------------------------------
  await setUid(owner);
  const manual2 = await rpc(
    `select public.create_manual_appointment(
       $1::uuid,array[$2::uuid],$3::uuid,'هند','0551112224',$4::timestamptz) as result`,
    [salonId, service.id, barber.id, at(12)],
  );
  await rpc("select public.set_appointment_status($1,$2,'completed') as result", [
    salonId,
    manual2.id,
  ]);
  await setUid(null);
  await setIp();
  assert.deepEqual(
    await rpc("select public.get_managed_appointment($1) as result", [
      manual2.manage_token,
    ]),
    wrong,
  );

  // --- pre-batch-4 appointment: no token until rotation -------------------
  const legacyAppt = await one(
    `insert into public.appointments(
       salon_id,service_id,barber_id,customer_name,customer_phone,
       starts_at,ends_at,status,service_name_ar_snapshot,
       service_name_en_snapshot,price_sar_snapshot,
       duration_minutes_snapshot,source)
     values ($1,$2,$3,'ريم','966551112225',$4,$5,'confirmed','قص شعر',
             'Haircut',50,30,'reception_manual') returning id`,
    [salonId, service.id, barber.id, at(13),
      new Date(new Date(at(13)).getTime() + 30 * 60_000).toISOString()],
  );
  await setUid(receptionist);
  const statusBefore = await rpc(
    "select public.get_appointment_manage_link_status($1,$2) as result",
    [salonId, legacyAppt.id],
  );
  assert.equal(statusBefore.has_token, false);
  assert.equal(statusBefore.is_active, false);
  const rotated = await rpc(
    "select public.rotate_appointment_manage_token($1,$2) as result",
    [salonId, legacyAppt.id],
  );
  assert.ok(lib.isManageTokenShape(rotated.manage_token));
  const rotated2 = await rpc(
    "select public.rotate_appointment_manage_token($1,$2) as result",
    [salonId, legacyAppt.id],
  );
  await setUid(null);
  await setIp();
  assert.deepEqual(
    await rpc("select public.get_managed_appointment($1) as result", [
      rotated.manage_token,
    ]),
    wrong,
    "old link dies on rotation",
  );
  assert.equal(
    (
      await rpc("select public.get_managed_appointment($1) as result", [
        rotated2.manage_token,
      ])
    ).ok,
    true,
  );
  // Expired token is indistinguishable too.
  await q(
    `update private.appointment_manage_tokens
     set expires_at = now() - interval '1 hour' where appointment_id=$1`,
    [legacyAppt.id],
  );
  await setIp();
  assert.deepEqual(
    await rpc("select public.get_managed_appointment($1) as result", [
      rotated2.manage_token,
    ]),
    wrong,
  );
  // Outsider cannot rotate.
  await setUid(outsider);
  await assert.rejects(
    q("select public.rotate_appointment_manage_token($1,$2)", [
      salonId,
      legacyAppt.id,
    ]),
    /SALON_ROLE_REQUIRED|AUTH_REQUIRED/,
  );

  // --- reminders: due windows, smallest offset, idempotent mark -----------
  await setUid(owner);
  const soon = await rpc(
    `select public.create_manual_appointment(
       $1::uuid,array[$2::uuid],$3::uuid,'دانة','0551112226',$4::timestamptz,null,null,
       'reception_manual','confirmed',true) as result`,
    [
      salonId,
      service.id,
      barber.id,
      new Date(Date.now() + 3600_000).toISOString(),
    ],
  );
  const tomorrow = await rpc(
    `select public.create_manual_appointment(
       $1::uuid,array[$2::uuid],$3::uuid,'جود','0551112227',$4::timestamptz,null,null,
       'reception_manual','confirmed',true) as result`,
    [
      salonId,
      service.id,
      barber.id,
      new Date(Date.now() + 20 * 3600_000).toISOString(),
    ],
  );
  const due = await q("select * from public.list_due_reminders($1,50)", [
    salonId,
  ]);
  const dueSoon = due.find((r) => r.appointment_id === soon.id);
  const dueTomorrow = due.find((r) => r.appointment_id === tomorrow.id);
  assert.equal(dueSoon.offset_hours, 2, "smallest due offset only");
  assert.equal(dueSoon.manage_link_requires_rotation, true);
  assert.equal(dueSoon.customer_phone, "966551112226");
  assert.ok(dueSoon.reminder_template.includes("{manage_link}"));
  assert.equal(dueTomorrow.offset_hours, 24);
  // mark_reminder_sent validation: wrong/superseded/not-yet-due
  // offsets are refused, only the offered due offset can be marked.
  await assert.rejects(
    q("select public.mark_reminder_sent($1,$2,24)", [salonId, soon.id]),
    /REMINDER_NOT_DUE/,
  );
  await assert.rejects(
    q("select public.mark_reminder_sent($1,$2,7)", [salonId, soon.id]),
    /REMINDER_NOT_DUE/,
  );
  await assert.rejects(
    q("select public.mark_reminder_sent($1,$2,2)", [salonId, tomorrow.id]),
    /REMINDER_NOT_DUE/,
  );
  const marked = await rpc(
    "select public.mark_reminder_sent($1,$2,2) as result",
    [salonId, soon.id],
  );
  assert.equal(marked.already_sent, false);
  const markedAgain = await rpc(
    "select public.mark_reminder_sent($1,$2,2) as result",
    [salonId, soon.id],
  );
  assert.equal(markedAgain.already_sent, true);
  assert.equal(
    new Date(markedAgain.sent_at).getTime(),
    new Date(marked.sent_at).getTime(),
  );
  const dueAfter = await q("select * from public.list_due_reminders($1,50)", [
    salonId,
  ]);
  assert.ok(
    !dueAfter.some((r) => r.appointment_id === soon.id),
    "sent reminder never resurfaces (missed 24h included)",
  );

  // --- anonymization cancels + revokes unlinked same-phone rows ------------
  // Simulate a legacy row carrying tomorrow's phone with NO client
  // link (pre-batch-3 shape: insert trigger disabled for this row).
  await q(
    "alter table public.appointments disable trigger appointments_prepare_insert",
  );
  const unlinked = await one(
    `insert into public.appointments(
       salon_id,service_id,barber_id,customer_name,customer_phone,
       starts_at,ends_at,status,service_name_ar_snapshot,
       service_name_en_snapshot,price_sar_snapshot,
       duration_minutes_snapshot,source)
     values ($1,$2,$3,'جود','0551112227',$4,$5,'confirmed','قص شعر',
             'Haircut',50,30,'reception_manual') returning id, client_id`,
    [salonId, service.id, barber.id, at(14),
      new Date(new Date(at(14)).getTime() + 30 * 60_000).toISOString()],
  );
  await q(
    "alter table public.appointments enable trigger appointments_prepare_insert",
  );
  assert.equal(unlinked.client_id, null);
  await setUid(owner);
  const unlinkedRotated = await rpc(
    "select public.rotate_appointment_manage_token($1,$2) as result",
    [salonId, unlinked.id],
  );
  const tomorrowClient = await one(
    `select id from public.salon_clients
     where salon_id=$1 and phone_normalized='966551112227'`,
    [salonId],
  );
  const anonymized = await rpc(
    "select public.anonymize_client($1,$2,true) as result",
    [salonId, tomorrowClient.id],
  );
  assert.ok(anonymized.cancelled_future_appointments >= 2);
  const unlinkedAfter = await one(
    "select status, customer_name from public.appointments where id=$1",
    [unlinked.id],
  );
  assert.equal(unlinkedAfter.status, "cancelled");
  await setUid(null);
  await setIp();
  assert.deepEqual(
    await rpc("select public.get_managed_appointment($1) as result", [
      unlinkedRotated.manage_token,
    ]),
    wrong,
    "unlinked same-phone link dies on anonymize",
  );
  assert.deepEqual(
    await rpc("select public.get_managed_appointment($1) as result", [
      tomorrow.manage_token,
    ]),
    wrong,
  );

  // --- salon inactive/unpublished: view+cancel yes, reschedule no ----------
  await setUid(owner);
  const salonStateManual = await rpc(
    `select public.create_manual_appointment(
       $1::uuid,array[$2::uuid],$3::uuid,'لمى','0551112229',$4::timestamptz) as result`,
    [salonId, service.id, barber.id, at(15)],
  );
  await q("update public.salons set is_published=false where id=$1", [salonId]);
  await setUid(null);
  await setIp();
  const unpublishedView = await rpc(
    "select public.get_managed_appointment($1) as result",
    [booked.manage_token],
  );
  assert.equal(unpublishedView.ok, true);
  assert.equal(unpublishedView.appointment.salon_available, false);
  assert.equal(unpublishedView.appointment.can_reschedule, false);
  assert.equal(unpublishedView.appointment.can_cancel, true);
  const unpublishedSlots = await rpc(
    "select public.get_managed_slots($1,$2::date) as result",
    [booked.manage_token, dateStr],
  );
  assert.equal(unpublishedSlots.can_reschedule, false);
  assert.deepEqual(unpublishedSlots.slots, []);
  const unpublishedMove = await rpc(
    "select public.reschedule_managed_appointment($1,$2) as result",
    [booked.manage_token, at(16)],
  );
  assert.equal(unpublishedMove.error, "SALON_NOT_AVAILABLE");
  await assert.rejects(
    q("select public.get_public_salon_policy('test-salon')"),
    /SALON_NOT_AVAILABLE/,
  );
  await setUid(owner);
  await assert.rejects(
    q("select public.rotate_appointment_manage_token($1,$2)", [
      salonId, booked.appointment_id,
    ]),
    /SALON_NOT_AVAILABLE/,
  );
  const dueUnpublished = await q(
    "select * from public.list_due_reminders($1,50)", [salonId],
  );
  assert.deepEqual(dueUnpublished, []);
  // Cancellation still works while unpublished.
  await setUid(null);
  await setIp();
  const unpublishedCancel = await rpc(
    "select public.cancel_managed_appointment($1,null) as result",
    [salonStateManual.manage_token],
  );
  assert.equal(unpublishedCancel.ok, true);
  await q("update public.salons set is_published=true where id=$1", [salonId]);

  // --- reschedule cap: 5 client moves / 24h, the 6th is refused -----------
  await setUid(owner);
  const capManual = await rpc(
    `select public.create_manual_appointment(
       $1::uuid,array[$2::uuid],$3::uuid,'رنا','0551112230',$4::timestamptz) as result`,
    [salonId, service.id, barber.id, at(16)],
  );
  await setUid(null);
  await setIp();
  for (const target of [at(17), at(16), at(17), at(16), at(17)]) {
    const attempt = await rpc(
      "select public.reschedule_managed_appointment($1,$2) as result",
      [capManual.manage_token, target],
    );
    assert.equal(attempt.ok, true);
  }
  const sixth = await rpc(
    "select public.reschedule_managed_appointment($1,$2) as result",
    [capManual.manage_token, at(16)],
  );
  assert.equal(sixth.error, "RESCHEDULE_LIMIT_REACHED");

  // --- rate limits: per token fingerprint, then per IP ---------------------
  await setIp();
  for (let i = 0; i < 10; i += 1) {
    const attempt = await rpc(
      "select public.get_managed_appointment($1) as result",
      ["C".repeat(43)],
    );
    assert.deepEqual(attempt, wrong);
  }
  assert.deepEqual(
    await rpc("select public.get_managed_appointment($1) as result", [
      "C".repeat(43),
    ]),
    { ok: false, error: "MANAGE_LINK_RATE_LIMITED" },
  );
  await setIp();
  for (let i = 0; i < 20; i += 1) {
    const guess = String.fromCharCode(68 + i).repeat(43);
    const attempt = await rpc(
      "select public.get_managed_appointment($1) as result",
      [guess],
    );
    assert.deepEqual(attempt, wrong);
  }
  // A VALID token is never blocked by the IP failure budget.
  const validDespiteLimit = await rpc(
    "select public.get_managed_appointment($1) as result",
    [booked.manage_token],
  );
  assert.equal(validDespiteLimit.ok, true);
  // Further failures from that IP stay limited, and prepending a
  // spoofed first hop does not reset the budget (last hop counts).
  await setHeaders({ "x-forwarded-for": `9.9.9.9, ${lastIp}` });
  assert.deepEqual(
    await rpc("select public.get_managed_appointment($1) as result", [
      "Z".repeat(43),
    ]),
    { ok: false, error: "MANAGE_LINK_RATE_LIMITED" },
  );
  // Oversized token: rejected before hashing, still a bounded
  // fingerprint row, unified error.
  await setIp();
  assert.deepEqual(
    await rpc("select public.get_managed_appointment($1) as result", [
      "A".repeat(5000),
    ]),
    wrong,
  );
  const rateRows = await one(
    `select count(*)::int as n,
            max(octet_length(token_fingerprint)) as max_len
     from private.manage_link_rate_events`,
  );
  assert.equal(rateRows.max_len, 32);
  assert.ok(rateRows.n <= 10000);

  // --- direct table access is closed to anon/authenticated -----------------
  await setIp();
  await q("set role anon");
  try {
    const asAnon = await rpc(
      "select public.get_managed_appointment($1) as result",
      [booked.manage_token],
    );
    assert.equal(asAnon.ok, true, "anon can use the token RPC");
    await assert.rejects(
      q("select * from public.salon_client_policies"),
      /permission denied/i,
    );
    await assert.rejects(
      q("select * from public.appointment_reminders"),
      /permission denied/i,
    );
    await assert.rejects(
      q("select * from private.appointment_manage_tokens"),
      /permission denied/i,
    );
  } finally {
    await q("reset role");
  }
});
