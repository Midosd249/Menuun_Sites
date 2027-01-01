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
