import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MINIMAL_BOOKING_COLUMNS, NEW_BOOKING_COLUMNS, advancePollCursor,
  selectBookingAlert, stripOptionalAlertColumns,
} from "../lib/booking-alerts.mjs";
import {
  appointmentsCountAr, fmtSar,
} from "../app/owner/batch8/format.mjs";

// Simulates PostgREST after the batch-3 migration: SELECT on
// appointments.customer_phone is revoked from `authenticated`, so any
// column list containing it fails wholesale with 42501.
function fakeDb({ revoked = ["customer_phone"], missing = [] } = {}) {
  const attempts = [];
  const row = { id: "appt-1", customer_name: "عميل", status: "pending" };
  const build = async (columns) => {
    attempts.push(columns);
    const cols = columns.split(",");
    if (cols.some((c) => revoked.includes(c))) {
      return { data: null, error: { code: "42501", message: "permission denied for table appointments" } };
    }
    if (cols.some((c) => missing.includes(c))) {
      return { data: null, error: { code: "42703", message: "column does not exist" } };
    }
    return { data: row, error: null };
  };
  return { build, attempts, row };
}

test("new-booking alert columns never select the revoked customer_phone", async () => {
  assert.ok(!NEW_BOOKING_COLUMNS.split(",").includes("customer_phone"));
  assert.ok(!MINIMAL_BOOKING_COLUMNS.split(",").includes("customer_phone"));
  // Behavioural: against the post-batch-3 permission model the fetch
  // succeeds first try, so popup + tone live.
  const db = fakeDb();
  const res = await selectBookingAlert(db.build);
  assert.equal(res.error, null);
  assert.deepEqual(res.data, db.row);
  assert.equal(db.attempts.length, 1);
  // Source guard: the component must not reintroduce it in a select list.
  const src = readFileSync(
    new URL("../app/owner/new-booking-alerts.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /customer_name,customer_phone/);
  assert.match(src, /selectBookingAlert/);
});

test("42501 strips optional columns and retries instead of dying", async () => {
  // A future revocation of `source` (or booking_code) must not kill alerts.
  const db = fakeDb({ revoked: ["customer_phone", "source"] });
  const res = await selectBookingAlert(db.build);
  assert.equal(res.error, null);
  assert.deepEqual(res.data, db.row);
  assert.equal(db.attempts.length, 2);
  assert.equal(db.attempts[1], MINIMAL_BOOKING_COLUMNS);
  assert.ok(!db.attempts[1].split(",").includes("source"));
  assert.ok(!db.attempts[1].split(",").includes("booking_code"));
});

test("pre-migration booking_code falls back to the legacy column set", async () => {
  const db = fakeDb({ missing: ["booking_code"] });
  const res = await selectBookingAlert(db.build);
  assert.equal(res.error, null);
  assert.deepEqual(res.data, db.row);
  assert.equal(db.attempts.length, 2);
  assert.ok(!db.attempts[1].split(",").includes("booking_code"));
  assert.ok(db.attempts[1].split(",").includes("source"));
});

test("stripOptionalAlertColumns removes exactly the optional set", () => {
  assert.equal(
    stripOptionalAlertColumns("id,customer_phone,source,booking_code,status"),
    "id,status");
  assert.equal(stripOptionalAlertColumns(NEW_BOOKING_COLUMNS),
    MINIMAL_BOOKING_COLUMNS);
});

test("polling cursor advances past a full page (no starvation beyond 20)", () => {
  const rows = Array.from({ length: 45 }, (_, i) => ({
    id: `a${i}`,
    created_at: `2026-12-30T10:${String(i).padStart(2, "0")}:00.000Z`,
  }));
  let cursor = "2026-12-30T09:00:00.000Z";
  const seen = [];
  const announced = new Set();
  for (let tick = 0; tick < 5; tick++) {
    const page = rows.filter((r) => r.created_at > cursor).slice(0, 20);
    if (!page.length) break;
    for (const r of page) {
      if (!announced.has(r.id)) { announced.add(r.id); seen.push(r.id); }
    }
    cursor = advancePollCursor(cursor, page, 20);
  }
  assert.equal(seen.length, 45, "every booking eventually polled");
  assert.equal(new Set(seen).size, 45);
  // A short page must not advance (late same-window rows still arrive).
  assert.equal(advancePollCursor(cursor, rows.slice(0, 3), 20), cursor);
  assert.equal(advancePollCursor(cursor, [], 20), cursor);
  assert.equal(advancePollCursor(cursor, null, 20), cursor);
});

test("popup price has no trailing decimal zeros", () => {
  assert.ok(!fmtSar(90, "en").includes("90.00"), fmtSar(90, "en"));
  assert.ok(fmtSar(90, "en").includes("90"));
  assert.ok(!fmtSar(90, "ar").includes("٫٠٠"), fmtSar(90, "ar"));
  assert.ok(fmtSar(90.5, "en").includes("90.50"));
  const src = readFileSync(
    new URL("../app/owner/new-booking-alerts.tsx", import.meta.url), "utf8");
  assert.match(src, /fmtSar\(current\.price_sar_snapshot, lang\)/);
});

test("Arabic appointment count uses correct plural forms", () => {
  assert.equal(appointmentsCountAr(0), "لا مواعيد");
  assert.equal(appointmentsCountAr(1), "موعد واحد");
  assert.equal(appointmentsCountAr(2), "موعدان");
  assert.equal(appointmentsCountAr(4), "4 مواعيد");
  assert.equal(appointmentsCountAr(10), "10 مواعيد");
  assert.equal(appointmentsCountAr(11), "11 موعداً");
  assert.equal(appointmentsCountAr(25), "25 موعداً");
});
