// Batch-3 independent security review regressions. Static contract
// checks over the (not yet applied) migration + UI data paths: each
// assertion pins a bypass found in review so it cannot silently return.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const sql = read("supabase/migrations/20270101090000_batch3_appointments.sql");
const data = read("app/owner/appointments-data.tsx");
const sheet = read("app/owner/appointments-sheet.tsx");
const page = read("app/owner/page.tsx");
const clients = read("app/owner/client-record.tsx");

const fnBody = (name) => {
  const start = sql.indexOf(`create or replace function private.${name}(`);
  assert.ok(start >= 0, `private.${name} exists`);
  const end = sql.indexOf("$function$;", start);
  return sql.slice(start, end);
};

test("specialist phone masking cannot be bypassed", () => {
  // No direct column read of the phone for any API role.
  assert.ok(sql.includes(
    "revoke select (customer_phone) on public.appointments from authenticated;"));
  // Summary masks on request and flags it; specialist paths request it.
  assert.ok(sql.includes("p_mask_phone boolean default false"));
  assert.ok(sql.includes("'phone_masked', p_mask_phone"));
  for (const fn of ["set_appointment_status", "set_appointment_internal_note",
                    "get_appointment_detail", "get_client"]) {
    assert.ok(fnBody(fn).includes("v_role = 'specialist'"),
      `${fn} masks for specialist`);
  }
  // Detail client block masks too (was full phone_normalized).
  assert.ok(fnBody("get_appointment_detail").includes(
    "then private.mask_phone(c.phone_normalized)"));
  // Phone-digit search is not a substring oracle for specialists.
  for (const fn of ["list_appointments", "list_clients"]) {
    assert.ok(fnBody(fn).includes("v_role <> 'specialist'"),
      `${fn} phone search front-desk only`);
  }
  // UI never builds call/WhatsApp links from masked digits.
  assert.ok(sheet.includes("phoneMasked"));
  assert.ok(sheet.includes("!phoneMasked &&"));
});

test("unlinked specialist sees nobody, not everybody", () => {
  for (const fn of ["list_appointments", "get_barber_schedule"]) {
    assert.ok(fnBody(fn).includes(
      "'00000000-0000-0000-0000-000000000000'::uuid"),
      `${fn} null-barber sentinel`);
  }
});

test("direct table updates cannot bypass lifecycle/availability rules", () => {
  assert.ok(sql.includes(
    "revoke update (status, customer_note, starts_at, ends_at, barber_id,"));
  assert.ok(sql.includes("grant update (internal_note) on public.appointments"));
  const guard = fnBody("guard_appointment_update");
  assert.ok(guard.includes("APPOINTMENT_RPC_REQUIRED"));
  for (const col of ["status", "starts_at", "ends_at", "barber_id",
                     "customer_note", "cancellation_reason", "archived_at"]) {
    assert.ok(guard.includes(`new.${col} is distinct from old.${col}`),
      `guard blocks direct ${col}`);
  }
  // Overview status changes go through the RPC with a cancel reason.
  assert.ok(page.includes('db!.rpc("set_appointment_status"'));
  assert.ok(page.includes("cancelReason"));
  assert.ok(page.includes("disabled={busy || !cancelReason.trim()}"));
});

test("outside-hours override is owner/manager only", () => {
  for (const fn of ["reschedule_appointment", "create_manual_appointment"]) {
    assert.ok(fnBody(fn).includes("OUTSIDE_HOURS_OVERRIDE_REQUIRES_MANAGER"),
      fn);
  }
  // Reassignment checks weekly hours unless manager+.
  assert.ok(fnBody("assign_appointment_barber").includes(
    "p_appointment_id, v_role in ('owner', 'manager'))"));
  // UI adapter only asks for the override as owner/manager.
  assert.ok(data.includes('role === "owner" || role === "manager"'));
  assert.ok(!data.includes("p_allow_outside_hours: true"));
  // owner_manual source cannot be forged by reception.
  assert.ok(fnBody("create_manual_appointment").includes(
    "'owner_manual'\n     and v_role not in ('owner', 'manager')"));
});

test("anonymize scrubs identity everywhere it was copied", () => {
  const body = fnBody("anonymize_client");
  assert.ok(body.includes("v_appt_ids")); // linked + same-phone unlinked
  assert.ok(body.includes("private.normalize_phone(a.customer_phone) = v_phone"));
  assert.ok(body.includes("update public.appointment_events e"));
  assert.ok(body.includes("else 'anonymized' end"));
  assert.ok(body.includes("- 'customer_name' - 'customer_phone'"));
  assert.ok(body.includes("cancellation_reason = case"));
  assert.ok(body.includes("internal_note = null"));
});

test("public booking cannot rename a stored client; sets are capped", () => {
  assert.ok(sql.includes("case when new.source = 'public_web'"));
  for (const fn of ["request_salon_appointment_multi_internal",
                    "get_public_booking_slots_multi_internal"]) {
    assert.ok(fnBody(fn).includes("not between 1 and 10"), fn);
  }
});

test("schedule tables have no direct write door", () => {
  assert.ok(sql.includes("revoke insert, update, delete\n  on public.barber_weekly_hours, public.barber_time_off"));
  assert.ok(!sql.includes("grant select, insert, update, delete\n  on public.barber_weekly_hours"));
});

test("stale pending cannot block manual/reschedule/assign", () => {
  for (const fn of ["create_manual_appointment", "reschedule_appointment",
                    "assign_appointment_barber"]) {
    assert.ok(fnBody(fn).includes("private.expire_stale_pending(p_salon_id)"), fn);
  }
});

test("fallback reads survive phone becoming RPC-only", () => {
  assert.ok(data.includes("stripPhone(EXTENDED_COLUMNS)"));
  assert.ok(data.includes('columns.includes("customer_phone")'));
  assert.ok(page.includes("permission denied"));
  assert.ok(clients.includes("permission denied"));
});

test("no XSS sinks in batch-3 surfaces", () => {
  for (const [name, src] of [["sheet", sheet], ["data", data],
                             ["clients", clients]]) {
    assert.ok(!src.includes("dangerouslySetInnerHTML"), name);
    assert.ok(!src.includes("innerHTML"), name);
  }
  // tel:/wa.me hrefs are built from digits only.
  assert.ok(sheet.includes('replace(/[^\\d+]/g, "")'));
  assert.ok(sheet.includes('"https://wa.me/" + normalized'));
});
