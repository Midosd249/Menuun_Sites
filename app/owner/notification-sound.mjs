export function appointmentInsertIsNewPending(payload, salonId) {
  const row = payload?.new;
  return Boolean(row && typeof row.id === "string" && row.id.length > 0 &&
    row.salon_id === salonId && row.status === "pending");
}

export function notificationInsertIsNewBooking(payload, salonId) {
  const row = payload?.new;
  return Boolean(row && typeof row.id === "string" && row.id.length > 0 &&
    row.salon_id === salonId && row.kind === "appointment_created" &&
    typeof row.appointment_id === "string" && row.appointment_id.length > 0);
}

export const STUDIO_ALERT_KINDS = {
  appointment_created: "booking",
  appointment_client_cancelled: "cancelled",
  appointment_client_rescheduled: "rescheduled",
};

/** Classify a notifications INSERT for the studio alert window.
 *  Returns { variant, notificationId, appointmentId, payload } or null.
 *  Dedupe is by notification id (one row per recipient/event), so a
 *  reschedule after a booking for the same appointment still alerts. */
export function notificationInsertAlert(payload, salonId) {
  const row = payload?.new;
  if (!row || typeof row.id !== "string" || !row.id) return null;
  if (row.salon_id !== salonId) return null;
  const variant = STUDIO_ALERT_KINDS[row.kind];
  if (!variant) return null;
  if (typeof row.appointment_id !== "string" || !row.appointment_id) return null;
  return {
    variant,
    notificationId: row.id,
    appointmentId: row.appointment_id,
    payload: row.payload && typeof row.payload === "object" ? row.payload : {},
  };
}
