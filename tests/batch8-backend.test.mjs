import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const root = new URL("..", import.meta.url).pathname;
const sql = readFileSync(
  join(
    root,
    "supabase/migrations/20270105090000_batch8_loyalty_reviews_reports.sql",
  ),
  "utf8",
);
const loyalty = await import("../lib/loyalty.mjs");
const reviews = await import("../lib/reviews.mjs");
const reports = await import("../lib/reports.mjs");
const commissions = await import("../lib/commissions.mjs");

const has = (needle) =>
  assert.ok(sql.includes(needle), `missing: ${needle}`);
const lacks = (needle) =>
  assert.ok(!sql.includes(needle), `must not contain: ${needle}`);

// ---------------------------------------------------------------------------
// Library units
// ---------------------------------------------------------------------------

test("lib loyalty: earn math, redemption gates, progress", () => {
  const settings = {
    enabled: true, points_per_visit: 1, points_per_sar: 0.1,
    redemption_min_points: 10,
  };
  assert.equal(loyalty.computeEarnPoints(settings, 100), 11);
  assert.equal(loyalty.computeEarnPoints(settings, 55), 6);
  assert.equal(
    loyalty.computeEarnPoints({ ...settings, enabled: false }, 100), 0);
  assert.deepEqual(loyalty.canRedeem(settings, 20, 10),
    { ok: true, reason: null });
  assert.equal(loyalty.canRedeem(settings, 20, 5).reason,
    "LOYALTY_BELOW_REDEMPTION_MINIMUM");
  assert.equal(loyalty.canRedeem(settings, 8, 10).reason,
    "LOYALTY_INSUFFICIENT_BALANCE");
  assert.deepEqual(loyalty.loyaltyProgress(settings, 4),
    { ready: false, remaining: 6, ratio: 0.4 });
  assert.equal(loyalty.loyaltyProgress(settings, 25).ready, true);
});

test("lib reviews: threshold average, hidden disclosed, validation", () => {
  const two = reviews.summarizeReviews([
    { rating: 5 }, { rating: 4 }, { rating: 1, status: "hidden" },
  ]);
  assert.equal(two.visibleCount, 2);
  assert.equal(two.hiddenCount, 1);
  assert.equal(two.average, null); // below threshold: no public number
  const three = reviews.summarizeReviews([
    { rating: 5 }, { rating: 4 }, { rating: 4 },
  ]);
  assert.equal(three.average, 4.33);
  // Hiding a low review must not inflate the average (all reviews count).
  const withHidden = reviews.summarizeReviews([
    { rating: 5 }, { rating: 5 }, { rating: 5 },
    { rating: 1, status: "hidden" }, { rating: 1, status: "hidden" },
  ]);
  assert.equal(withHidden.average, 3.4);
  assert.equal(withHidden.distribution[1], 2);
  assert.equal(three.distribution[4], 2);
  assert.equal(reviews.validateReviewInput({ rating: 6 }).ok, false);
  assert.equal(reviews.validateReviewInput({ rating: 5 }).ok, true);
  assert.equal(reviews.reviewLinkPath("a b"), "/review/a%20b");
});

test("lib reports: deltas and CSV escaping incl. formula injection", () => {
  assert.equal(reports.deltaPct(150, 100), 50);
  assert.equal(reports.deltaPct(10, 0), null);
  const cmp = reports.compareSummaries(
    { completed: 12, revenue_collected_sar: null },
    { completed: 10, revenue_collected_sar: 500 },
  );
  assert.equal(cmp.completed.delta_pct, 20);
  assert.equal(cmp.revenue_collected_sar.delta, null);
  assert.equal(reports.escapeCsvCell('a,"b"'), '"a,""b"""');
  assert.equal(reports.escapeCsvCell("=SUM(A1:A9)"), "'=SUM(A1:A9)");
  assert.equal(reports.escapeCsvCell("  =SUM(A1:A9)"), "'  =SUM(A1:A9)");
  assert.equal(reports.escapeCsvCell("+966500000000"), "'+966500000000");
  assert.equal(reports.escapeCsvCell(null), "");
  const csv = reports.appointmentsToCsv({
    rows: [{ appointment_id: "1", customer_name: "سارة", status: "completed" }],
  });
  assert.ok(csv.startsWith("\uFEFFappointment_id,"));
  assert.ok(csv.includes("سارة"));
  const summaryCsv = reports.reportSummaryToCsv({
    summary: { completed: 3 }, previous_summary: { completed: 2 },
  });
  assert.ok(summaryCsv.includes("completed,3,2,1,50"));
});

test("lib commissions: specificity resolution and math", () => {
  const rules = [
    { barber_id: null, service_id: null, kind: "percent", value: 10 },
    { barber_id: "b1", service_id: null, kind: "percent", value: 20 },
    { barber_id: null, service_id: "s1", kind: "fixed", value: 15 },
    { barber_id: "b1", service_id: "s1", kind: "percent", value: 30 },
  ];
  assert.equal(
    commissions.resolveCommissionRule(rules, "b1", "s1").value, 30);
  assert.equal(
    commissions.resolveCommissionRule(rules, "b1", "s2").value, 20);
  assert.equal(
    commissions.resolveCommissionRule(rules, "b2", "s1").value, 15);
  assert.equal(
    commissions.resolveCommissionRule(rules, "b2", "s2").value, 10);
  assert.equal(commissions.computeCommission(rules[0], 333), 33.3);
  assert.equal(commissions.computeCommission(rules[2], 333), 15);
  assert.deepEqual(commissions.commissionTotals([
    { status: "accrued", amount_sar: 10.1 },
    { status: "paid", amount_sar: 5 },
    { status: "void", amount_sar: 99 },
  ]), { outstandingSar: 10.1, paidSar: 5 });
});

// ---------------------------------------------------------------------------
// Migration contract
// ---------------------------------------------------------------------------

test("contract: salon project only, no restaurant references, no deletes", () => {
  has("kphypflbkbcvgcaupxxm");
  lacks("ublxptcqefujkbeepylc");
  lacks("drop table");
  // Reviews/loyalty rows are never deleted by RPCs.
  lacks("delete from public.salon_reviews");
  lacks("delete from public.loyalty_transactions");
});

test("contract: RLS on every new table, writes RPC-only", () => {
  for (const table of [
    "public.salon_loyalty_settings", "public.loyalty_transactions",
    "private.loyalty_point_lots", "public.salon_reviews",
    "private.review_tokens", "public.commission_rules",
    "public.commission_entries", "private.app_error_log",
  ]) {
    has(`alter table ${table} enable row level security`);
    has(`revoke all on table ${table} from public, anon, authenticated`);
  }
  lacks("grant insert");
  lacks("grant update");
  lacks("grant delete");
});

test("contract: honest reviews + loyalty + revenue gating markers", () => {
  has("REVIEW_REQUIRES_COMPLETED_APPOINTMENT");
  has("SELF_REVIEW_NOT_ALLOWED");
  has("REVIEW_ALREADY_SUBMITTED");
  has("hidden_count");
  has("v_visible >= 3");
  has("LOYALTY_LEDGER_IMMUTABLE");
  has("appointments_earn_loyalty");
  has("revenue_visible");
  has("payment_revoked_or_incomplete");
  has("menuun-salon-export-v1");
});

// ---------------------------------------------------------------------------
// Behavioural: real PostgreSQL via PGlite when available (same loader
// as batch 4; skips with a documented reason otherwise).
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

test("batch8 behaviour on PostgreSQL (PGlite): loyalty, reviews, reports, commissions, export", async (t) => {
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
  for (const file of migrations) {
    await db.exec(readFileSync(join(root, "supabase/migrations", file), "utf8"));
  }
  // Idempotency: batch 8 applies cleanly a second time.
  await db.exec(sql);

  const q = async (text, params = []) => (await db.query(text, params)).rows;
  const one = async (text, params) => (await q(text, params))[0];
  const rpc = async (text, params) => (await one(text, params)).result;
  const setUid = (uid) =>
    q("select set_config('test.uid', $1, false)", [uid || ""]);
  const rejects = async (promise, code) => {
    await assert.rejects(promise, (err) => {
      assert.ok(
        String(err.message).includes(code),
        `expected ${code}, got: ${err.message}`,
      );
      return true;
    });
  };

  const owner = "11111111-1111-1111-1111-111111111111";
  const manager = "22222222-2222-2222-2222-222222222222";
  const receptionist = "33333333-3333-3333-3333-333333333333";
  const specialist = "44444444-4444-4444-4444-444444444444";
  const outsider = "55555555-5555-5555-5555-555555555555";
  await q(
    `insert into auth.users(id,email) values
     ($1,'o@x.sa'),($2,'m@x.sa'),($3,'r@x.sa'),($4,'s@x.sa'),($5,'x@x.sa')`,
    [owner, manager, receptionist, specialist, outsider],
  );
  const salon = await one(
    `insert into public.salons(slug,name_ar,name_en,timezone,is_active,is_published,created_by,whatsapp)
     values ('test-salon','صالون الاختبار','Test Salon','Asia/Riyadh',true,true,$1,'966551234567')
     returning id`,
    [owner],
  );
  const salonId = salon.id;
  const barberA = (await one(
    `insert into public.barbers(salon_id,display_name)
     values ($1,'أحمد') returning id`, [salonId])).id;
  const barberB = (await one(
    `insert into public.barbers(salon_id,display_name)
     values ($1,'سارة') returning id`, [salonId])).id;
  await q(
    `insert into public.salon_members(salon_id,user_id,role,barber_id)
     values ($1,$2,'owner',null),($1,$3,'manager',null),
            ($1,$4,'receptionist',null),($1,$5,'specialist',$6)`,
    [salonId, owner, manager, receptionist, specialist, barberA],
  );
  const service = (await one(
    `insert into public.services(salon_id,name_ar,name_en,price_sar,duration_minutes)
     values ($1,'قص شعر','Haircut',100,30) returning id`, [salonId])).id;
  const service2 = (await one(
    `insert into public.services(salon_id,name_ar,name_en,price_sar,duration_minutes)
     values ($1,'صبغة','Color',50,60) returning id`, [salonId])).id;

  let slot = 0;
  const makeAppointment = async ({
    phone = "0551234567", name = "عميلة أولى", barber = barberA,
    svc = service, price = 100, daysAgo = 1,
  } = {}) => {
    slot += 1;
    const start = new Date(
      Date.now() - daysAgo * 86400_000 + slot * 3600_000);
    const row = await one(
      `insert into public.appointments
         (salon_id,service_id,barber_id,customer_name,customer_phone,
          starts_at,ends_at,status,service_name_ar_snapshot,
          service_name_en_snapshot,price_sar_snapshot,
          duration_minutes_snapshot,source)
       values ($1,$2,$3,$4,$5,$6,$7,'confirmed','قص شعر','Haircut',$8,30,
               'owner_manual')
       returning id, client_id`,
      [salonId, svc, barber, name, phone, start.toISOString(),
       new Date(start.getTime() + 1800_000).toISOString(), price],
    );
    return row;
  };
  const setStatus = (id, status) =>
    q("update public.appointments set status=$2 where id=$1", [id, status]);
  const pay = async (id, amount) => {
    await setUid(owner);
    return rpc(
      `select public.record_appointment_payment($1,$2,true,$3,'cash',now())
       as result`,
      [salonId, id, amount],
    );
  };

  // --- loyalty settings: role gates -------------------------------------
  await setUid(receptionist);
  await rejects(
    rpc(`select public.upsert_loyalty_settings($1,true,1,0.1,10,null,'خدمة مجانية',null) as result`,
      [salonId]),
    "SALON_ROLE_REQUIRED",
  );
  await setUid(owner);
  const settings = await rpc(
    `select public.upsert_loyalty_settings($1,true,1,0.1,10,90,'خدمة مجانية','Free service') as result`,
    [salonId],
  );
  assert.equal(settings.enabled, true);
  assert.equal(settings.redemption_min_points, 10);

  // --- earn only on completion, once ------------------------------------
  const appt1 = await makeAppointment();
  assert.ok(appt1.client_id, "client auto-linked by phone");
  let loyaltyState = await rpc(
    `select public.get_client_loyalty($1,$2) as result`,
    [salonId, appt1.client_id],
  );
  assert.equal(loyaltyState.balance, 0, "no points before completion");
  await setStatus(appt1.id, "completed");
  loyaltyState = await rpc(
    `select public.get_client_loyalty($1,$2) as result`,
    [salonId, appt1.client_id],
  );
  assert.equal(loyaltyState.balance, 11, "1 visit + floor(100*0.1)");
  assert.equal(loyaltyState.transactions.length, 1);
  assert.equal(loyaltyState.transactions[0].kind, "earn");

  // Cancelled / no-show earn nothing.
  const apptCancel = await makeAppointment({ daysAgo: 2 });
  await q(
    `update public.appointments
     set status='cancelled', cancellation_reason='طلب العميلة'
     where id=$1`, [apptCancel.id]);
  loyaltyState = await rpc(
    `select public.get_client_loyalty($1,$2) as result`,
    [salonId, appt1.client_id],
  );
  assert.equal(loyaltyState.balance, 11);

  // --- redemption gates ---------------------------------------------------
  await setUid(receptionist);
  await rejects(
    rpc(`select public.redeem_loyalty_points($1,$2,10,null) as result`,
      [salonId, appt1.client_id]),
    "SALON_ROLE_REQUIRED",
  );
  await setUid(manager);
  await rejects(
    rpc(`select public.redeem_loyalty_points($1,$2,5,null) as result`,
      [salonId, appt1.client_id]),
    "LOYALTY_BELOW_REDEMPTION_MINIMUM",
  );
  await rejects(
    rpc(`select public.redeem_loyalty_points($1,$2,50,null) as result`,
      [salonId, appt1.client_id]),
    "LOYALTY_INSUFFICIENT_BALANCE",
  );
  const redeemed = await rpc(
    `select public.redeem_loyalty_points($1,$2,10,'استبدال عند الاستقبال') as result`,
    [salonId, appt1.client_id],
  );
  assert.equal(redeemed.balance, 1);
  assert.equal(redeemed.reward_label_ar, "خدمة مجانية");

  // Ledger is immutable.
  await rejects(
    q(`update public.loyalty_transactions set points=999
       where salon_id=$1`, [salonId]),
    "LOYALTY_LEDGER_IMMUTABLE",
  );
  await rejects(
    q(`delete from public.loyalty_transactions where salon_id=$1`,
      [salonId]),
    "LOYALTY_LEDGER_IMMUTABLE",
  );

  // Manual adjustment: owner only, reason required.
  await setUid(manager);
  await rejects(
    rpc(`select public.adjust_loyalty_points($1,$2,5,'تعويض') as result`,
      [salonId, appt1.client_id]),
    "SALON_ROLE_REQUIRED",
  );
  await setUid(owner);
  const adjusted = await rpc(
    `select public.adjust_loyalty_points($1,$2,9,'تعويض عن تأخير') as result`,
    [salonId, appt1.client_id],
  );
  assert.equal(adjusted.balance, 10);

  // Expiry: backdate the adjust lot, balance drops, ledger records it.
  await q(
    `update private.loyalty_point_lots
     set expires_at = now() - interval '1 day'
     where salon_id=$1 and client_id=$2 and remaining_points > 0`,
    [salonId, appt1.client_id],
  );
  loyaltyState = await rpc(
    `select public.get_client_loyalty($1,$2) as result`,
    [salonId, appt1.client_id],
  );
  assert.equal(loyaltyState.balance, 0, "expired points never count");
  assert.ok(
    loyaltyState.transactions.some((x) => x.kind === "expire"),
    "expiry formalised in ledger",
  );

  // --- commissions: completed + collected only ----------------------------
  await setUid(owner);
  await rpc(
    `select public.upsert_commission_rule($1,null,null,'percent',10) as result`,
    [salonId],
  );
  await rpc(
    `select public.upsert_commission_rule($1,$2,$3,'percent',25) as result`,
    [salonId, barberA, service],
  );
  // appt1 completed but unpaid: no commission yet.
  let commissionReport = await rpc(
    `select public.get_commission_report($1,current_date-30,current_date+1) as result`,
    [salonId],
  );
  assert.equal(
    commissionReport.by_barber.find((b) => b.barber_id === barberA)
      .outstanding_sar, 0);
  await pay(appt1.id, 100);
  commissionReport = await rpc(
    `select public.get_commission_report($1,current_date-30,current_date+1) as result`,
    [salonId],
  );
  // Specific barber+service rule (25%) beats salon default (10%).
  assert.equal(
    Number(commissionReport.by_barber.find((b) => b.barber_id === barberA)
      .outstanding_sar), 25);
  // Payment correction re-accrues unpaid entries.
  await pay(appt1.id, 80);
  commissionReport = await rpc(
    `select public.get_commission_report($1,current_date-30,current_date+1) as result`,
    [salonId],
  );
  assert.equal(
    Number(commissionReport.by_barber.find((b) => b.barber_id === barberA)
      .outstanding_sar), 20);
  const entryId = commissionReport.entries[0].id;
  const paidMark = await rpc(
    `select public.mark_commissions_paid($1,array[$2]::uuid[]) as result`,
    [salonId, entryId],
  );
  assert.equal(paidMark.paid_entries, 1);
  assert.equal(Number(paidMark.paid_total_sar), 20);
  // Specialist sees only own statement; receptionist sees none.
  await setUid(specialist);
  const ownStatement = await rpc(
    `select public.get_commission_report($1,current_date-30,current_date+1,$2) as result`,
    [salonId, barberB], // asking for someone else is overridden
  );
  assert.equal(ownStatement.by_barber.length, 1);
  assert.equal(ownStatement.by_barber[0].barber_id, barberA);
  await setUid(receptionist);
  await rejects(
    rpc(`select public.get_commission_report($1,current_date-30,current_date+1) as result`,
      [salonId]),
    "SALON_ROLE_REQUIRED",
  );

  // --- reviews -------------------------------------------------------------
  await setUid(owner);
  const apptPending = await makeAppointment({ daysAgo: 0 });
  await rejects(
    rpc(`select public.issue_review_link($1,$2) as result`,
      [salonId, apptPending.id]),
    "REVIEW_REQUIRES_COMPLETED_APPOINTMENT",
  );
  const link1 = await rpc(
    `select public.issue_review_link($1,$2) as result`,
    [salonId, appt1.id],
  );
  assert.ok(link1.review_token.length >= 40);
  // Only the hash is stored.
  const stored = await one(
    `select encode(token_hash,'hex') as h from private.review_tokens
     where appointment_id=$1`, [appt1.id]);
  assert.notEqual(stored.h, link1.review_token);
  // Self-review by a signed-in member is blocked.
  await setUid(owner);
  await rejects(
    rpc(`select public.submit_review($1,5,'رائع',null) as result`,
      [link1.review_token]),
    "SELF_REVIEW_NOT_ALLOWED",
  );
  // Anonymous client submission works once.
  await setUid(null);
  const review1 = await rpc(
    `select public.submit_review($1,5,'تجربة ممتازة','أم فهد') as result`,
    [link1.review_token],
  );
  assert.equal(review1.status, "visible");
  await rejects(
    rpc(`select public.submit_review($1,1,'مرة ثانية',null) as result`,
      [link1.review_token]),
    "REVIEW_LINK_INVALID_OR_EXPIRED",
  );
  await rejects(
    rpc(`select public.submit_review($1,5,null,null) as result`,
      ["not-a-real-token"]),
    "REVIEW_LINK_INVALID_OR_EXPIRED",
  );
  // Duplicate review for the same appointment cannot be re-issued.
  await setUid(owner);
  await rejects(
    rpc(`select public.issue_review_link($1,$2) as result`,
      [salonId, appt1.id]),
    "REVIEW_ALREADY_SUBMITTED",
  );

  // Two more reviews to cross the public-average threshold.
  for (const [phone, rating] of [["0552222222", 4], ["0553333333", 4]]) {
    const a = await makeAppointment({
      phone, name: "عميلة أخرى", barber: barberB, svc: service2, price: 50,
    });
    await setStatus(a.id, "completed");
    await setUid(owner);
    const link = await rpc(
      `select public.issue_review_link($1,$2) as result`, [salonId, a.id]);
    await setUid(null);
    await rpc(
      `select public.submit_review($1,$2,null,null) as result`,
      [link.review_token, rating],
    );
  }
  await setUid(null);
  let publicReviews = await rpc(
    `select public.get_public_salon_reviews('test-salon') as result`, []);
  assert.equal(publicReviews.summary.visible_count, 3);
  assert.equal(Number(publicReviews.summary.average_rating), 4.33);
  assert.equal(publicReviews.summary.hidden_count, 0);

  // Hide requires a reason, is documented, and drops the average below
  // threshold honestly (count + hidden_count stay visible).
  await setUid(receptionist);
  await rejects(
    rpc(`select public.set_review_visibility($1,$2,true,'إساءة') as result`,
      [salonId, review1.review_id]),
    "SALON_ROLE_REQUIRED",
  );
  await setUid(owner);
  await rejects(
    rpc(`select public.set_review_visibility($1,$2,true,null) as result`,
      [salonId, review1.review_id]),
    "REVIEW_HIDE_REASON_REQUIRED",
  );
  await rpc(
    `select public.set_review_visibility($1,$2,true,'يحتوي رقم جوال') as result`,
    [salonId, review1.review_id],
  );
  await setUid(null);
  publicReviews = await rpc(
    `select public.get_public_salon_reviews('test-salon') as result`, []);
  assert.equal(publicReviews.summary.visible_count, 2);
  assert.equal(publicReviews.summary.hidden_count, 1);
  assert.equal(publicReviews.summary.average_rating, null);
  // Reply + unhide restore.
  await setUid(manager);
  const reply = await rpc(
    `select public.reply_to_review($1,$2,'شكراً لثقتك') as result`,
    [salonId, review1.review_id],
  );
  assert.equal(reply.owner_reply, "شكراً لثقتك");
  await rpc(
    `select public.set_review_visibility($1,$2,false,null) as result`,
    [salonId, review1.review_id],
  );

  // --- reports ---------------------------------------------------------------
  await setUid(owner);
  const report = await rpc(
    `select public.get_salon_report($1,current_date-6,current_date) as result`,
    [salonId],
  );
  assert.equal(report.revenue_visible, true);
  assert.ok(report.summary.completed >= 3);
  assert.ok(report.summary.cancelled >= 1);
  assert.equal(Number(report.summary.revenue_collected_sar), 80);
  assert.ok(report.previous_summary, "previous period present");
  assert.ok(Array.isArray(report.by_barber));
  assert.ok(Array.isArray(report.by_day));
  assert.equal(report.by_day.length, 7);
  // Receptionist: no revenue. Specialist: own appointments only.
  await setUid(receptionist);
  const recReport = await rpc(
    `select public.get_salon_report($1,current_date-6,current_date) as result`,
    [salonId],
  );
  assert.equal(recReport.revenue_visible, false);
  assert.equal(recReport.summary.revenue_collected_sar, null);
  assert.equal(recReport.by_payment_method, null);
  await setUid(specialist);
  const specReport = await rpc(
    `select public.get_salon_report($1,current_date-6,current_date) as result`,
    [salonId],
  );
  assert.equal(specReport.scoped_to_own_appointments, true);
  assert.equal(specReport.by_barber.length, 1);
  assert.equal(specReport.by_barber[0].barber_id, barberA);
  await setUid(outsider);
  await rejects(
    rpc(`select public.get_salon_report($1,current_date-6,current_date) as result`,
      [salonId]),
    "SALON_ROLE_REQUIRED",
  );
  await setUid(owner);
  await rejects(
    rpc(`select public.get_salon_report($1,current_date,current_date-6) as result`,
      [salonId]),
    "INVALID_REPORT_PERIOD",
  );

  // CSV rows export honours the same gating.
  const rowsExport = await rpc(
    `select public.export_appointments_rows($1,current_date-6,current_date) as result`,
    [salonId],
  );
  assert.ok(rowsExport.rows.length >= 4);
  assert.equal(rowsExport.revenue_visible, true);
  await setUid(specialist);
  const specRows = await rpc(
    `select public.export_appointments_rows($1,current_date-6,current_date) as result`,
    [salonId],
  );
  assert.ok(specRows.rows.every((r) => r.customer_phone === null));

  // --- full export + error log ------------------------------------------------
  await setUid(manager);
  await rejects(
    rpc(`select public.export_salon_data($1) as result`, [salonId]),
    "SALON_ROLE_REQUIRED",
  );
  await setUid(owner);
  const bundle = await rpc(
    `select public.export_salon_data($1) as result`, [salonId]);
  assert.equal(bundle.format, "menuun-salon-export-v1");
  assert.ok(bundle.appointments.length >= 4);
  assert.ok(bundle.loyalty_transactions.length >= 3);
  assert.equal(bundle.reviews.length, 3);
  assert.ok(!JSON.stringify(bundle).includes("token_hash"),
    "export never contains token hashes");

  const logged = await rpc(
    `select public.log_app_error($1,'studio','TEST_CODE','something failed','{"page":"reports"}'::jsonb) as result`,
    [salonId],
  );
  assert.ok(logged.error_id > 0);
  const errors = await rpc(
    `select public.list_app_errors($1) as result`, [salonId]);
  assert.equal(errors.errors[0].code, "TEST_CODE");
  await setUid(outsider);
  await rejects(
    rpc(`select public.log_app_error($1,'x',null,'boom','{}'::jsonb) as result`,
      [salonId]),
    "SALON_ROLE_REQUIRED",
  );

  // --- multi-item commissions allocate collected amount by price ----------
  await setUid(owner);
  const multi = await makeAppointment({
    phone: "0554444444", name: "عميلة متعددة", price: 150,
  });
  await q(
    `insert into public.appointment_items
       (salon_id,appointment_id,service_id,barber_id,sort_order,
        starts_at,ends_at,service_name_ar_snapshot,
        service_name_en_snapshot,price_sar_snapshot,
        duration_minutes_snapshot)
     select salon_id,id,$2,$3,0,starts_at,ends_at,'قص شعر','Haircut',100,30
     from public.appointments where id=$1`,
    [multi.id, service, barberA],
  );
  await q(
    `insert into public.appointment_items
       (salon_id,appointment_id,service_id,barber_id,sort_order,
        starts_at,ends_at,service_name_ar_snapshot,
        service_name_en_snapshot,price_sar_snapshot,
        duration_minutes_snapshot)
     select salon_id,id,$2,$3,1,starts_at,ends_at,'صبغة','Color',50,60
     from public.appointments where id=$1`,
    [multi.id, service2, barberB],
  );
  await setStatus(multi.id, "completed");
  await pay(multi.id, 150);
  const multiEntries = await q(
    `select barber_id, amount_sar from public.commission_entries
     where appointment_id=$1 and status='accrued' order by amount_sar desc`,
    [multi.id],
  );
  assert.equal(multiEntries.length, 2);
  assert.equal(Number(multiEntries[0].amount_sar), 25); // 25% of 100
  assert.equal(multiEntries[0].barber_id, barberA);
  assert.equal(Number(multiEntries[1].amount_sar), 5); // default 10% of 50
  assert.equal(multiEntries[1].barber_id, barberB);

  // --- expired review token + loyalty disabled earns nothing --------------
  const expiring = await makeAppointment({
    phone: "0555555555", name: "عميلة منتهية",
  });
  await setStatus(expiring.id, "completed");
  await setUid(owner);
  const expLink = await rpc(
    `select public.issue_review_link($1,$2) as result`,
    [salonId, expiring.id]);
  await q(
    `update private.review_tokens
     set expires_at = now() - interval '1 hour' where appointment_id=$1`,
    [expiring.id]);
  await setUid(null);
  await rejects(
    rpc(`select public.submit_review($1,5,null,null) as result`,
      [expLink.review_token]),
    "REVIEW_LINK_INVALID_OR_EXPIRED",
  );
  await setUid(owner);
  await rpc(
    `select public.upsert_loyalty_settings($1,false,1,0.1,10,90,null,null) as result`,
    [salonId],
  );
  const disabledAppt = await makeAppointment({
    phone: "0556666666", name: "عميلة بلا ولاء",
  });
  await setStatus(disabledAppt.id, "completed");
  const disabledState = await rpc(
    `select public.get_client_loyalty($1,$2) as result`,
    [salonId, disabledAppt.client_id],
  );
  assert.equal(disabledState.balance, 0);
  assert.equal(disabledState.transactions.length, 0);

  // --- security review fixes ---------------------------------------------
  // Inflated recorded payment is rejected (revenue/commission integrity).
  await setUid(receptionist);
  await rejects(
    rpc(`select public.record_appointment_payment($1,$2,true,100000,'cash',now()) as result`,
      [salonId, appt1.id]),
    "PAYMENT_AMOUNT_EXCEEDS_LISTED_VALUE",
  );
  // Unassigned appointment can be paid (no commission entry, no crash),
  // and a fixed rule never pays on a zero collection.
  await setUid(owner);
  await rpc(`select public.upsert_commission_rule($1,$2,null,'fixed',500) as result`,
    [salonId, barberB]);
  const unassigned = await makeAppointment({
    phone: "0557777777", name: "عميلة بلا مختص", barber: null,
  });
  await setStatus(unassigned.id, "completed");
  await pay(unassigned.id, 100);
  const zeroPaid = await makeAppointment({
    phone: "0558888888", name: "عميلة صفر", barber: barberB,
  });
  await setStatus(zeroPaid.id, "completed");
  await pay(zeroPaid.id, 0);
  const zeroEntries = await q(
    `select id from public.commission_entries where appointment_id=$1`,
    [zeroPaid.id]);
  assert.equal(zeroEntries.length, 0, "no fixed commission on zero collected");
  // Redeem idempotency: same key replays, never deducts twice.
  await rpc(`select public.upsert_loyalty_settings($1,true,10,0,5,null,null,null) as result`,
    [salonId]);
  const idemAppt = await makeAppointment({
    phone: "0559999999", name: "عميلة مفتاح",
  });
  await setStatus(idemAppt.id, "completed");
  const key = "99999999-9999-9999-9999-999999999999";
  const first = await rpc(
    `select public.redeem_loyalty_points($1,$2,5,null,$3) as result`,
    [salonId, idemAppt.client_id, key]);
  const replay = await rpc(
    `select public.redeem_loyalty_points($1,$2,5,null,$3) as result`,
    [salonId, idemAppt.client_id, key]);
  assert.equal(first.balance, 5);
  assert.equal(replay.balance, 5);
  assert.equal(replay.idempotent_replay, true);
  await rejects(
    rpc(`select public.redeem_loyalty_points($1,$2,10,null,$3) as result`,
      [salonId, idemAppt.client_id, key]),
    "IDEMPOTENCY_KEY_REUSED",
  );
  // Receptionist bulk export carries no phone numbers.
  await setUid(receptionist);
  const recRows = await rpc(
    `select public.export_appointments_rows($1,current_date-6,current_date) as result`,
    [salonId]);
  assert.ok(recRows.rows.every((r) => r.customer_phone === null));
  // Error-log context secrets are stripped server-side.
  await setUid(owner);
  await rpc(
    `select public.log_app_error($1,'studio','SCRUB','x','{"path":"/booking/SECRETTOKEN","phone":"9665","ok":1}'::jsonb) as result`,
    [salonId]);
  const scrubbed = await rpc(
    `select public.list_app_errors($1) as result`, [salonId]);
  assert.equal(scrubbed.errors[0].context.path, "/booking/[token]");
  assert.equal(scrubbed.errors[0].context.phone, undefined);
  // Hiding low reviews does not raise the public average.
  await setUid(null);
  const beforeHide = await rpc(
    `select public.get_public_salon_reviews('test-salon') as result`, []);
  assert.equal(beforeHide.summary.average_includes_hidden, true);
  assert.equal(beforeHide.summary.total_count,
    beforeHide.summary.visible_count + beforeHide.summary.hidden_count);
});
