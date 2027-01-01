import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  customerStage, whatsappOutreach, salonHealth, maskPhone, supportGrantState,
} from "../lib/owner-admin.mjs";

const NOW = Date.parse("2027-01-02T12:00:00Z");
const daysAgo = (d) => new Date(NOW - d * 86400000).toISOString();

test("stage ladder: registered -> confirmed -> salon -> setup -> published -> booking -> paid", () => {
  assert.equal(customerStage({}, NOW), "registered");
  assert.equal(customerStage({ email_confirmed_at: daysAgo(1) }, NOW), "confirmed");
  assert.equal(customerStage({ salon_id: "s", services_count: 0, specialists_count: 0, last_activity_at: daysAgo(1) }, NOW), "salon_created");
  assert.equal(customerStage({ salon_id: "s", services_count: 3, specialists_count: 1, last_activity_at: daysAgo(1) }, NOW), "setup_done");
  assert.equal(customerStage({ salon_id: "s", services_count: 3, specialists_count: 1, is_published: true, last_activity_at: daysAgo(1) }, NOW), "published");
  assert.equal(customerStage({ salon_id: "s", is_published: true, bookings_count: 2, last_activity_at: daysAgo(1) }, NOW), "first_booking");
  assert.equal(customerStage({ salon_id: "s", subscription_status: "active" }, NOW), "paid");
  assert.equal(customerStage({ salon_id: "s", subscription_status: "expired" }, NOW), "expired");
  assert.equal(customerStage({ salon_id: "s", frozen: true, subscription_status: "active" }, NOW), "frozen");
  assert.equal(customerStage({ salon_id: "s", services_count: 0, specialists_count: 0, last_activity_at: daysAgo(9) }, NOW), "stale");
});

test("whatsapp outreach: Saudi number normalized, stage copy, no auto-send", () => {
  const url = whatsappOutreach({ phone: "0501234567", name: "سارة العتيبي", salonName: "لؤلؤة", stage: "salon_created" });
  assert.ok(url.startsWith("https://wa.me/966501234567?text="));
  assert.ok(decodeURIComponent(url).includes("سارة"));
  assert.ok(decodeURIComponent(url).includes("لؤلؤة"));
  assert.equal(whatsappOutreach({ phone: "123", stage: "confirmed" }), null);
  assert.equal(whatsappOutreach({ phone: null, stage: "confirmed" }), null);
});

test("health + masking + grant state", () => {
  assert.equal(salonHealth({ is_published: true, services_count: 2, specialists_count: 1, bookings_7d: 3, last_activity_at: daysAgo(0) }, NOW).level, "alive");
  assert.equal(salonHealth({ is_published: false, services_count: 0, specialists_count: 0, last_activity_at: daysAgo(10) }, NOW).level, "stale");
  assert.equal(maskPhone("966501234567"), "966•••••67");
  assert.equal(supportGrantState({ expires_at: daysAgo(-1) }, NOW), "active");
  assert.equal(supportGrantState({ expires_at: daysAgo(1) }, NOW), "expired");
  assert.equal(supportGrantState({ revoked_at: daysAgo(0), expires_at: daysAgo(-1) }, NOW), "revoked");
});

test("migration: admin-only RPCs, support limits, no client password path", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20270113090000_owner_admin.sql", import.meta.url), "utf8");
  for (const fn of ["admin_overview", "admin_customers", "admin_extend_trial",
    "admin_freeze_salon", "admin_delete_salon", "admin_mark_contacted",
    "request_support", "revoke_support", "admin_support_inbox",
    "my_support_salons", "support_enter"]) {
    assert.ok(sql.includes(fn), fn);
  }
  assert.ok(sql.includes("require_platform_admin"));
  assert.ok(sql.includes("DELETE_CONFIRM_MISMATCH"));
  assert.ok(sql.includes("SUPPORT_VIEW_ONLY"));
  assert.ok(!/password/i.test(sql.replace(/--.*$/gm, "")));
  assert.ok(sql.includes("kphypflbkbcvgcaupxxm"));
});

import { customersCsv, paymentsCsv, attentionReason } from "../lib/owner-admin.mjs";

test("completion: CSV export + attention reasons", () => {
  const csv = customersCsv([{ name: "سارة", email: "s@x.sa", stage: "confirmed", note: 'قال "نعم", شكراً' }]);
  assert.ok(csv.includes("المرحلة"));
  assert.ok(csv.includes('"قال ""نعم"", شكراً"'));
  assert.ok(paymentsCsv([{ invoice_number: "INV-1", amount_sar: 119 }]).includes("INV-1"));
  assert.equal(attentionReason({ stage: "confirmed" }, NOW), "incomplete");
  assert.equal(attentionReason({ stage: "stale" }, NOW), "stale");
  assert.equal(attentionReason({ stage: "published", trial_ends_at: daysAgo(-2) }, NOW), "trial_ending");
  assert.equal(attentionReason({ stage: "paid" }, NOW), null);
  const sql = readFileSync(new URL("../supabase/migrations/20270114090000_owner_admin_complete.sql", import.meta.url), "utf8");
  for (const k of ["trial_ending", "trial_expired", "bookings_30d", "reviews_count", "admin_push_devices"]) {
    assert.ok(sql.includes(k), k);
  }
  assert.ok(sql.includes("kphypflbkbcvgcaupxxm"));
});

import { isValidRequiredPhone } from "../lib/auth/email-confirm.mjs";

test("fix: named-arg wrappers, 48h support, published pages, required phone", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20270115090000_owner_admin_fix.sql", import.meta.url), "utf8");
  // The bug: unnamed wrapper args + named client calls = PostgREST 404.
  assert.ok(sql.includes("public.request_support(\n  p_salon_id uuid, p_level text"));
  assert.ok(sql.includes("p_hours integer"));
  assert.ok(sql.includes("p_hours not in (24, 48, 168)"));
  assert.ok(sql.includes("admin_published_pages"));
  assert.ok(sql.includes("template_key"));
  assert.ok(sql.includes("notify pgrst, 'reload schema'"));
  assert.ok(sql.includes("kphypflbkbcvgcaupxxm"));
  const btn = readFileSync(new URL("../app/owner/support-button.tsx", import.meta.url), "utf8");
  assert.ok(btn.includes('value={48}'));
  const cc = readFileSync(new URL("../app/admin/command-center.tsx", import.meta.url), "utf8");
  assert.ok(cc.includes("admin_published_pages"));
  assert.ok(cc.includes("صفحات العملاء"));
  const signup = readFileSync(new URL("../app/signup/signup-form.tsx", import.meta.url), "utf8");
  assert.ok(signup.includes("isValidRequiredPhone"));
  assert.ok(!signup.includes("اختياري الآن"));
  assert.equal(isValidRequiredPhone(""), false);
  assert.equal(isValidRequiredPhone("0501234567"), true);
  assert.equal(isValidRequiredPhone("+966501234567"), true);
  assert.equal(isValidRequiredPhone("966501234567"), true);
  assert.equal(isValidRequiredPhone("+201012345678"), true);
  assert.equal(isValidRequiredPhone("12345"), false);
  assert.equal(isValidRequiredPhone("050123"), false);
});

import { isPlatformOwnerEmail } from "../lib/owner-admin.mjs";

test("mobile overflow fix + platform-admin shortcut only for Ahmed", () => {
  assert.equal(isPlatformOwnerEmail("ahmed16060080@gmail.com"), true);
  assert.equal(isPlatformOwnerEmail(" Ahmed16060080@Gmail.com "), true);
  assert.equal(isPlatformOwnerEmail("midosd2.mm@gmail.com"), false);
  assert.equal(isPlatformOwnerEmail(""), false);
  assert.equal(isPlatformOwnerEmail(null), false);
  const page = readFileSync(new URL("../app/owner/page.tsx", import.meta.url), "utf8");
  assert.ok(page.includes("isPlatformOwnerEmail(email)"));
  assert.ok(page.includes('href="/admin"'));
  assert.ok(page.includes("إدارة المنصة"));
  const adminCss = readFileSync(new URL("../app/admin/admin.module.css", import.meta.url), "utf8");
  // Stacked label-over-value cells, no squeezed flex columns on mobile.
  assert.ok(adminCss.includes(".grid td[data-label]{display:block"));
  assert.ok(!adminCss.includes(".grid td[data-label]{display:flex"));
  assert.ok(adminCss.includes("overflow-x:clip"));
  const batch5 = readFileSync(new URL("../app/owner/batch5.module.css", import.meta.url), "utf8");
  assert.ok(batch5.includes(".btn,.ghost{white-space:normal"));
  const globals = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.ok(globals.includes(".owner-app{overflow-x:clip"));
  assert.ok(globals.includes(".owner-admin-link span{display:inline!important"));
});
