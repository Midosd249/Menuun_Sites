import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const root = new URL("..", import.meta.url).pathname;
const sql = readFileSync(
  join(root, "supabase/migrations/20270103090000_batch5_activation_selling.sql"),
  "utf8",
);
const lib = await import("../lib/plans.mjs");

const has = (needle) => assert.ok(sql.includes(needle), `missing: ${needle}`);
const lacks = (needle) =>
  assert.ok(!sql.includes(needle), `must not contain: ${needle}`);

// ---------------------------------------------------------------------------
// Library: plans are the single source of truth
// ---------------------------------------------------------------------------

test("lib: three plans, final published prices, real limits", () => {
  assert.equal(lib.TRIAL_DAYS, 14);
  assert.equal(lib.TRIAL_PLAN_KEY, "small");
  assert.deepEqual(lib.PLAN_KEYS, ["solo", "small", "growth"]);
  const [solo, small, growth] = lib.PLANS;
  assert.equal(solo.name_ar, "مستقل");
  assert.equal(small.name_ar, "فريق صغير");
  assert.equal(growth.name_ar, "نمو");
  assert.deepEqual(
    lib.PLANS.map((p) => p.price_sar_monthly),
    [59, 119, 189],
  );
  assert.ok(lib.PLANS.every((p) => p.price_is_final && p.currency === "SAR"));
  assert.deepEqual(lib.PLANS.map((p) => p.max_specialists), [1, 5, 10]);
  assert.deepEqual(lib.PLANS.map((p) => p.max_active_services), [15, 40, 10000]);
  assert.equal(growth.services_unlimited, true);
  assert.deepEqual(lib.PLANS.map((p) => p.max_salons), [1, 1, 3]);
  assert.equal(lib.getPlan("growth"), growth);
  assert.equal(lib.getPlan("enterprise"), null);
  assert.equal(lib.isPlanKey("solo"), true);
  assert.equal(lib.isPlanKey(null), false);
});

test("lib: features are honest — built only, no gateway/auto-WhatsApp", () => {
  for (const plan of lib.PLANS) {
    assert.ok(plan.features.length >= 8);
    for (const feature of plan.features) {
      assert.ok(feature.ar.length > 5 && feature.en.length > 5);
      assert.ok(!/دفع إلكتروني|بوابة دفع|payment gateway/i.test(feature.ar + feature.en));
      assert.ok(!/تلقائياً|automatic/i.test(feature.ar + feature.en), feature.ar);
    }
  }
  // Core features are shared; Growth alone adds the Majlis premium
  // template (the one plan-gated feature, DB-trigger enforced).
  assert.deepEqual(lib.PLANS[0].features, lib.PLANS[1].features);
  assert.deepEqual(lib.PLANS[2].features.slice(0, -1), lib.PLANS[0].features);
  assert.match(lib.PLANS[2].features.at(-1).ar, /المجلس/);
  assert.deepEqual(lib.PLANS.map((p) => p.premium_templates), [false, false, true]);
  assert.equal(lib.planIncludesPremiumTemplates("growth"), true);
  assert.equal(lib.planIncludesPremiumTemplates("small"), false);
  assert.equal(lib.planIncludesPremiumTemplates(null), false);
  // Reminders are described as manual, as built in batch 4.
  assert.ok(
    lib.PLANS[0].features.some((f) => f.ar.includes("يدوياً")),
  );
});

test("lib: managed setup is quote-only, no invented price", () => {
  assert.equal(lib.MANAGED_SETUP.label_ar, "اطلب عرضاً");
  assert.equal(lib.MANAGED_SETUP.price_sar, null);
});

test("lib: platform WhatsApp comes from env only, honest degradation", () => {
  assert.equal(lib.platformWhatsAppNumber(undefined), null);
  assert.equal(lib.platformWhatsAppNumber(""), null);
  assert.equal(lib.platformWhatsAppNumber("not-a-number"), null);
  assert.equal(lib.platformWhatsAppNumber("123"), null);
  assert.equal(lib.buildPlatformWhatsAppUrl("مرحباً", ""), null);
  assert.equal(lib.platformWhatsAppNumber("0551234567"), "966551234567");
  assert.equal(lib.platformWhatsAppNumber("+966 55 123 4567"), "966551234567");
  assert.equal(lib.platformWhatsAppNumber("00966551234567"), "966551234567");
  assert.equal(
    lib.buildPlatformWhatsAppUrl("مرحباً", "0551234567"),
    `https://wa.me/966551234567?text=${encodeURIComponent("مرحباً")}`,
  );
  const message = lib.buildActivationWhatsAppMessage({
    salonName: "أتيليه 09",
    planKey: "small",
  });
  assert.ok(message.includes("فريق صغير") && message.includes("119"));
  assert.ok(message.includes("السعر النهائي"));
  assert.ok(!message.includes("شامل الضريبة"));
  // Owner-controlled salon name: control/bidi chars stripped, capped.
  const evil = lib.buildActivationWhatsAppMessage({
    salonName: "صالون\u202E\u0007 النخبة" + "x".repeat(200),
    planKey: "small",
  });
  assert.ok(!/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(evil));
  assert.ok(lib.sanitizeSalonNameForMessage("a\u2066b").length <= 80);
  assert.equal(lib.sanitizeSalonNameForMessage(null), "");
});

test("lib: effective status mirrors the SQL date rule", () => {
  const now = new Date("2027-01-10T00:00:00Z");
  assert.equal(
    lib.subscriptionEffectiveStatus(
      { status: "trial", trial_ends_at: "2027-01-20T00:00:00Z" }, now),
    "trial",
  );
  assert.equal(
    lib.subscriptionEffectiveStatus(
      { status: "trial", trial_ends_at: "2027-01-01T00:00:00Z" }, now),
    "expired",
  );
  assert.equal(
    lib.subscriptionEffectiveStatus(
      { status: "active", current_period_end: "2027-02-01T00:00:00Z" }, now),
    "active",
  );
  assert.equal(
    lib.subscriptionEffectiveStatus(
      { status: "active", current_period_end: "2027-01-01T00:00:00Z" }, now),
    "expired",
  );
  assert.equal(
    lib.subscriptionEffectiveStatus({ status: "suspended" }, now),
    "suspended",
  );
  assert.equal(lib.subscriptionEffectiveStatus(null, now), "expired");
  assert.equal(
    lib.isBookingOpen(
      { status: "trial", trial_ends_at: "2027-01-20T00:00:00Z" }, now),
    true,
  );
  assert.equal(
    lib.subscriptionDaysRemaining(
      { status: "trial", trial_ends_at: "2027-01-20T00:00:00Z" }, now),
    10,
  );
  assert.equal(
    lib.subscriptionDaysRemaining(
      { status: "trial", trial_ends_at: "2027-01-01T00:00:00Z" }, now),
    0,
  );
});

test("lib: every database error code has Arabic/English copy", () => {
  const premiumSql = readFileSync(
    new URL("../supabase/migrations/20270108090000_premium_majlis_template.sql", import.meta.url),
    "utf8",
  );
  const raised = new Set(
    [...(sql + premiumSql).matchAll(/raise exception '([A-Z_]+)'/g)].map((m) => m[1]),
  );
  // Codes owned by earlier batches / shared auth layer.
  const shared = new Set(["AUTH_REQUIRED", "SALON_ROLE_REQUIRED"]);
  for (const code of raised) {
    if (shared.has(code)) continue;
    assert.ok(
      lib.SUBSCRIPTION_ERROR_CODES.includes(code),
      `no UI copy for ${code}`,
    );
  }
  for (const code of lib.SUBSCRIPTION_ERROR_CODES) {
    assert.ok(raised.has(code), `lib copy for never-raised ${code}`);
    assert.ok(lib.SUBSCRIPTION_ERROR_MESSAGES[code].ar.length > 5);
    assert.ok(lib.SUBSCRIPTION_ERROR_MESSAGES[code].en.length > 5);
  }
  assert.match(
    lib.subscriptionErrorMessage({ message: "SALON_SUBSCRIPTION_INACTIVE" }),
    /متوقف مؤقتاً/,
  );
  assert.match(
    lib.subscriptionErrorMessage("PLAN_SERVICE_LIMIT_REACHED", "en"),
    /limit/i,
  );
  assert.equal(lib.subscriptionErrorMessage("SOMETHING_ELSE"), null);
});

// ---------------------------------------------------------------------------
// Migration contract
// ---------------------------------------------------------------------------

test("batch5 migration: header pins salons ref, deploy order, txn", () => {
  has("kphypflbkbcvgcaupxxm");
  has("ublxptcqefujkbeepylc"); // named only as the never-apply warning
  has("DEPLOY ORDER");
  assert.ok(sql.trimStart().startsWith("-- Menuun Sites / Batch 5"));
  assert.match(sql, /\nbegin;\n/);
  assert.ok(sql.trimEnd().endsWith("commit;"));
  has("NO payment");
  has("gateway");
});

test("batch5 migration: tables, RLS posture, no seeded admin", () => {
  has("create table if not exists private.platform_admins");
  has("create table if not exists public.salon_subscriptions");
  has("salon_id uuid not null unique");
  has("status in ('trial', 'active', 'expired', 'suspended')");
  has("create table if not exists public.subscription_payments");
  has("source in ('manual', 'gateway')");
  has("method in ('bank_transfer', 'cash', 'other', 'card')");
  has("create sequence if not exists private.subscription_invoice_seq");
  has("invoice_number text not null unique");
  has("pending_plan_key");
  has("private.plan_prices");
  for (const plan of lib.PLANS) {
    has(`('${plan.key}', ${plan.price_sar_monthly})`);
  }
  has("subscription_payments_idempotency_uidx");
  has("subscription_payments_reference_uidx");
  has("on delete restrict");
  has("menuun:platform-admins");
  has("IDEMPOTENCY_KEY_REQUIRED");
  has("PAYMENT_REFERENCE_DUPLICATE");
  has("PAYMENT_AMOUNT_BELOW_PLAN_PRICE");
  has("'corrected'");
  has("create table if not exists public.subscription_events");
  has("revoke all on table private.platform_admins");
  has("salon_subscriptions_owner_or_admin_read");
  has("subscription_payments_owner_or_admin_read");
  has("subscription_events_admin_read");
  has("private.is_platform_admin()");
  has("private.salon_role(salon_id) = 'owner'");
  // Bootstrap is documented, executable only outside the API roles,
  // and no admin row is seeded by the migration itself.
  has("bootstrap_platform_admin_by_email");
  has("PLATFORM_ADMIN_USER_NOT_FOUND");
  assert.ok(
    !/insert into private\.platform_admins[^;]*'[0-9a-f-]{36}'/.test(sql),
    "migration must not seed an admin uuid",
  );
  lacks("grant all");
});

test("batch5 migration: trial, limits and booking gate triggers", () => {
  has("salons_start_trial");
  has("interval '14 days'");
  has("'small', 'trial'");
  has("batch5_backfill");
  has("barbers_plan_limit");
  has("services_plan_limit");
  has("PLAN_SPECIALIST_LIMIT_REACHED");
  has("PLAN_SERVICE_LIMIT_REACHED");
  has("PLAN_SALON_LIMIT_REACHED");
  has("salons_account_plan_limit");
  has("appointments_subscription_gate");
  has("new.source = 'public_web'");
  has("SALON_SUBSCRIPTION_INACTIVE");
  // SQL limits mirror lib/plans.mjs numbers.
  for (const plan of lib.PLANS) {
    has(`when '${plan.key}' then ${plan.max_specialists}`);
    has(`when '${plan.key}' then ${plan.max_active_services}`);
    has(`when '${plan.key}' then ${plan.max_salons}`);
    has(String(plan.price_sar_monthly));
  }
});

test("batch5 migration: admin + owner RPC surface", () => {
  for (const fn of [
    "is_platform_admin",
    "get_my_salon_subscription",
    "get_public_salon_booking_state",
    "admin_list_salons",
    "admin_get_salon_subscription",
    "admin_activate_subscription",
    "admin_correct_subscription",
    "admin_suspend_subscription",
    "admin_reactivate_subscription",
    "admin_grant_platform_admin",
    "get_salon_subscription",
    "admin_list_subscription_events",
    "admin_revoke_platform_admin",
  ]) {
    has(`create or replace function public.${fn}(`);
    has(`grant execute on function public.${fn}(`);
  }
  has("require_platform_admin()");
  has("'INV-' ||");
  // Every function pins an empty search_path.
  const fns = sql.split("create or replace function").length - 1;
  const pinned = sql.split("set search_path = ''").length - 1;
  assert.ok(pinned >= fns, `search_path pinned ${pinned}/${fns}`);
});

// ---------------------------------------------------------------------------
// Behavioural: real PostgreSQL via PGlite when available (same harness
// as tests/batch4-backend.test.mjs). Set MENUUN_PGLITE_PATH to
// @electric-sql/pglite's dist/index.js, or install the package.
// Without it this test skips (documented, not silently passed).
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
      const base = candidate.startsWith("/") ? dirname(candidate) : null;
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

test("batch5 behaviour on PostgreSQL (PGlite): trial, limits, expiry, admin", async (t) => {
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
  const migrations = readdirSync(join(root, "supabase/migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const batch5 = "20270103090000_batch5_activation_selling.sql";
  assert.ok(migrations.includes(batch5));
  // Apply everything BEFORE batch 5, seed a pre-existing salon (the
  // Atelier-09 shape), then apply batch 5: it must gain a trial.
  for (const file of migrations.filter((f) => f !== batch5)) {
    await db.exec(readFileSync(join(root, "supabase/migrations", file), "utf8"));
  }

  const q = async (text, params = []) => (await db.query(text, params)).rows;
  const one = async (text, params) => (await q(text, params))[0];
  const rpc = async (text, params) => (await one(text, params)).result;
  // One idempotency uuid per activation intent.
  const K = (n) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const setUid = (uid) =>
    q("select set_config('test.uid', $1, false)", [uid || ""]);
  await q(
    "select set_config('request.headers', $1, false)",
    [JSON.stringify({ "x-forwarded-for": "10.9.9.9" })],
  );

  const owner = "11111111-1111-1111-1111-111111111111";
  const owner2 = "22222222-2222-2222-2222-222222222222";
  const manager = "33333333-3333-3333-3333-333333333333";
  const admin = "44444444-4444-4444-4444-444444444444";
  const admin2 = "55555555-5555-5555-5555-555555555555";
  await q(
    `insert into auth.users(id,email) values
     ($1,'owner@x.sa'),($2,'owner2@x.sa'),($3,'mgr@x.sa'),
     ($4,'admin@x.sa'),($5,'admin2@x.sa')`,
    [owner, owner2, manager, admin, admin2],
  );

  const seedSalon = async (slug, createdBy, members) => {
    const salon = await one(
      `insert into public.salons(slug,name_ar,name_en,timezone,is_active,is_published,created_by,whatsapp)
       values ($1,'صالون الاختبار','Test Salon','Asia/Riyadh',true,true,$2,'966551234567')
       returning id`,
      [slug, createdBy],
    );
    for (const [userId, role] of members) {
      await q(
        "insert into public.salon_members(salon_id,user_id,role) values ($1,$2,$3)",
        [salon.id, userId, role],
      );
    }
    const service = await one(
      `insert into public.services(salon_id,name_ar,name_en,price_sar,duration_minutes)
       values ($1,'قص شعر','Haircut',50,30) returning id`,
      [salon.id],
    );
    const barber = await one(
      `insert into public.barbers(salon_id,display_name,display_name_en)
       values ($1,'أحمد','Ahmed') returning id`,
      [salon.id],
    );
    await q(
      `insert into public.business_hours(salon_id,weekday,opens_at,closes_at,is_closed)
       select $1, d, '09:00', '21:00', false from generate_series(0,6) d`,
      [salon.id],
    );
    return { id: salon.id, slug, serviceId: service.id, barberId: barber.id };
  };

  // Pre-existing salon, created before batch 5 exists.
  const existing = await seedSalon("existing-salon", owner, [
    [owner, "owner"],
    [manager, "manager"],
  ]);

  await db.exec(sql);
  const backfilled = await one(
    `select plan_key, status, trial_ends_at,
            extract(epoch from (trial_ends_at - now())) / 86400 as days
     from public.salon_subscriptions where salon_id = $1`,
    [existing.id],
  );
  assert.equal(backfilled.plan_key, "small");
  assert.equal(backfilled.status, "trial");
  assert.ok(backfilled.days > 13.9 && backfilled.days <= 14, backfilled.days);

  // Idempotency: a second apply neither fails nor resets the trial.
  await db.exec(sql);
  const afterSecond = await one(
    "select trial_ends_at from public.salon_subscriptions where salon_id = $1",
    [existing.id],
  );
  assert.equal(
    new Date(afterSecond.trial_ends_at).getTime(),
    new Date(backfilled.trial_ends_at).getTime(),
  );
  const trialEvents = await one(
    `select count(*)::int as n from public.subscription_events
     where salon_id = $1 and event_kind = 'trial_started'`,
    [existing.id],
  );
  assert.equal(trialEvents.n, 1);

  // New salon gets its trial automatically from the trigger.
  const fresh = await seedSalon("fresh-salon", owner2, [[owner2, "owner"]]);
  const freshSub = await one(
    "select plan_key, status from public.salon_subscriptions where salon_id = $1",
    [fresh.id],
  );
  assert.deepEqual([freshSub.plan_key, freshSub.status], ["small", "trial"]);

  // --- owner read: own only, manager/other owner refused ------------------
  await setUid(owner);
  const mine = await rpc(
    "select public.get_my_salon_subscription($1) as result", [existing.id]);
  assert.equal(mine.effective_status, "trial");
  assert.equal(mine.is_open_for_booking, true);
  assert.equal(mine.limits.max_specialists, 5);
  assert.equal(mine.usage.active_specialists, 1);
  assert.ok(mine.days_remaining >= 13 && mine.days_remaining <= 14);
  assert.deepEqual(mine.payments, []);
  assert.ok(!("notes" in mine), "admin notes never reach the owner");
  await setUid(owner2);
  await assert.rejects(
    q("select public.get_my_salon_subscription($1)", [existing.id]),
    /SALON_ROLE_REQUIRED/,
  );
  await setUid(manager);
  await assert.rejects(
    q("select public.get_my_salon_subscription($1)", [existing.id]),
    /SALON_ROLE_REQUIRED/,
  );

  // Direct table reads under RLS: owner sees only their salon, admin
  // notes column is not granted, anon sees nothing.
  await setUid(owner);
  await q("set role authenticated");
  try {
    const visible = await q("select salon_id from public.salon_subscriptions");
    assert.deepEqual(visible.map((r) => r.salon_id), [existing.id]);
    await assert.rejects(
      q("select notes from public.salon_subscriptions"),
      /permission denied/i,
    );
    const ownPayments = await q(
      "select id, invoice_number from public.subscription_payments where salon_id = $1",
      [fresh.id],
    );
    assert.deepEqual(ownPayments, []);
    const events = await q("select * from public.subscription_events");
    assert.deepEqual(events, [], "events are admin-only");
    await assert.rejects(
      q("select * from private.platform_admins"),
      /permission denied/i,
    );
  } finally {
    await q("reset role");
  }
  await setUid(null);
  await q("set role anon");
  try {
    await assert.rejects(
      q("select * from public.salon_subscriptions"),
      /permission denied/i,
    );
    const state = await rpc(
      "select public.get_public_salon_booking_state($1) as result",
      [existing.slug],
    );
    assert.deepEqual(state, { booking_open: true });
  } finally {
    await q("reset role");
  }

  // --- admin bootstrap + admin-only surface -------------------------------
  await assert.rejects(
    q("select private.bootstrap_platform_admin_by_email('ghost@x.sa')"),
    /PLATFORM_ADMIN_USER_NOT_FOUND/,
  );
  await q("select private.bootstrap_platform_admin_by_email('admin@x.sa')");
  await q("select private.bootstrap_platform_admin_by_email('admin@x.sa')");
  await setUid(owner);
  assert.equal(
    (await one("select public.is_platform_admin() as result")).result, false);
  await assert.rejects(
    q("select public.admin_list_salons(null,null,50,0)"),
    /PLATFORM_ADMIN_REQUIRED/,
  );
  await assert.rejects(
    q("select public.admin_activate_subscription($1,'small',1,119,'bank_transfer','REF-1',null,$2)",
      [existing.id, K(1)]),
    /PLATFORM_ADMIN_REQUIRED/,
  );
  await setUid(admin);
  assert.equal(
    (await one("select public.is_platform_admin() as result")).result, true);

  const list = await rpc(
    "select public.admin_list_salons($1,$2,50,0) as result",
    ["existing", "trial"]);
  assert.equal(list.total, 1);
  assert.equal(list.items[0].slug, "existing-salon");
  assert.equal(list.items[0].owner_email, "owner@x.sa");
  assert.equal(list.items[0].effective_status, "trial");
  const listExpired = await rpc(
    "select public.admin_list_salons(null,'expired',50,0) as result");
  assert.equal(listExpired.total, 0);
  await assert.rejects(
    q("select public.admin_list_salons(null,'bogus',50,0)"),
    /INVALID_SUBSCRIPTION_STATUS/,
  );

  // --- manual activation: validation, invoice, period semantics -----------
  await assert.rejects(
    q("select public.admin_activate_subscription($1,'enterprise',1,119,'bank_transfer','R',null,$2)",
       [existing.id, K(10)]),
    /INVALID_PLAN_KEY/,
  );
  await assert.rejects(
    q("select public.admin_activate_subscription($1,'small',0,119,'bank_transfer','R',null,$2)",
       [existing.id, K(11)]),
    /INVALID_SUBSCRIPTION_MONTHS/,
  );
  await assert.rejects(
    q("select public.admin_activate_subscription($1,'small',1,119,'bank_transfer',null,null,$2)",
       [existing.id, K(12)]),
    /PAYMENT_REFERENCE_REQUIRED/,
  );
  await assert.rejects(
    q("select public.admin_activate_subscription($1,'small',1,-5,'bank_transfer','R',null,$2)",
       [existing.id, K(13)]),
    /INVALID_PAYMENT_AMOUNT/,
  );
  const activated = await rpc(
    `select public.admin_activate_subscription(
       $1,'small',1,119,'bank_transfer','TRX-100','دفعة أولى',$2) as result`,
    [existing.id, K(100)]);
  assert.equal(activated.payment.invoice_number, "INV-000001");
  assert.equal(activated.payment.source, "manual");
  assert.equal(activated.subscription.status, "active");
  assert.equal(activated.subscription.effective_status, "active");
  // Period starts where the trial would have ended: no days lost.
  assert.equal(
    new Date(activated.payment.period_start).getTime(),
    new Date(backfilled.trial_ends_at).getTime(),
  );
  const extended = await rpc(
    `select public.admin_activate_subscription(
       $1,'small',1,119,'cash','RCPT-2',null,$2) as result`,
    [existing.id, K(101)]);
  assert.equal(extended.payment.invoice_number, "INV-000002");
  assert.equal(
    new Date(extended.payment.period_start).getTime(),
    new Date(activated.payment.period_end).getTime(),
  );
  const detail = await rpc(
    "select public.admin_get_salon_subscription($1) as result",
    [existing.id]);
  assert.equal(detail.payments.length, 2);
  assert.equal(detail.subscription.notes, "دفعة أولى");
  assert.deepEqual(
    detail.events.map((e) => e.event_kind).sort(),
    ["activated", "extended", "trial_started"],
  );
  // Owner now sees their invoices through the owner RPC.
  await setUid(owner);
  const mineAfter = await rpc(
    "select public.get_my_salon_subscription($1) as result", [existing.id]);
  assert.equal(mineAfter.payments.length, 2);
  assert.equal(mineAfter.payments[0].invoice_number, "INV-000002");
  await setUid(admin);

  // --- idempotency blocker: replay + duplicate reference + amount rules ---
  const endBefore = extended.subscription.current_period_end;
  const replay = await rpc(
    `select public.admin_activate_subscription(
       $1,'small',1,119,'bank_transfer','TRX-100','دفعة أولى',$2) as result`,
    [existing.id, K(100)]);
  assert.equal(replay.idempotent_replay, true);
  assert.equal(replay.payment.invoice_number, "INV-000001");
  assert.equal(
    new Date(replay.subscription.current_period_end).getTime(),
    new Date(endBefore).getTime(), "replay extends nothing");
  await assert.rejects(
    q(`select public.admin_activate_subscription(
         $1,'small',1,119,'bank_transfer','TRX-100',null,$2)`,
      [existing.id, K(102)]),
    /PAYMENT_REFERENCE_DUPLICATE/,
  );
  await assert.rejects(
    q(`select public.admin_activate_subscription(
         $1,'small',2,238,'bank_transfer','TRX-100',null,$2)`,
      [existing.id, K(100)]),
    /IDEMPOTENCY_KEY_CONFLICT/,
  );
  await assert.rejects(
    q(`select public.admin_activate_subscription(
         $1,'small',1,119,'bank_transfer','TRX-NOKEY',null)`,
      [existing.id]),
    /IDEMPOTENCY_KEY_REQUIRED/,
  );
  await assert.rejects(
    q(`select public.admin_activate_subscription(
         $1,'small',1,119.001,'bank_transfer','TRX-FRAC',null,$2)`,
      [existing.id, K(103)]),
    /INVALID_PAYMENT_AMOUNT/,
  );
  await assert.rejects(
    q(`select public.admin_activate_subscription(
         $1,'small',1,100,'bank_transfer','TRX-LOW',null,$2)`,
      [existing.id, K(104)]),
    /PAYMENT_AMOUNT_BELOW_PLAN_PRICE/,
  );
  // Free/comp activation: amount 0, reference optional, comp reason
  // mandatory and stored.
  await assert.rejects(
    q(`select public.admin_activate_subscription(
         $1,'small',1,0,'other',null,null,$2)`,
      [existing.id, K(105)]),
    /PAYMENT_AMOUNT_BELOW_PLAN_PRICE/,
  );
  const comped = await rpc(
    `select public.admin_activate_subscription(
       $1,'small',1,0,'other',null,null,$2,'إعفاء إطلاق') as result`,
    [existing.id, K(105)]);
  assert.equal(comped.payment.invoice_number, "INV-000003");
  assert.equal(comped.payment.reference, null);
  assert.equal(comped.payment.expected_amount_sar, 119);
  assert.equal(comped.payment.comp_reason, "إعفاء إطلاق");

  // --- audited correction: void the comp payment, shorten explicitly ---
  await assert.rejects(
    q("select public.admin_correct_subscription($1,'  ',null,$2)",
      [existing.id, comped.payment.id]),
    /CORRECTION_REASON_REQUIRED/,
  );
  await assert.rejects(
    q("select public.admin_correct_subscription($1,'سبب',null,null)",
      [existing.id]),
    /SUBSCRIPTION_CORRECTION_EMPTY/,
  );
  const voided = await rpc(
    "select public.admin_correct_subscription($1,'تفعيل مكرر بالخطأ',null,$2) as result",
    [existing.id, comped.payment.id]);
  assert.equal(voided.voided_payment.invoice_number, "INV-000003");
  assert.ok(voided.voided_payment.voided_at);
  assert.equal(
    new Date(voided.subscription.current_period_end).getTime(),
    new Date(endBefore).getTime(),
    "voiding subtracts the payment's period");
  await assert.rejects(
    q("select public.admin_correct_subscription($1,'مرة أخرى',null,$2)",
      [existing.id, comped.payment.id]),
    /PAYMENT_ALREADY_VOIDED/,
  );
  const shortened = await rpc(
    `select public.admin_correct_subscription(
       $1,'تقصير متفق عليه', $2::timestamptz, null) as result`,
    [existing.id,
     new Date(new Date(endBefore).getTime() - 2 * 86400_000).toISOString()]);
  assert.ok(
    new Date(shortened.subscription.current_period_end).getTime()
      < new Date(endBefore).getTime());
  const corrEvents = await q(
    `select metadata from public.subscription_events
     where salon_id = $1 and event_kind = 'corrected' order by created_at`,
    [existing.id]);
  assert.equal(corrEvents.length, 2);
  assert.equal(corrEvents[0].metadata.reason, "تفعيل مكرر بالخطأ");

  // --- plan limits: specialists, services, grandfathering -----------------
  // fresh salon: trial already over, so solo applies immediately.
  await q(
    `update public.salon_subscriptions
     set trial_ends_at = now() - interval '1 hour' where salon_id = $1`,
    [fresh.id]);
  const soloNow = await rpc(
    `select public.admin_activate_subscription(
       $1,'solo',1,59,'bank_transfer','TRX-SOLO',null,$2) as result`,
    [fresh.id, K(200)]);
  assert.equal(soloNow.subscription.plan_key, "solo");
  assert.equal(soloNow.subscription.pending_plan_key, null);
  await assert.rejects(
    q(`insert into public.barbers(salon_id,display_name) values ($1,'ثانٍ')`,
      [fresh.id]),
    /PLAN_SPECIALIST_LIMIT_REACHED/,
  );
  const inactiveBarber = await one(
    `insert into public.barbers(salon_id,display_name,is_active)
     values ($1,'احتياطي',false) returning id`,
    [fresh.id],
  );
  await assert.rejects(
    q("update public.barbers set is_active = true where id = $1",
      [inactiveBarber.id]),
    /PLAN_SPECIALIST_LIMIT_REACHED/,
  );
  // Services: 1 exists, 14 more reach the solo cap of 15, next refused.
  for (let i = 0; i < 14; i += 1) {
    await q(
      `insert into public.services(salon_id,name_ar,price_sar,duration_minutes)
       values ($1,$2,10,30)`,
      [fresh.id, `خدمة ${i}`],
    );
  }
  await assert.rejects(
    q(`insert into public.services(salon_id,name_ar,price_sar,duration_minutes)
       values ($1,'خدمة زائدة',10,30)`, [fresh.id]),
    /PLAN_SERVICE_LIMIT_REACHED/,
  );
  // Grandfathering: a salon over its new limit keeps its rows; edits
  // pass, new activations are refused.
  const over = await seedSalon("over-salon", admin, [[admin, "owner"]]);
  await q(
    `insert into public.barbers(salon_id,display_name) values ($1,'بب'),($1,'جج')`,
    [over.id],
  );
  const overPending = await rpc(
    `select public.admin_activate_subscription(
       $1,'solo',1,30,'cash','RCPT-OVER',null,$2,'خصم متفق عليه') as result`,
    [over.id, K(201)]);
  // Downgrade bought during the trial is deferred: small still governs.
  assert.equal(overPending.subscription.plan_key, "small");
  assert.equal(overPending.subscription.pending_plan_key, "solo");
  assert.ok(overPending.subscription.pending_from);
  assert.equal(overPending.payment.expected_amount_sar, 59);
  await q(
    `insert into public.barbers(salon_id,display_name) values ($1,'رابع')`,
    [over.id]);
  const overCount = await one(
    `select count(*)::int as n from public.barbers
     where salon_id = $1 and is_active`,
    [over.id],
  );
  assert.equal(overCount.n, 4, "downgrade deletes/deactivates nothing");
  await q(
    "update public.barbers set display_name = 'معدّل' where id = $1",
    [over.barberId],
  );
  // Once the pending period begins, solo limits govern new activations
  // while existing rows stay grandfathered.
  await q(
    `update public.salon_subscriptions
     set pending_from = now() - interval '1 minute' where salon_id = $1`,
    [over.id]);
  await assert.rejects(
    q(`insert into public.barbers(salon_id,display_name) values ($1,'دد')`,
      [over.id]),
    /PLAN_SPECIALIST_LIMIT_REACHED/,
  );

  // --- salons per account ---------------------------------------------------
  // owner2 holds solo: a second salon is refused until growth.
  await assert.rejects(
    q(`insert into public.salons(slug,name_ar,created_by)
       values ('second-salon','ثانٍ',$1)`, [owner2]),
    /PLAN_SALON_LIMIT_REACHED/,
  );
  const growthPending = await rpc(
    `select public.admin_activate_subscription(
       $1,'growth',1,189,'bank_transfer','TRX-GROWTH',null,$2) as result`,
    [fresh.id, K(202)]);
  // Upgrade during a paid period grants nothing before its period:
  // solo limits and the 1-salon cap still govern.
  assert.equal(growthPending.subscription.plan_key, "solo");
  assert.equal(growthPending.subscription.pending_plan_key, "growth");
  await assert.rejects(
    q(`insert into public.salons(slug,name_ar,created_by)
       values ('second-salon','ثانٍ',$1)`, [owner2]),
    /PLAN_SALON_LIMIT_REACHED/,
  );
  await assert.rejects(
    q(`insert into public.barbers(salon_id,display_name) values ($1,'مبكر')`,
      [fresh.id]),
    /PLAN_SPECIALIST_LIMIT_REACHED/,
  );
  await q(
    `update public.salon_subscriptions
     set pending_from = now() - interval '1 minute' where salon_id = $1`,
    [fresh.id]);
  await q(
    `insert into public.salons(slug,name_ar,created_by)
     values ('second-salon','ثانٍ',$1)`, [owner2]);
  await q(
    `insert into public.salons(slug,name_ar,created_by)
     values ('third-salon','ثالث',$1)`, [owner2]);
  await assert.rejects(
    q(`insert into public.salons(slug,name_ar,created_by)
       values ('fourth-salon','رابع',$1)`, [owner2]),
    /SALON_LIMIT_REACHED/,
  );
  // Platform admins bypass the account limit (demo/support salons).
  await q(
    `insert into public.salons(slug,name_ar,created_by)
     values ('admin-demo-1','تجريبي',$1),('admin-demo-2','تجريبي ٢',$1)`,
    [admin],
  );

  // --- merciful expiry: public booking stops, nothing else breaks ---------
  const day = new Date(Date.now() + 3 * 86400_000);
  const at = (hourUtc) =>
    new Date(Date.UTC(
      day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hourUtc,
    )).toISOString();
  // Existing future appointment booked while the trial is live.
  await setUid(null);
  const booked = await one(
    `select public.request_salon_appointment(
       $1,$2,$3,'سارة','0551234567',$4,null) as id`,
    [existing.slug, existing.serviceId, existing.barberId, at(7)],
  );
  assert.ok(booked.id);
  // Force expiry (stored status stays 'active', date passes).
  await q(
    `update public.salon_subscriptions
     set current_period_end = now() - interval '1 hour'
     where salon_id = $1`,
    [existing.id],
  );
  await setUid(owner);
  const expiredView = await rpc(
    "select public.get_my_salon_subscription($1) as result", [existing.id]);
  assert.equal(expiredView.effective_status, "expired");
  assert.equal(expiredView.is_open_for_booking, false);
  assert.ok(expiredView.ends_at, "expiry date stays visible");
  await setUid(null);
  await assert.rejects(
    q(`select public.request_salon_appointment(
         $1,$2,$3,'نورة','0559876543',$4,null)`,
      [existing.slug, existing.serviceId, existing.barberId, at(8)]),
    /SALON_SUBSCRIPTION_INACTIVE/,
  );
  const pausedState = await rpc(
    "select public.get_public_salon_booking_state($1) as result",
    [existing.slug]);
  assert.deepEqual(pausedState, { booking_open: false });
  // No existence oracle: missing/unpublished answer identically.
  assert.deepEqual(
    await rpc(
      "select public.get_public_salon_booking_state($1) as result",
      ["no-such-salon-xyz"]),
    { booking_open: false });
  // Existing appointment untouched; manual studio booking still works.
  const existingAppt = await one(
    "select status from public.appointments where id = $1", [booked.id]);
  assert.equal(existingAppt.status, "pending");
  await setUid(owner);
  const manual = await rpc(
    `select public.create_manual_appointment(
       $1::uuid,array[$2::uuid],$3::uuid,'ليلى','0551112223',$4::timestamptz) as result`,
    [existing.id, existing.serviceId, existing.barberId, at(9)]);
  assert.ok(manual.id, "studio manual booking survives expiry");
  // Suspended + expired must not deadlock: activation is refused
  // while suspended, lifting the suspension restores 'expired', and
  // only then can a payment activate the salon again.
  await setUid(admin);
  await rpc(
    "select public.admin_suspend_subscription($1,'تحقق') as result",
    [existing.id]);
  await assert.rejects(
    q(`select public.admin_activate_subscription(
         $1,'small',1,119,'bank_transfer','TRX-BACK',null,$2)`,
      [existing.id, K(300)]),
    /SUBSCRIPTION_SUSPENDED/,
  );
  const unsuspended = await rpc(
    "select public.admin_reactivate_subscription($1,null) as result",
    [existing.id]);
  assert.equal(unsuspended.subscription.effective_status, "expired");
  const revived = await rpc(
    `select public.admin_activate_subscription(
       $1,'small',1,119,'bank_transfer','TRX-BACK',null,$2) as result`,
    [existing.id, K(300)]);
  assert.equal(revived.subscription.effective_status, "active");
  assert.equal(
    new Date(revived.payment.period_start).getTime() <= Date.now(), true,
    "post-expiry activation starts now, not in the past",
  );
  await setUid(null);
  const bookedAgain = await one(
    `select public.request_salon_appointment(
       $1,$2,$3,'هند','0551112224',$4,null) as id`,
    [existing.slug, existing.serviceId, existing.barberId, at(10)],
  );
  assert.ok(bookedAgain.id, "public booking resumes after activation");

  // --- suspend / reactivate on a live salon --------------------------------
  await setUid(admin);
  await assert.rejects(
    q("select public.admin_suspend_subscription($1,'  ')", [fresh.id]),
    /SUSPENSION_REASON_REQUIRED/,
  );
  const suspended = await rpc(
    "select public.admin_suspend_subscription($1,'بلاغ إساءة') as result",
    [fresh.id]);
  assert.equal(suspended.subscription.effective_status, "suspended");
  const suspendedAgain = await rpc(
    "select public.admin_suspend_subscription($1,'بلاغ إساءة') as result",
    [fresh.id]);
  assert.equal(suspendedAgain.already_suspended, true);
  await setUid(null);
  const freshState = await rpc(
    "select public.get_public_salon_booking_state($1) as result",
    [fresh.slug]);
  assert.deepEqual(freshState, { booking_open: false });
  await setUid(admin);
  const reactivated = await rpc(
    "select public.admin_reactivate_subscription($1,'تم التحقق') as result",
    [fresh.id]);
  assert.equal(reactivated.subscription.effective_status, "active");
  await q("update public.salons set is_published = false where id = $1",
    [fresh.id]);
  await setUid(null);
  assert.deepEqual(
    await rpc(
      "select public.get_public_salon_booking_state($1) as result",
      [fresh.slug]),
    { booking_open: false }, "unpublished looks exactly like closed");
  await q("update public.salons set is_published = true where id = $1",
    [fresh.id]);
  await setUid(admin);
  const freshEvents = await q(
    `select event_kind from public.subscription_events
     where salon_id = $1 order by created_at`,
    [fresh.id],
  );
  assert.deepEqual(
    freshEvents.map((e) => e.event_kind),
    ["trial_started", "activated", "activated",
     "suspended", "reactivated"],
  );

  // --- voided reference is reusable; payments restrict salon deletion -----
  const corr = await seedSalon("corr-salon", admin, [[admin, "owner"]]);
  const corrPay = await rpc(
    `select public.admin_activate_subscription(
       $1,'small',1,119,'bank_transfer','TRX-CORR',null,$2) as result`,
    [corr.id, K(400)]);
  await rpc(
    "select public.admin_correct_subscription($1,'أدخلت بالخطأ',null,$2) as result",
    [corr.id, corrPay.payment.id]);
  const corrAgain = await rpc(
    `select public.admin_activate_subscription(
       $1,'small',1,119,'bank_transfer','TRX-CORR',null,$2) as result`,
    [corr.id, K(401)]);
  assert.notEqual(
    corrAgain.payment.invoice_number, corrPay.payment.invoice_number);
  // Payment FKs are restrict (salon deletion itself is also blocked
  // earlier by the owner-protection trigger, so assert the FK shape
  // and that the subscription cannot be deleted under its payments).
  const fkTypes = await q(
    `select confdeltype from pg_catalog.pg_constraint
     where conrelid = 'public.subscription_payments'::regclass
       and contype = 'f'
       and conname in ('subscription_payments_salon_id_fkey',
                       'subscription_payments_subscription_id_fkey')`);
  assert.deepEqual(fkTypes.map((r) => r.confdeltype).sort(), ["r", "r"]);
  await assert.rejects(
    q("delete from public.salon_subscriptions where salon_id = $1",
      [corr.id]),
    /foreign key|violates/i);

  // --- grant / revoke platform admins ---------------------------------------
  const granted = await rpc(
    "select public.admin_grant_platform_admin('admin2@x.sa') as result");
  assert.equal(granted.already_admin, false);
  await setUid(admin2);
  assert.equal(
    (await one("select public.is_platform_admin() as result")).result, true);
  await assert.rejects(
    q("select public.admin_revoke_platform_admin('admin2@x.sa')"),
    /PLATFORM_ADMIN_CANNOT_REVOKE_SELF/,
  );
  await setUid(admin);
  const revoked = await rpc(
    "select public.admin_revoke_platform_admin('admin2@x.sa') as result");
  assert.equal(revoked.was_admin, true);
  await setUid(admin2);
  assert.equal(
    (await one("select public.is_platform_admin() as result")).result, false);
});
