import { phoneDigits } from "./phone-digits.mjs";
// Batch-3 appointment contracts shared by the studio UI.
//
// This module is a mirror, never the boundary: the batch-3 migration
// (supabase/migrations/20270101090000_batch3_appointments.sql) enforces
// transitions, conflicts, scheduling and client privacy in the database.
// Everything here exists so the UI can offer only valid actions, show
// understandable errors, and preview availability identically.
//
// RPC contract (public schema, all role-checked server-side):
//   list_appointments(salon, from, to, statuses[], barber, search,
//     includeArchived, sort, limit<=100, cursorStartsAt, cursorId)
//     -> rows + total_count; keyset cursor = last row (starts_at, id).
//        Specialist rows are own-only with masked phone.
//   get_appointment_detail(salon, id) -> summary + items + client
//     (+ payment only for owner/manager/receptionist).
//   list_appointment_events(salon, id) -> audit log, actor_label set.
//   set_appointment_status(salon, id, status, reason)  // reason
//     required for cancelled; returns summary.
//   reschedule_appointment(salon, id, newStartsAt, newBarberId?,
//     allowOutsideHours?) -> summary; APPOINTMENT_CONFLICT on clash.
//   assign_appointment_barber(salon, id, barberId?, clear?)
//   set_appointment_internal_note(salon, id, note)
//   create_manual_appointment(salon, serviceIds[], barberId, name,
//     phone, startsAt, customerNote?, internalNote?, source?,
//     status?, allowOutsideHours?) -> summary with booking_code.
//   archive_appointment / archive_finished_appointments(salon, days)
//   set_barber_weekly_hours(salon, barber, rows jsonb) /
//   get_barber_schedule(salon, barber?) /
//   add_barber_time_off / remove_barber_time_off
//   list_clients / get_client / update_client_notes(..., consent,
//     consentSource) / archive_client / export_client_data /
//   anonymize_client(salon, id, confirm=true)
//   Public: get_public_booking_slots_multi(slug, serviceIds[], date,
//     barber?) and request_salon_appointment_multi(...) — the existing
//     single-service RPCs keep working and are schedule-aware too.

export const APPOINTMENT_STATUSES = [
  "pending",
  "confirmed",
  "reschedule_requested",
  "completed",
  "cancelled",
  "no_show",
];

export const TERMINAL_STATUSES = ["completed", "cancelled", "no_show"];

// Mirror of the guard trigger's transition table.
export const TRANSITIONS = {
  pending: ["confirmed", "cancelled", "reschedule_requested"],
  confirmed: ["completed", "cancelled", "no_show", "reschedule_requested"],
  reschedule_requested: ["confirmed", "cancelled"],
  completed: [],
  cancelled: [],
  no_show: [],
};

export const STATUS_LABELS = {
  pending: { ar: "بانتظار التأكيد", en: "Pending" },
  confirmed: { ar: "مؤكد", en: "Confirmed" },
  reschedule_requested: { ar: "طلب إعادة جدولة", en: "Reschedule requested" },
  completed: { ar: "مكتمل", en: "Completed" },
  cancelled: { ar: "ملغي", en: "Cancelled" },
  no_show: { ar: "لم تحضر", en: "No-show" },
};

// Preset cancellation reasons; the chosen label text is what gets
// stored (free text in the DB, max 500 chars), so history stays
// readable even if presets change later.
export const CANCELLATION_REASONS = [
  { ar: "طلب العميلة", en: "Client request" },
  { ar: "تعارض في الجدول", en: "Schedule conflict" },
  { ar: "المختص غير متاح", en: "Specialist unavailable" },
  { ar: "حجز مكرر", en: "Duplicate booking" },
  { ar: "لم يتم التأكيد", en: "Never confirmed" },
  { ar: "سبب آخر", en: "Other" },
];

export function isTerminalStatus(status) {
  return TERMINAL_STATUSES.includes(status);
}

export function canTransition(from, to) {
  return (TRANSITIONS[from] || []).includes(to);
}

// Statuses the UI may offer next. Specialists act only on their own
// appointments (enforced server-side); the offered set is the same.
export function nextStatuses(status) {
  return [...(TRANSITIONS[status] || [])];
}

export function statusLabel(status, locale = "ar") {
  const label = STATUS_LABELS[status];
  return label ? label[locale] || label.ar : String(status || "");
}

// Server error codes -> understandable messages. Codes are raised as
// the exception message by the RPCs/guard, so they survive PostgREST.
export const ERROR_MESSAGES = {
  APPOINTMENT_CONFLICT: {
    ar: "هذا الوقت محجوز أو خارج توفر المختص. اختر وقتاً آخر.",
    en: "That time is taken or outside the specialist's availability. Pick another time.",
  },
  CANCELLATION_REASON_REQUIRED: {
    ar: "سبب الإلغاء مطلوب.",
    en: "A cancellation reason is required.",
  },
  INVALID_APPOINTMENT_STATUS_TRANSITION: {
    ar: "لا يمكن الانتقال من الحالة الحالية إلى هذه الحالة.",
    en: "That status change is not allowed from the current status.",
  },
  APPOINTMENT_TERMINAL: {
    ar: "الموعد منتهٍ ولا يمكن تعديل وقته أو مختصه.",
    en: "This appointment is finished and cannot be moved or reassigned.",
  },
  NO_SHOW_TOO_EARLY: {
    ar: "لا يمكن تسجيل عدم الحضور قبل موعد البدء.",
    en: "No-show cannot be marked before the appointment starts.",
  },
  BARBER_DOES_NOT_OFFER_SERVICE: {
    ar: "هذا المختص لا يقدم إحدى الخدمات المختارة.",
    en: "This specialist does not offer one of the selected services.",
  },
  BARBER_NOT_AVAILABLE: {
    ar: "المختص غير متاح.",
    en: "Specialist is not available.",
  },
  SERVICE_NOT_AVAILABLE: {
    ar: "إحدى الخدمات غير متاحة.",
    en: "One of the services is not available.",
  },
  ARCHIVE_REQUIRES_TERMINAL_STATUS: {
    ar: "لا تُؤرشف إلا المواعيد المنتهية (مكتمل/ملغي/لم تحضر).",
    en: "Only finished appointments can be archived.",
  },
  CLIENT_NOTES_CONSENT_REQUIRED: {
    ar: "حفظ ملاحظات التفضيل/الحساسية يتطلب موافقة العميلة المسجلة.",
    en: "Saving preference/sensitivity notes requires the client's recorded consent.",
  },
  BOOKING_RATE_LIMITED: {
    ar: "طلبات كثيرة الآن. حاول بعد قليل.",
    en: "Too many requests right now. Try again shortly.",
  },
  OUTSIDE_HOURS_OVERRIDE_REQUIRES_MANAGER: {
    ar: "الحجز خارج ساعات العمل يتطلب صلاحية مدير.",
    en: "Booking outside working hours requires a manager.",
  },
  SPECIALIST_CANNOT_RESCHEDULE: {
    ar: "المختص لا يعيد جدولة المواعيد؛ الاستقبال يتولى ذلك.",
    en: "Specialists cannot reschedule; reception handles that.",
  },
};

export function appointmentErrorMessage(error, locale = "ar") {
  const text = String(
    (error && (error.message || error.code)) || error || "",
  );
  for (const [code, messages] of Object.entries(ERROR_MESSAGES)) {
    if (text.includes(code)) return messages[locale] || messages.ar;
  }
  return locale === "en"
    ? "Something went wrong. Please try again."
    : "حدث خطأ. حاول مرة أخرى.";
}

// Mirror of private.normalize_phone: one canonical form for Saudi
// numbers (+9665…, 9665…, 05…, 5… all become 9665…).
export function normalizePhone(phone) {
  const digits = phoneDigits(phone);
  if (/^00966[0-9]{9}$/.test(digits)) return digits.slice(2);
  if (/^966[0-9]{9}$/.test(digits)) return digits;
  if (/^0[0-9]{9}$/.test(digits)) return "966" + digits.slice(1);
  if (/^5[0-9]{8}$/.test(digits)) return "966" + digits;
  return digits;
}

// Mirror of private.mask_phone (lists for specialists).
export function maskPhone(phone) {
  const value = String(phone || "");
  if (value.length < 5) return "•••";
  return value.slice(0, 3) + "•••••" + value.slice(-2);
}

// Sequential multi-service layout, mirroring
// private.insert_appointment_with_items: item i starts after item i-1
// ends + its buffer; the appointment ends at the last item's end and
// stays blocked until last end + last buffer.
export function planServiceSequence(services, startsAtISO) {
  const list = Array.isArray(services) ? services : [];
  const startMs = startsAtISO ? Date.parse(startsAtISO) : NaN;
  let offset = 0;
  let totalPrice = 0;
  const items = list.map((service, index) => {
    const duration = Number(service.durationMinutes ?? service.duration_minutes) || 0;
    const buffer = Number(service.bufferMinutes ?? service.buffer_minutes) || 0;
    const price = Number(service.priceSar ?? service.price_sar) || 0;
    const item = {
      serviceId: service.id,
      sortOrder: index,
      offsetMinutes: offset,
      durationMinutes: duration,
      bufferMinutes: buffer,
      priceSar: price,
      startsAt: Number.isNaN(startMs)
        ? null
        : new Date(startMs + offset * 60000).toISOString(),
      endsAt: Number.isNaN(startMs)
        ? null
        : new Date(startMs + (offset + duration) * 60000).toISOString(),
    };
    offset += duration + buffer;
    totalPrice += price;
    return item;
  });
  const lastBuffer = items.length ? items[items.length - 1].bufferMinutes : 0;
  const blockedMinutes = offset;
  const spanMinutes = blockedMinutes - lastBuffer;
  return {
    items,
    totalPriceSar: Math.round(totalPrice * 100) / 100,
    spanMinutes,
    blockedMinutes,
    endsAt: Number.isNaN(startMs)
      ? null
      : new Date(startMs + spanMinutes * 60000).toISOString(),
    blockedUntil: Number.isNaN(startMs)
      ? null
      : new Date(startMs + blockedMinutes * 60000).toISOString(),
  };
}

// Pure slot preview in minutes-from-midnight (salon-local), mirroring
// private.barber_available + the 30-minute grid:
// - business: {opens, closes} minutes, or null when closed that day.
// - weekly: undefined/null = no weekly rows (business fallback);
//   {opens, closes} = specialist hours; "off" = day off / missing row.
// - busy: [{start, end}] blocked spans (appointments incl. buffer and
//   time off), minutes-from-midnight, may exceed the day bounds.
// Returns offered start minutes, ascending.
export function computeSlotStarts({
  business,
  weekly = null,
  busy = [],
  blockedMinutes,
  stepMinutes = 30,
  earliestStart = 0,
} = {}) {
  if (!business || !blockedMinutes || blockedMinutes <= 0) return [];
  if (weekly === "off") return [];
  const opens = Math.max(
    business.opens,
    weekly ? weekly.opens : business.opens,
  );
  const closes = Math.min(
    business.closes,
    weekly ? weekly.closes : business.closes,
  );
  const starts = [];
  for (
    let start = business.opens;
    start + blockedMinutes <= business.closes;
    start += stepMinutes
  ) {
    if (start < opens || start + blockedMinutes > closes) continue;
    if (start < earliestStart) continue;
    const end = start + blockedMinutes;
    const clash = (busy || []).some(
      (span) => span && start < span.end && span.start < end,
    );
    if (!clash) starts.push(start);
  }
  return starts;
}

// Client-side validation for the reception manual-booking form. The RPC
// re-validates everything; these codes map to field messages in the UI.
export function validateManualBooking(input = {}) {
  const errors = [];
  const name = String(input.customerName || "").trim();
  if (name.length < 2 || name.length > 120) errors.push("INVALID_CUSTOMER_NAME");
  const phone = normalizePhone(input.customerPhone);
  if (phone.length < 9 || phone.length > 15) errors.push("INVALID_CUSTOMER_PHONE");
  const serviceIds = Array.isArray(input.serviceIds) ? input.serviceIds : [];
  if (serviceIds.length < 1 || serviceIds.length > 10) {
    errors.push("INVALID_SERVICE_SET");
  }
  if (new Set(serviceIds).size !== serviceIds.length) {
    errors.push("DUPLICATE_SERVICE");
  }
  if (!input.startsAt || Number.isNaN(Date.parse(input.startsAt))) {
    errors.push("INVALID_APPOINTMENT_TIME");
  }
  if (input.status && !["pending", "confirmed"].includes(input.status)) {
    errors.push("INVALID_APPOINTMENT_STATUS");
  }
  if (String(input.internalNote || "").length > 2000) {
    errors.push("INTERNAL_NOTE_TOO_LONG");
  }
  return errors;
}

// Keyset cursor for list_appointments / list_clients, opaque to the UI.
export function encodeCursor(cursor) {
  if (!cursor || !cursor.startsAt || !cursor.id) return null;
  const json = JSON.stringify({ s: cursor.startsAt, id: cursor.id });
  const base64 =
    typeof Buffer !== "undefined"
      ? Buffer.from(json, "utf8").toString("base64")
      : btoa(unescape(encodeURIComponent(json)));
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeCursor(encoded) {
  if (!encoded || typeof encoded !== "string") return null;
  try {
    const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const json =
      typeof Buffer !== "undefined"
        ? Buffer.from(base64, "base64").toString("utf8")
        : decodeURIComponent(escape(atob(base64)));
    const parsed = JSON.parse(json);
    if (!parsed.s || !parsed.id) return null;
    return { startsAt: parsed.s, id: parsed.id };
  } catch {
    return null;
  }
}

export function cursorFromRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const last = rows[rows.length - 1];
  if (!last.starts_at || !last.id) return null;
  return encodeCursor({ startsAt: last.starts_at, id: last.id });
}
