// New-booking popup data contract (pure, testable).
//
// customer_phone is deliberately ABSENT: the batch-3 migration revoked
// SELECT on appointments.customer_phone from `authenticated` (phone is
// RPC-only so specialist masking cannot be bypassed). Selecting it made
// PostgREST fail the whole query with 42501, which silently killed the
// popup AND its tone on every path (Realtime detail fetch, legacy retry
// and the polling fallback all shared the same column list). The popup
// never displayed the phone anyway.
//
// Defence in depth: if a future column is revoked the same way, a 42501
// retries once with the minimal column set (optional columns stripped)
// instead of giving up on the alert.

export const NEW_BOOKING_COLUMNS =
  "id,salon_id,barber_id,customer_name,starts_at,ends_at,status," +
  "service_name_ar_snapshot,service_name_en_snapshot,price_sar_snapshot," +
  "duration_minutes_snapshot,source,created_at,booking_code";

// Optional columns that may be missing (pre-migration) or revoked
// (permission hardening). Stripping them must never lose the alert.
const OPTIONAL_COLUMNS = ["customer_phone", "booking_code", "source"];

export function stripOptionalAlertColumns(columns) {
  return columns
    .split(",")
    .filter((c) => !OPTIONAL_COLUMNS.includes(c.trim()))
    .join(",");
}

export const MINIMAL_BOOKING_COLUMNS =
  stripOptionalAlertColumns(NEW_BOOKING_COLUMNS);

export function isAlertPermissionError(error) {
  return !!error &&
    (error.code === "42501" || /permission denied/i.test(error.message || ""));
}

/**
 * Run a select builder with alert-preserving fallbacks.
 * build(columns) -> Promise<{ data, error }>.
 * Order: full columns -> (42501: minimal stripped set) |
 * (other error, e.g. booking_code pre-migration: legacy set without
 * booking_code -> 42501 there: minimal set).
 */
export async function selectBookingAlert(build) {
  const first = await build(NEW_BOOKING_COLUMNS);
  if (!first.error) return first;
  if (isAlertPermissionError(first.error)) {
    return build(MINIMAL_BOOKING_COLUMNS);
  }
  const legacy = await build(NEW_BOOKING_COLUMNS.replace(",booking_code", ""));
  if (!legacy.error) return legacy;
  if (isAlertPermissionError(legacy.error)) {
    return build(MINIMAL_BOOKING_COLUMNS);
  }
  return legacy;
}

/**
 * Polling cursor advance. The poll fetches the oldest `limit` pending
 * bookings created after the cursor; without advancing, more than
 * `limit` bookings would starve every later one forever (the same first
 * page returned each tick, all already seen). A full page advances the
 * cursor to its last row's created_at; dedupe by id in the caller covers
 * any same-timestamp re-read.
 */
export function advancePollCursor(cursor, rows, limit) {
  if (!Array.isArray(rows) || rows.length < limit) return cursor;
  const last = rows[rows.length - 1];
  if (last && typeof last.created_at === "string" && last.created_at > cursor) {
    return last.created_at;
  }
  return cursor;
}
