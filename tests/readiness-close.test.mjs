import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const root = new URL("..", import.meta.url).pathname;
const read = (path) => readFileSync(join(root, path), "utf8");
const support = await import("../lib/support.mjs");
const backupLib = await import("../lib/backup-restore.mjs");

// ---------------------------------------------------------------------------
// Legal + support surfaces
// ---------------------------------------------------------------------------

test("legal pages exist bilingual with PDPL/refund substance", () => {
  for (const page of ["privacy", "terms", "refunds"]) {
    assert.ok(existsSync(join(root, `app/${page}/page.tsx`)), page);
  }
  const content = read("app/components/legal-content.ts");
  for (const needle of [
    "سياسة الخصوصية", "Privacy policy", "شروط الاستخدام", "Terms of use",
    "سياسة الاسترداد والإلغاء", "Refund & cancellation policy",
    "PDPL", "لا نبيع البيانات", "do not sell",
    "ZATCA", "السعر النهائي", "final amount",
    "أول 7 أيام", "First 7 days",
  ]) {
    assert.ok(content.includes(needle), `legal content missing: ${needle}`);
  }
  // No VAT claim survives anywhere in customer-facing copy.
  for (const file of [
    "app/page.tsx", "lib/plans.mjs", "app/admin/admin-panel.tsx",
    "app/owner/subscription-panel.tsx", "app/components/legal-content.ts",
  ]) {
    const text = read(file);
    assert.ok(!text.includes("شامل الضريبة"), `${file} still claims VAT (ar)`);
    assert.ok(!/VAT included|incl\. VAT/.test(text), `${file} still claims VAT (en)`);
  }
});

test("legal/support links wired into footer, signup, booking, manage, studio", () => {
  const marketing = read("app/page.tsx");
  assert.ok(marketing.includes("LEGAL_LINKS") && marketing.includes("SUPPORT_HOURS"));
  const signup = read("app/signup/signup-form.tsx");
  assert.ok(signup.includes("/terms/") && signup.includes("/privacy/")
    && signup.includes("consent"), "signup consent");
  const booking = read("app/s/[slug]/booking-form.tsx");
  assert.ok(booking.includes("/privacy/") && booking.includes("لا نبيع بياناتك"),
    "booking phone-collection notice");
  const manage = read("app/booking/[token]/manage-booking.tsx");
  assert.ok(manage.includes("LEGAL_LINKS") && manage.includes("SUPPORT_WHATSAPP_DISPLAY"));
  const owner = read("app/owner/page.tsx");
  assert.ok(owner.includes("supportWhatsAppUrl") && owner.includes("DepositSettings"));
  const salon = (read("app/s/[slug]/page.tsx") + read("app/s/[slug]/public-salon-view.tsx"));
  assert.ok(salon.includes("LEGAL_LINKS") && salon.includes("get_public_salon_deposit"));
});

test("support channel: published number, hours, ready message", () => {
  assert.equal(support.supportWhatsAppNumber(undefined), "966549598318");
  assert.equal(support.SUPPORT_WHATSAPP_DISPLAY, "0549598318");
  assert.equal(support.supportWhatsAppNumber("0551234567"), "966551234567");
  assert.match(support.SUPPORT_HOURS.ar, /الأحد–الخميس/);
  assert.match(support.SUPPORT_HOURS.en, /Sunday–Thursday/);
  assert.ok(support.supportWhatsAppUrl(support.supportMessage("ar"))
    .startsWith("https://wa.me/966549598318?text="));
  assert.deepEqual(
    support.LEGAL_LINKS.map((l) => l.href),
    ["/privacy/", "/terms/", "/refunds/"]);
});

// ---------------------------------------------------------------------------
// Backup restore builder (pure)
// ---------------------------------------------------------------------------

test("backup restore builder validates and orders tables", () => {
  assert.equal(backupLib.validateBackup(null).ok, false);
  assert.equal(backupLib.validateBackup({ format: "x" }).ok, false);
  const backup = {
    format: "menuun-salon-export-v1",
    exported_at: "2026-12-30T00:00:00Z",
    truncated: { appointments: true },
    salon: { id: "11111111-1111-1111-1111-111111111111", slug: "demo" },
    services: [{ id: "22222222-2222-2222-2222-222222222222" }],
    appointments: [],
  };
  const validation = backupLib.validateBackup(backup);
  assert.equal(validation.ok, true);
  assert.deepEqual(validation.truncatedSections, ["appointments"]);
  assert.throws(() => backupLib.buildRestoreSql(backup), /ownerUserId/);
  const sql = backupLib.buildRestoreSql(backup, {
    ownerUserId: "33333333-3333-3333-3333-333333333333",
  });
  assert.ok(sql.startsWith("-- Menuun salon backup restore"));
  assert.ok(sql.includes("begin;") && sql.includes("commit;"));
  assert.ok(sql.includes("disable trigger user"));
  assert.ok(sql.indexOf("insert into public.salons")
    < sql.indexOf("insert into public.services"));
  assert.ok(sql.includes("on conflict (id) do nothing"));
  assert.equal(backupLib.backupCounts(backup).services, 1);
});

// ---------------------------------------------------------------------------
// Behavioural: deposit hold + export/restore round-trip on PostgreSQL
// ---------------------------------------------------------------------------

async function loadPGlite() {
  const candidates = [];
  if (process.env.MENUUN_PGLITE_PATH) candidates.push(process.env.MENUUN_PGLITE_PATH);
  candidates.push("@electric-sql/pglite");
  for (const candidate of candidates) {
    try {
      const mod = await import(
        candidate.startsWith("/") ? pathToFileURL(candidate).href : candidate);
      const base = candidate.startsWith("/") ? dirname(candidate) : null;
      const contrib = async (name) => import(
        base
          ? pathToFileURL(join(base, "contrib", `${name}.js`)).href
          : `@electric-sql/pglite/contrib/${name}`);
      const { btree_gist } = await contrib("btree_gist");
      const { pgcrypto } = await contrib("pgcrypto");
      return { PGlite: mod.PGlite, extensions: { btree_gist, pgcrypto } };
    } catch { /* try next */ }
  }
  return null;
}

async function freshDb(loaded) {
  const db = new loaded.PGlite({ extensions: loaded.extensions });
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
  const migrations = readdirSync(join(root, "supabase/migrations"))
    .filter((f) => f.endsWith(".sql")).sort();
  for (const file of migrations) {
    await db.exec(readFileSync(join(root, "supabase/migrations", file), "utf8"));
  }
  return db;
}

test("deposit hold lifecycle + backup export/restore round-trip (PGlite)", async (t) => {
  const loaded = await loadPGlite();
  if (!loaded) {
    t.skip("PGlite not available (set MENUUN_PGLITE_PATH)");
    return;
  }
  const db = await freshDb(loaded);
  t.after(async () => db.close());
  // Idempotency: the readiness migration applies cleanly twice.
  await db.exec(read("supabase/migrations/20270109090000_readiness_deposit_backup.sql"));

  const q = async (text, params = []) => (await db.query(text, params)).rows;
  const one = async (text, params) => (await q(text, params))[0];
  const rpc = async (text, params) => (await one(text, params)).result;
  const setUid = (uid) => q("select set_config('test.uid', $1, false)", [uid || ""]);

  const owner = "11111111-1111-1111-1111-111111111111";
  const outsider = "55555555-5555-5555-5555-555555555555";
  await q(`insert into auth.users(id,email) values ($1,'o@x.sa'),($2,'x@x.sa')`,
    [owner, outsider]);
  const salonId = (await one(
    `insert into public.salons(slug,name_ar,name_en,timezone,is_active,is_published,created_by,whatsapp)
     values ('deposit-salon','صالون العربون','Deposit Salon','Asia/Riyadh',true,true,$1,'966551234567')
     returning id`, [owner])).id;
  const barberId = (await one(
    `insert into public.barbers(salon_id,display_name) values ($1,'أحمد') returning id`,
    [salonId])).id;
  await q(`insert into public.salon_members(salon_id,user_id,role)
           values ($1,$2,'owner')`, [salonId, owner]);
  const serviceId = (await one(
    `insert into public.services(salon_id,name_ar,name_en,price_sar,duration_minutes)
     values ($1,'قص شعر','Haircut',100,30) returning id`, [salonId])).id;
  await q(`insert into public.business_hours(salon_id,weekday,opens_at,closes_at,is_closed)
           select $1, d, '08:00', '22:00', false from generate_series(0,6) d`,
    [salonId]);

  // Default OFF: public deposit read says disabled, booking not held.
  let pub = await rpc(
    `select public.get_public_salon_deposit('deposit-salon') as result`);
  assert.equal(pub.enabled, false);

  // Outsider cannot change settings; owner can.
  await setUid(outsider);
  await assert.rejects(
    rpc(`select public.update_salon_deposit_settings($1,true,50,2,'x') as result`, [salonId]),
    /SALON_ROLE_REQUIRED/);
  await setUid(owner);
  const settings = await rpc(
    `select public.update_salon_deposit_settings($1,true,50,2,'حوّل إلى آيبان الصالون') as result`,
    [salonId]);
  assert.equal(settings.enabled, true);
  assert.equal(Number(settings.amount_sar), 50);
  pub = await rpc(`select public.get_public_salon_deposit('deposit-salon') as result`);
  assert.equal(pub.enabled, true);
  assert.equal(pub.hold_hours, 2);

  let slot = 0;
  const insertAppt = async (source, status = "pending", daysAhead = 2) => {
    slot += 1;
    const start = new Date(Date.now() + daysAhead * 86400_000 + slot * 3600_000);
    return one(
      `insert into public.appointments
         (salon_id,service_id,barber_id,customer_name,customer_phone,
          starts_at,ends_at,status,service_name_ar_snapshot,
          service_name_en_snapshot,price_sar_snapshot,
          duration_minutes_snapshot,source)
       values ($1,$2,$3,'عميلة','0551234567',$4,$5,$6,'قص شعر','Haircut',100,30,$7)
       returning id, deposit_status, deposit_amount_sar, deposit_deadline`,
      [salonId, serviceId, barberId, start.toISOString(),
       new Date(start.getTime() + 1800_000).toISOString(), status, source]);
  };

  // Public booking is held; manual booking is not.
  const held = await insertAppt("public_web");
  assert.equal(held.deposit_status, "awaiting");
  assert.equal(Number(held.deposit_amount_sar), 50);
  assert.ok(new Date(held.deposit_deadline) > new Date());
  const manual = await insertAppt("owner_manual", "confirmed");
  assert.equal(manual.deposit_status, "none");

  // Plain confirm is blocked while awaiting; deposit confirm locks it.
  await assert.rejects(
    q(`update public.appointments set status='confirmed' where id=$1`, [held.id]),
    /DEPOSIT_AWAITING_CONFIRMATION/);
  await setUid(owner);
  const decided = await rpc(
    `select public.decide_appointment_deposit($1,$2,true) as result`,
    [salonId, held.id]);
  assert.equal(decided.status, "confirmed");
  assert.equal(decided.deposit_status, "confirmed");
  // Second decision is refused.
  await assert.rejects(
    rpc(`select public.decide_appointment_deposit($1,$2,true) as result`, [salonId, held.id]),
    /DEPOSIT_NOT_AWAITING/);

  // Reject path cancels and frees the slot.
  const held2 = await insertAppt("public_web");
  const rejected = await rpc(
    `select public.decide_appointment_deposit($1,$2,false) as result`,
    [salonId, held2.id]);
  assert.equal(rejected.status, "cancelled");
  assert.equal(rejected.deposit_status, "rejected");

  // Deadline expiry: backdate the deadline, lazy expiry cancels.
  const held3 = await insertAppt("public_web");
  await q(`update public.appointments
           set deposit_deadline = now() - interval '1 minute' where id=$1`,
    [held3.id]);
  await rpc(`select public.get_public_salon_deposit('deposit-salon') as result`);
  const expired = await one(
    `select status, deposit_status, cancellation_reason
     from public.appointments where id=$1`, [held3.id]);
  assert.equal(expired.status, "cancelled");
  assert.equal(expired.deposit_status, "expired");
  assert.equal(expired.cancellation_reason, "deposit_hold_expired");

  // --- Backup export -> restore into a second isolated database ---
  await setUid(owner);
  const backup = await rpc(
    `select public.export_salon_data($1) as result`, [salonId]);
  assert.equal(backup.format, "menuun-salon-export-v1");
  assert.ok(Array.isArray(backup.media_assets), "media in export");
  assert.ok(backup.deposit_settings?.enabled === true, "deposit settings in export");
  assert.ok(backup.client_policy, "client policy in export");
  assert.ok(Array.isArray(backup.appointment_events), "events in export");
  const counts = backupLib.backupCounts(backup);
  assert.equal(counts.appointments, 4);
  assert.equal(counts.services, 1);
  assert.equal(counts.barbers, 1);

  const db2 = await freshDb(loaded);
  t.after(async () => db2.close());
  await db2.query(
    `insert into auth.users(id,email) values ($1,'o@x.sa')`, [owner]);
  const restoreSql = backupLib.buildRestoreSql(backup, { ownerUserId: owner });
  await db2.exec(restoreSql);
  // Re-running the restore is a no-op, not a duplicate.
  await db2.exec(restoreSql);
  const q2 = async (text, params = []) => (await db2.query(text, params)).rows;
  const count2 = async (table) =>
    Number((await q2(`select count(*)::int as n from public.${table}`))[0].n);
  assert.equal(await count2("salons"), 1);
  assert.equal(await count2("services"), counts.services);
  assert.equal(await count2("barbers"), counts.barbers);
  assert.equal(await count2("appointments"), counts.appointments);
  assert.equal(await count2("appointment_events"), counts.appointment_events);
  assert.equal(await count2("salon_deposit_settings"), 1);
  assert.equal(await count2("salon_members"), 1, "owner membership recreated");
  const restoredDeposit = (await q2(
    `select deposit_status from public.appointments
     where deposit_status = 'confirmed'`)).length;
  assert.equal(restoredDeposit, 1, "deposit state survives restore");
  const restoredSettings = (await q2(
    `select enabled, amount_sar from public.salon_deposit_settings`))[0];
  assert.equal(restoredSettings.enabled, true);
  assert.equal(Number(restoredSettings.amount_sar), 50);
});
