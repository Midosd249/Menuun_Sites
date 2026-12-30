import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { latinDigits, phoneDigits } from "../lib/phone-digits.mjs";
import { studioErrorMessage } from "../lib/studio-errors.mjs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("M1: Arabic-Indic phone digits normalize to Latin", () => {
  assert.equal(phoneDigits("٠٥٥٥١٢٣٤٥٦"), "0555123456");
  assert.equal(phoneDigits("۰۵۵۵۱۲۳۴۵۶"), "0555123456");
  assert.equal(latinDigits("+٩٦٦ ٥٥٥"), "+966 555");
  assert.equal(phoneDigits(""), "");
});

test("M5: studio errors are Arabic, specific, never raw DB text", () => {
  assert.match(studioErrorMessage({ message: "LOYALTY_INSUFFICIENT_BALANCE" }), /لا يكفي/);
  assert.match(studioErrorMessage({ message: 'duplicate key value violates unique constraint "x_pkey"' }), /موجود أصلاً/);
  assert.ok(!studioErrorMessage({ message: 'relation "salon_reviews" does not exist' }).includes("salon_reviews"));
  assert.match(studioErrorMessage({ message: "REVIEW_LINK_INVALID_OR_EXPIRED" }, "en"), /invalid or expired/);
});

test("H1: salon page caches getSalon and parallelizes RPCs; middleware skips public auth", () => {
  const page = (read("app/s/[slug]/page.tsx") + read("app/s/[slug]/public-salon-view.tsx"));
  assert.match(page, /const getSalon = cache\(/);
  assert.match(page, /Promise\.allSettled/);
  assert.match(page, /get_public_salon_reviews/);
  const mw = read("middleware.ts");
  assert.match(mw, /!privateRoute && !hasSessionCookie/);
  assert.match(mw, /"\/admin"/);
});

test("H2: owner overview loads upcoming/pending separately with truncation notice", () => {
  const page = read("app/owner/page.tsx");
  assert.match(page, /starts_at\.gte\.\$\{nowIso\},status\.eq\.pending/);
  assert.match(page, /appointmentsTruncated/);
  assert.ok(!page.includes("limit(500),\n      client.from(\"business_hours\")"));
});

test("H3/M2: daily cron sweep exists; dispatch is rate-limited with unified response", () => {
  const vercel = JSON.parse(read("vercel.json"));
  assert.equal(vercel.crons[0].path, "/api/cron/dispatch");
  const cron = read("app/api/cron/dispatch/route.ts");
  assert.match(cron, /CRON_SECRET/);
  const dispatch = read("app/api/push/dispatch/route.ts");
  assert.match(dispatch, /rateLimited/);
  assert.ok(!dispatch.includes("rows: rows.length"));
  assert.ok(!dispatch.includes("configured:"));
});

test("H5: error/loading boundaries exist on main routes", () => {
  for (const f of ["app/error.tsx", "app/loading.tsx", "app/global-error.tsx",
    "app/owner/error.tsx", "app/owner/loading.tsx",
    "app/s/[slug]/error.tsx", "app/booking/[token]/error.tsx",
    "app/review/[token]/error.tsx"]) {
    assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), f);
  }
  assert.match(read("app/error-boundary.tsx"), /log_app_error/);
});

test("H6: reminder link is separate; primary link survives", () => {
  const mig = read("supabase/migrations/20270106090000_batch8_hardening.sql");
  assert.match(mig, /issue_reminder_manage_token/);
  assert.match(mig, /kind in \('primary', 'reminder'\)/);
  const reminders = read("app/owner/reminders.tsx");
  assert.match(reminders, /issueReminderLink\(r\.appointmentId\)/);
  assert.ok(!reminders.includes("يتوقف رابط العميل الحالي"));
});

test("hardening migration: flood, timezone, subscription gates, idempotency", () => {
  const mig = read("supabase/migrations/20270106090000_batch8_hardening.sql");
  assert.match(mig, /having count\(\*\) >= 20/);
  assert.match(mig, /pg_timezone_names/);
  assert.match(mig, /salon_booking_open\(v_salon_id\)/);
  assert.match(mig, /push_outbox_subscription_gate/);
  assert.match(mig, /appointments_public_pending_idempotency_idx/);
  assert.match(mig, /reject_pending_public_bookings/);
  assert.match(mig, /translate\(coalesce\(p_phone/);
});

test("batch8 UI: real RPCs, no mock, no packages, threshold 3 in copy", () => {
  const studio = read("app/owner/batch8/studio.tsx");
  for (const rpc of ["get_loyalty_settings", "redeem_loyalty_points",
    "issue_review_link", "list_salon_reviews", "get_salon_report",
    "export_appointments_rows", "export_salon_data",
    "get_commission_report", "mark_commissions_paid", "list_app_errors"]) {
    assert.ok(studio.includes(rpc), rpc);
  }
  assert.ok(!existsSync(new URL("../app/owner/batch8/mock.ts", import.meta.url)));
  assert.ok(!studio.toLowerCase().includes("mock"));
  const marketing = read("app/page.tsx");
  assert.ok(!marketing.includes("باقات جلسات"));
  assert.ok(!marketing.includes("session packs"));
  assert.ok(marketing.includes("3 تقييمات"));
  const ticket = read("app/review/[token]/review-ticket.tsx");
  assert.match(ticket, /submit_review/);
});
