import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const sql = readFileSync(
  join(root, "supabase/migrations/20270101090000_batch3_appointments.sql"),
  "utf8",
);
const lib = await import("../lib/appointments.mjs");

const has = (needle) => assert.ok(sql.includes(needle), `missing: ${needle}`);
const lacks = (needle) =>
  assert.ok(!sql.includes(needle), `must not contain: ${needle}`);

// ---------------------------------------------------------------------------
// Migration contract
// ---------------------------------------------------------------------------

test("batch3 migration: header pins salons ref, code-first deploy, txn", () => {
  has("kphypflbkbcvgcaupxxm");
  has("ublxptcqefujkbeepylc"); // named only as the never-apply warning
  has("DEPLOY ORDER");
  has("deploy the batch-3 code first");
  has("apply this migration immediately afterwards");
  assert.ok(sql.trimStart().startsWith("-- Menuun Sites / Batch 3"));
  assert.match(sql, /\nbegin;\n/);
  assert.ok(sql.trimEnd().endsWith("commit;"));
});

test("batch3 migration: lifecycle columns + buffer exclusion", () => {
  for (const col of [
    "booking_code",
    "client_id",
    "internal_note",
    "cancellation_reason",
    "cancelled_at",
    "archived_at",
    "buffer_minutes_snapshot",
    "blocked_until",
  ]) {
    has(`add column if not exists ${col}`);
  }
  has("services_buffer_minutes_check");
  has("check (buffer_minutes between 0 and 120)");
  // Buffer really blocks: exclusion spans [starts_at, blocked_until).
  has("tstzrange(starts_at, blocked_until, '[)') with &&");
  has("appointments_maintain_blocked_until");
  // Existing rows backfilled + per-salon unique booking code.
  has("appointments_salon_booking_code_unique_idx");
  has("where booking_code is null");
});

test("batch3 migration: transitions + cancellation reason enforced", () => {
  has("INVALID_APPOINTMENT_STATUS_TRANSITION");
  has("CANCELLATION_REASON_REQUIRED");
  has("'expired_unconfirmed'"); // lazy expiry records its reason
  has("ARCHIVE_REQUIRES_TERMINAL_STATUS");
  has("SPECIALIST_CANNOT_RESCHEDULE");
  has("PAYMENT_RPC_REQUIRED"); // batch-2 payment rule preserved
  // Terminal states have no outgoing transition in the guard.
  assert.ok(
    !/old\.status = '(completed|cancelled|no_show)'\s*\n?\s*and new\.status/.test(
      sql,
    ),
  );
});

test("batch3 migration: audit events with kind/metadata/actor label", () => {
  has("add column if not exists event_kind");
  has("add column if not exists metadata jsonb");
  for (const kind of [
    "created",
    "status_changed",
    "rescheduled",
    "reassigned",
    "note_updated",
    "archived",
    "unarchived",
  ]) {
    has(`'${kind}'`);
  }
  has("private.list_appointment_events");
  has("actor_label");
  // Emails never leave through the events RPC (varchar lesson: casts).
  lacks("u.email");
  has("b.display_name::text");
});

test("batch3 migration: specialist scheduling tables + shared availability", () => {
  has("create table if not exists public.barber_weekly_hours");
  has("create table if not exists public.barber_time_off");
  has("unique (salon_id, barber_id, weekday)");
  has("private.barber_available");
  has("private.barber_offers_services");
  // Weekly fallback semantics documented + implemented.
  has("no rows at all => business-hours fallback");
  // Every booking path checks the same function.
  const availabilityCalls =
    sql.split("private.barber_available(").length - 1;
  assert.ok(availabilityCalls >= 6, `barber_available calls: ${availabilityCalls}`);
  has("private.set_barber_weekly_hours");
  has("private.add_barber_time_off");
  has("conflicting_appointments");
});

test("batch3 migration: protected clients, RPC-only, consent, export/delete", () => {
  has("create table if not exists public.salon_clients");
  has("salon_clients_salon_phone_unique_idx");
  has("revoke all on table public.salon_clients from public, anon, authenticated");
  // No policy = no direct API door; masking cannot be bypassed.
  lacks("create policy salon_clients");
  has("notes_consent_at");
  has("CLIENT_NOTES_CONSENT_REQUIRED");
  has("private.mask_phone");
  has("private.list_clients");
  has("private.export_client_data");
  has("private.anonymize_client");
  has("ANONYMIZE_CONFIRM_REQUIRED");
  has("'client_deletion_request'");
  // Specialist scoping: own-appointment clients only.
  has("a.barber_id = v_barber_id");
  // Auto-link on every booking path + backfill.
  has("appointments_prepare_insert");
  has("on conflict (salon_id, phone_normalized)");
});

test("batch3 migration: multi-service items, one specialist sequential", () => {
  has("create table if not exists public.appointment_items");
  has("unique (appointment_id, sort_order)");
  has("private.insert_appointment_with_items");
  has("DUPLICATE_SERVICE");
  has("APPOINTMENT_TOO_LONG");
  has("appointments_sync_items"); // reschedule shifts items
  has("request_salon_appointment_multi");
  has("get_public_booking_slots_multi");
  // Honest limit: multi-barber sequences are documented, not faked.
  has("Multi-barber sequences are NOT supported yet");
});

test("batch3 migration: manual booking + atomic reschedule conflicts", () => {
  has("private.create_manual_appointment");
  has("private.reschedule_appointment");
  has("private.assign_appointment_barber");
  has("private.set_appointment_status");
  has("private.set_appointment_internal_note");
  // Exclusion violation translated to one understandable code.
  const conflicts = sql.split("'APPOINTMENT_CONFLICT'").length - 1;
  assert.ok(conflicts >= 6, `conflict raises: ${conflicts}`);
  has("when exclusion_violation then");
  has("overlap and dated");
  has("NO_SHOW_TOO_EARLY");
});

test("batch3 migration: server-side list contract, no silent cap", () => {
  has("private.list_appointments");
  has("total_count bigint");
  has("count(*) over ()");
  has("p_cursor_starts_at");
  has("p_include_archived");
  has("least(greatest(coalesce(p_limit, 50), 1), 100)");
  // Search covers name, phone digits (05… matches stored 966…), code.
  has("a.booking_code ilike");
  has("regexp_replace(v_search_digits, '^0+', '')");
  has("private.get_appointment_detail");
});

test("batch3 migration: public booking keeps flood limits + signatures", () => {
  has("private.check_booking_flood");
  has("BOOKING_RATE_LIMITED");
  has("private.request_salon_appointment_internal(");
  has("private.get_public_booking_slots_internal(");
  has("perform private.expire_stale_pending(v_salon.id)");
});

test("batch3 migration: narrow grants, every RPC revoked from anon", () => {
  const publicFns = [
    "set_appointment_status",
    "reschedule_appointment",
    "assign_appointment_barber",
    "set_appointment_internal_note",
    "create_manual_appointment",
    "archive_appointment",
    "archive_finished_appointments",
    "set_barber_weekly_hours",
    "get_barber_schedule",
    "add_barber_time_off",
    "remove_barber_time_off",
    "list_appointments",
    "list_appointment_events",
    "get_appointment_detail",
    "list_clients",
    "get_client",
    "update_client_notes",
    "archive_client",
    "export_client_data",
    "anonymize_client",
  ];
  for (const fn of publicFns) {
    has(`create or replace function public.${fn}(`);
    has(`grant execute on function public.${fn}(`);
  }
  // No blanket grants, no direct appointment insert/delete.
  lacks("grant all");
  has("revoke insert, delete on public.appointments from anon, authenticated");
  // Payment RPCs untouched (manual collection kept as batch 2 left it).
  lacks("record_appointment_payment");
});

// ---------------------------------------------------------------------------
// Library logic (mirrors the DB rules)
// ---------------------------------------------------------------------------

test("lib: transition table matches the guard", () => {
  assert.equal(lib.canTransition("pending", "confirmed"), true);
  assert.equal(lib.canTransition("pending", "completed"), false);
  assert.equal(lib.canTransition("confirmed", "no_show"), true);
  assert.equal(lib.canTransition("reschedule_requested", "confirmed"), true);
  for (const terminal of lib.TERMINAL_STATUSES) {
    assert.deepEqual(lib.nextStatuses(terminal), []);
    assert.equal(lib.isTerminalStatus(terminal), true);
  }
  assert.equal(lib.statusLabel("no_show", "ar"), "لم تحضر");
  assert.equal(lib.statusLabel("confirmed", "en"), "Confirmed");
});

test("lib: error codes become understandable messages", () => {
  assert.match(
    lib.appointmentErrorMessage(new Error("APPOINTMENT_CONFLICT"), "ar"),
    /محجوز/,
  );
  assert.match(
    lib.appointmentErrorMessage({ message: "x CANCELLATION_REASON_REQUIRED" }, "en"),
    /cancellation reason/i,
  );
  assert.match(lib.appointmentErrorMessage(new Error("???"), "ar"), /حدث خطأ/);
});

test("lib: phone normalization + masking mirror SQL", () => {
  for (const form of ["+966551234567", "966551234567", "0551234567", "551234567", "00966551234567"]) {
    assert.equal(lib.normalizePhone(form), "966551234567", form);
  }
  assert.equal(lib.maskPhone("966551234567"), "966•••••67");
  assert.equal(lib.maskPhone("123"), "•••");
});

test("lib: multi-service sequence layout with buffers", () => {
  const plan = lib.planServiceSequence(
    [
      { id: "cut", durationMinutes: 30, bufferMinutes: 10, priceSar: 50 },
      { id: "beard", durationMinutes: 20, bufferMinutes: 0, priceSar: 30 },
    ],
    "2027-01-02T07:00:00.000Z",
  );
  assert.equal(plan.totalPriceSar, 80);
  assert.equal(plan.spanMinutes, 60);
  assert.equal(plan.blockedMinutes, 60);
  assert.equal(plan.items[1].offsetMinutes, 40);
  assert.equal(plan.items[1].startsAt, "2027-01-02T07:40:00.000Z");
  assert.equal(plan.endsAt, "2027-01-02T08:00:00.000Z");

  const withLastBuffer = lib.planServiceSequence(
    [{ id: "cut", duration_minutes: 30, buffer_minutes: 10, price_sar: 50 }],
    "2027-01-02T07:00:00.000Z",
  );
  assert.equal(withLastBuffer.spanMinutes, 30);
  assert.equal(withLastBuffer.blockedMinutes, 40);
  assert.equal(withLastBuffer.blockedUntil, "2027-01-02T07:40:00.000Z");
});

test("lib: slot preview respects weekly hours, time off, buffer", () => {
  const business = { opens: 9 * 60, closes: 21 * 60 };
  // No weekly rows -> business fallback; 40 blocked minutes.
  const fallback = lib.computeSlotStarts({ business, blockedMinutes: 40 });
  assert.equal(fallback[0], 9 * 60);
  assert.ok(fallback.includes(20 * 60));
  assert.ok(!fallback.includes(20 * 60 + 30)); // 20:30+40 > 21:00
  // Specialist mornings only.
  const mornings = lib.computeSlotStarts({
    business,
    weekly: { opens: 9 * 60, closes: 12 * 60 },
    blockedMinutes: 40,
  });
  assert.ok(mornings.every((s) => s + 40 <= 12 * 60));
  // Day off.
  assert.deepEqual(
    lib.computeSlotStarts({ business, weekly: "off", blockedMinutes: 40 }),
    [],
  );
  // Busy span incl. buffer blocks overlapping starts only.
  const busy = lib.computeSlotStarts({
    business,
    busy: [{ start: 10 * 60, end: 11 * 60 }],
    blockedMinutes: 40,
  });
  assert.ok(!busy.includes(9 * 60 + 30)); // 09:30+40 overlaps 10:00
  assert.ok(busy.includes(11 * 60));
  // Closed salon day.
  assert.deepEqual(
    lib.computeSlotStarts({ business: null, blockedMinutes: 40 }),
    [],
  );
});

test("lib: manual booking validation", () => {
  assert.deepEqual(
    lib.validateManualBooking({
      customerName: "سارة",
      customerPhone: "0551234567",
      serviceIds: ["a", "b"],
      startsAt: "2027-01-02T07:00:00.000Z",
      status: "confirmed",
    }),
    [],
  );
  const errors = lib.validateManualBooking({
    customerName: "س",
    customerPhone: "123",
    serviceIds: ["a", "a"],
    startsAt: "nope",
    status: "completed",
  });
  assert.ok(errors.includes("INVALID_CUSTOMER_NAME"));
  assert.ok(errors.includes("INVALID_CUSTOMER_PHONE"));
  assert.ok(errors.includes("DUPLICATE_SERVICE"));
  assert.ok(errors.includes("INVALID_APPOINTMENT_TIME"));
  assert.ok(errors.includes("INVALID_APPOINTMENT_STATUS"));
});

test("lib: keyset cursor round-trip", () => {
  const cursor = lib.encodeCursor({
    startsAt: "2027-01-02T07:00:00.000Z",
    id: "abc-123",
  });
  assert.deepEqual(lib.decodeCursor(cursor), {
    startsAt: "2027-01-02T07:00:00.000Z",
    id: "abc-123",
  });
  assert.equal(lib.decodeCursor("not-a-cursor!!"), null);
  assert.equal(lib.cursorFromRows([]), null);
  assert.equal(
    lib.decodeCursor(
      lib.cursorFromRows([
        { starts_at: "2027-01-02T07:00:00Z", id: "x" },
        { starts_at: "2027-01-02T08:00:00Z", id: "y" },
      ]),
    ).id,
    "y",
  );
});
