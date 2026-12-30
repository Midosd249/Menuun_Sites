import { phoneDigits } from "./phone-digits.mjs";
// Batch-4 client self-service contracts shared by the UI.
//
// Mirror, never the boundary: the batch-4 migration
// (supabase/migrations/20270102090000_batch4_client_self_service.sql)
// enforces token hashing/expiry/revocation, notice policies, conflicts
// and reminder uniqueness in the database. Everything here is pure so
// the UI can build links/messages and preview policy/reminder state
// identically, and so it can be unit-tested without a database.
//
// RPC contract (public schema):
//   Public, no account, token is the only credential. All four return
//   jsonb and NEVER raise for a bad token: wrong / expired / revoked /
//   terminal tokens all return { ok:false, error:'MANAGE_LINK_INVALID' }
//   so the response cannot be used to enumerate appointments.
//     get_managed_appointment(p_token)
//       -> { ok:true, appointment:{ booking_code, status, starts_at,
//            ends_at, customer_name, price_sar_snapshot,
//            duration_minutes_snapshot, services:[...], barber:{...}|null,
//            salon:{...}, policy:{...}, can_cancel, can_reschedule,
//            cancel_deadline, reschedule_deadline,
//            manage_token_expires_at } }
//     get_managed_slots(p_token, p_date)
//       -> { ok:true, date, timezone, can_reschedule, slots:[
//            { starts_at, barber_id, barber_name } ] }
//     cancel_managed_appointment(p_token, p_reason?)
//       -> { ok:true, appointment:{...same as get...} } or
//          { ok:false, error:'CANCEL_NOTICE_PERIOD_PASSED'|... }
//     reschedule_managed_appointment(p_token, p_starts_at)
//       -> { ok:true, appointment:{...} } or
//          { ok:false, error:'RESCHEDULE_NOTICE_PERIOD_PASSED'|
//                            'APPOINTMENT_CONFLICT'|... }
//     Rate limit (failed attempts per IP / per token fingerprint):
//          { ok:false, error:'MANAGE_LINK_RATE_LIMITED' }
//   Creation returns the plaintext token exactly once:
//     request_salon_appointment_with_manage_link(...) and
//     request_salon_appointment_multi_with_manage_link(...)
//       -> { appointment_id, booking_code, status, starts_at, ends_at,
//            manage_token, manage_token_expires_at }
//       The legacy request_salon_appointment / _multi RPCs keep their
//       exact uuid return for existing clients (a token is still minted
//       server-side, but only the new RPCs can hand it to the client).
//     create_manual_appointment(...) -> batch-3 summary PLUS
//       manage_token + manage_token_expires_at (once).
//     get_public_salon_policy(p_salon_slug)
//       -> { cancel_notice_hours, reschedule_notice_hours } only, for
//          the pre-booking announcement; unknown / inactive /
//          unpublished salons raise SALON_NOT_AVAILABLE (one error for
//          all three). Never returns template, offsets or ids.
//   Notice hours are SNAPSHOT onto the appointment at creation
//   (cancel_notice_hours_snapshot / reschedule_notice_hours_snapshot);
//   the managed RPCs enforce the snapshot, so a later policy change
//   applies to new bookings only and never strips an existing
//   client's announced rights (grandfathering).
//   Salon state decision: if the salon is inactive or unpublished,
//   the client can still VIEW and CANCEL via the link, but cannot
//   reschedule; rotation and reminders are blocked studio-side.
//   Client reschedules are capped at 5 per appointment per 24h and
//   must land on the salon-local 30-minute grid.
//   Studio (authenticated, role-checked):
//     rotate_appointment_manage_token(p_salon_id, p_appointment_id)
//       owner/manager/receptionist -> { appointment_id, manage_token,
//       manage_token_expires_at }; the old link dies immediately.
//       Appointments created before batch 4 have NO token until this
//       is called once.
//     get_appointment_manage_link_status(p_salon_id, p_appointment_id)
//       -> { appointment_id, has_token, is_active, expires_at,
//            revoked_at } (never the token or its hash)
//     get_salon_client_policy(p_salon_id)
//       owner/manager/receptionist -> policy object (below)
//     update_salon_client_policy(p_salon_id, p_cancel_notice_hours,
//       p_reschedule_notice_hours, p_reminders_enabled,
//       p_reminder_offsets_hours int[], p_reminder_template)
//       owner/manager only -> policy object
//     list_due_reminders(p_salon_id, p_limit?)
//       owner/manager/receptionist -> rows (see migration header).
//       Rows carry reminder_template + customer_phone but CANNOT carry
//       a ready manage_link: only the token hash is stored. To include
//       a link, rotate first, build the message with the fresh link,
//       open WhatsApp, then mark_reminder_sent. Rotation invalidates
//       the client's previous link; the reminder carries the new one.
//     mark_reminder_sent(p_salon_id, p_appointment_id, p_offset_hours)
//       -> { appointment_id, offset_hours, sent_at, already_sent }
//       Idempotent per (appointment, offset).
//
// Policy object: { salon_id, cancel_notice_hours,
//   reschedule_notice_hours, reminders_enabled,
//   reminder_offsets_hours, reminder_template, updated_at }
// Defaults: 4h / 4h / true / [24, 2] / DEFAULT_REMINDER_TEMPLATE.
// Bounds: notice 0..168h; offsets 1..5 distinct values, each 1..168h;
// template 10..1000 chars, must contain {manage_link}, no unknown
// placeholders. Placeholders: {client_name} {salon_name} {service}
// {date} {time} {manage_link}.

export const MANAGE_TOKEN_BYTES = 32;
// 32 random bytes, base64url without padding => exactly 43 chars.
export const MANAGE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const DEFAULT_REMINDER_TEMPLATE =
  "مرحباً {client_name}، تذكير بموعدك في {salon_name} لخدمة {service} يوم {date} الساعة {time}. لإدارة موعدك (إلغاء أو إعادة جدولة): {manage_link}";

export const DEFAULT_CLIENT_POLICY = Object.freeze({
  cancel_notice_hours: 4,
  reschedule_notice_hours: 4,
  reminders_enabled: true,
  reminder_offsets_hours: Object.freeze([24, 2]),
  reminder_template: DEFAULT_REMINDER_TEMPLATE,
});

export const TEMPLATE_PLACEHOLDERS = [
  "client_name",
  "salon_name",
  "service",
  "date",
  "time",
  "manage_link",
];

const ACTIVE_STATUSES = ["pending", "confirmed", "reschedule_requested"];

export function isManageTokenShape(token) {
  return typeof token === "string" && MANAGE_TOKEN_PATTERN.test(token);
}

const BASE64URL =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

// Pure base64url (no padding) for a byte array; no Buffer/btoa needed,
// so the same code runs in the browser, Node and tests.
export function bytesToBase64Url(bytes) {
  const list = Array.from(bytes || []);
  let out = "";
  for (let i = 0; i < list.length; i += 3) {
    const a = list[i] & 0xff;
    const hasB = i + 1 < list.length;
    const hasC = i + 2 < list.length;
    const b = hasB ? list[i + 1] & 0xff : 0;
    const c = hasC ? list[i + 2] & 0xff : 0;
    out += BASE64URL[a >> 2];
    out += BASE64URL[((a & 0x03) << 4) | (b >> 4)];
    if (hasB) out += BASE64URL[((b & 0x0f) << 2) | (c >> 6)];
    if (hasC) out += BASE64URL[c & 0x3f];
  }
  return out;
}

// Client-side token generation exists for completeness/tests; real
// tokens are minted by the database at booking/rotation time and are
// returned exactly once. randomBytes is injectable for tests.
export function generateManageToken(randomBytes) {
  let bytes;
  if (typeof randomBytes === "function") {
    bytes = randomBytes(MANAGE_TOKEN_BYTES);
  } else if (globalThis.crypto?.getRandomValues) {
    bytes = globalThis.crypto.getRandomValues(
      new Uint8Array(MANAGE_TOKEN_BYTES),
    );
  } else {
    throw new Error("SECURE_RANDOM_UNAVAILABLE");
  }
  const list = Array.from(bytes || []);
  if (list.length !== MANAGE_TOKEN_BYTES) {
    throw new Error("SECURE_RANDOM_UNAVAILABLE");
  }
  return bytesToBase64Url(list);
}

// A manage link may only ever live on an https origin (plain http is
// accepted solely for localhost development/QA). Anything else —
// javascript:, http on a real host, credentials in the URL — is not
// a manage link, wherever it came from.
export function isSafeManageOrigin(origin) {
  let url;
  try {
    url = new URL(String(origin || ""));
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  return (
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  );
}

// Build https://salon.menuun.com/booking/<token>. Returns null for a
// malformed token or an unsafe origin instead of building a link
// that cannot work (or worse, a javascript: link).
export function buildManageLink(origin, token) {
  if (!isManageTokenShape(token)) return null;
  if (!isSafeManageOrigin(origin)) return null;
  return `${new URL(String(origin)).origin}/booking/${token}`;
}

// Accept a bare token, a /booking/<token> path, or a full manage URL.
export function extractManageToken(input) {
  const value = String(input || "").trim();
  if (isManageTokenShape(value)) return value;
  const match = value.match(/\/booking\/([A-Za-z0-9_-]{43})(?:[/?#]|$)/);
  return match ? match[1] : null;
}

// Template values come from client/salon data, i.e. untrusted text
// that will be pasted into WhatsApp. Strip braces (placeholder
// injection), control/bidi/invisible characters and newlines, break
// anything URL-shaped so WhatsApp cannot linkify a value into a
// clickable (possibly phishing) link, collapse whitespace, cap length.
export function sanitizeTemplateValue(value, maxLength = 160) {
  return String(value ?? "")
    .replace(
      /[{}\u0000-\u001f\u007f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g,
      " ",
    )
    // Break scheme and host shapes: "https://evil" -> "https: //evil",
    // "www.evil.com" -> "www. evil.com", "evil.com/x" -> "evil. com/x".
    .replace(/([a-z][a-z0-9+.-]*):\/\//gi, "$1: //")
    .replace(/\bwww\./gi, "www. ")
    .replace(
      /\b([a-z0-9-]+)\.(com|net|org|sa|io|co|me|link|site|online|xyz|info|biz|app|dev|gg|ly|to)\b/gi,
      "$1. $2",
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    .trim();
}

// A rendered {manage_link} must be OUR link: when the caller knows
// the expected origin (the studio's own origin), the link's origin
// must match it exactly — a foreign host with a /booking/<token>
// path is a phishing shape and renders as ''. Without an expected
// origin only https (or localhost http) + exact path passes.
export function isSafeManageLink(value, expectedOrigin) {
  let url;
  try {
    url = new URL(String(value || ""));
  } catch {
    return false;
  }
  if (url.username || url.password || url.search || url.hash) return false;
  if (!/^\/booking\/[A-Za-z0-9_-]{43}$/.test(url.pathname)) return false;
  if (expectedOrigin !== undefined && expectedOrigin !== null && expectedOrigin !== "") {
    let expected;
    try {
      expected = new URL(String(expectedOrigin));
    } catch {
      return false;
    }
    return url.origin === expected.origin && isSafeManageOrigin(url.origin);
  }
  return isSafeManageOrigin(url.origin);
}

// Render the salon reminder template. Known placeholders are replaced
// with sanitized values; unknown placeholders are removed rather than
// leaked to the client. A missing/invalid manage_link renders as ''
// so the UI notices instead of sending a broken link.
export function renderReminderTemplate(template, vars = {}) {
  // Snake-case contract only — no camelCase aliases: one shape for
  // credential-bearing values, so nothing ambiguous reaches a client.
  const values = {
    client_name: sanitizeTemplateValue(vars.client_name),
    salon_name: sanitizeTemplateValue(vars.salon_name),
    service: sanitizeTemplateValue(vars.service),
    date: sanitizeTemplateValue(vars.date, 60),
    time: sanitizeTemplateValue(vars.time, 60),
    manage_link: isSafeManageLink(vars.manage_link, vars.expected_origin)
      ? String(vars.manage_link)
      : "",
  };
  return String(template || DEFAULT_REMINDER_TEMPLATE)
    .replace(/\{([a-z_]+)\}/g, (whole, name) =>
      Object.hasOwn(values, name) ? values[name] : "",
    )
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

// Ready-to-send WhatsApp text (the salon sends it manually; there is
// no WhatsApp API and no automatic sending anywhere in batch 4).
export function buildWhatsAppReminderMessage(input = {}) {
  return renderReminderTemplate(
    input.template ?? input.reminder_template,
    input,
  );
}

// wa.me deep link for manual sending. Phone is reduced to digits;
// Saudi local forms are normalized like private.normalize_phone.
export function buildWhatsAppUrl(phone, message) {
  let digits = phoneDigits(phone);
  if (/^00966[0-9]{9}$/.test(digits)) digits = digits.slice(2);
  else if (/^0[0-9]{9}$/.test(digits)) digits = "966" + digits.slice(1);
  else if (/^5[0-9]{8}$/.test(digits)) digits = "966" + digits;
  if (digits.length < 9 || digits.length > 15) return null;
  const text = String(message || "").trim();
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

function toMs(value) {
  if (value instanceof Date) return value.getTime();
  const ms = Date.parse(String(value || ""));
  return Number.isFinite(ms) ? ms : NaN;
}

// Last instant at which the client may still act: starts_at - notice.
export function policyDeadline(startsAt, noticeHours) {
  const startMs = toMs(startsAt);
  const notice = Number(noticeHours);
  if (!Number.isFinite(startMs) || !Number.isFinite(notice)) return null;
  return new Date(startMs - notice * 3600_000).toISOString();
}

// Mirrors the DB rule: active status and now <= starts_at - notice.
// A 0-hour notice still requires acting before the start itself.
export function canActWithinPolicy({ startsAt, noticeHours, now, status } = {}) {
  if (status !== undefined && !ACTIVE_STATUSES.includes(status)) return false;
  const startMs = toMs(startsAt);
  const nowMs = now === undefined ? Date.now() : toMs(now);
  const notice = Number(noticeHours);
  if (![startMs, nowMs, notice].every(Number.isFinite)) return false;
  return nowMs < startMs && nowMs <= startMs - notice * 3600_000;
}

export function canCancelWithinPolicy(input = {}) {
  return canActWithinPolicy({
    startsAt: input.startsAt ?? input.starts_at,
    noticeHours:
      input.noticeHours ?? input.cancelNoticeHours ?? input.cancel_notice_hours,
    now: input.now,
    status: input.status,
  });
}

export function canRescheduleWithinPolicy(input = {}) {
  return canActWithinPolicy({
    startsAt: input.startsAt ?? input.starts_at,
    noticeHours:
      input.noticeHours ??
      input.rescheduleNoticeHours ??
      input.reschedule_notice_hours,
    now: input.now,
    status: input.status,
  });
}

export function reminderDueAt(startsAt, offsetHours) {
  return policyDeadline(startsAt, offsetHours);
}

// Mirror of list_due_reminders: an offset is due once now reaches
// starts_at - offset; only the SMALLEST due offset is offered (its
// window supersedes larger offsets, so a missed 24h reminder never
// resurfaces next to the 2h one); if that offset was already sent,
// nothing is due. Returns the offset hours or null.
export function dueReminderOffset(input = {}) {
  if (input.remindersEnabled === false || input.reminders_enabled === false) {
    return null;
  }
  const status = input.status;
  if (status !== undefined && !ACTIVE_STATUSES.includes(status)) return null;
  const startMs = toMs(input.startsAt ?? input.starts_at);
  const nowMs = input.now === undefined ? Date.now() : toMs(input.now);
  if (!Number.isFinite(startMs) || !Number.isFinite(nowMs)) return null;
  if (nowMs >= startMs) return null;
  const offsets = (input.offsets ?? input.reminder_offsets_hours ?? [])
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0);
  const due = offsets.filter(
    (offset) => nowMs >= startMs - offset * 3600_000,
  );
  if (due.length === 0) return null;
  const candidate = Math.min(...due);
  const sent = new Set(
    (input.sentOffsets ?? input.sent_offsets ?? []).map(Number),
  );
  return sent.has(candidate) ? null : candidate;
}

export function isReminderDue(input = {}) {
  return dueReminderOffset(input) !== null;
}

// Mirror of update_salon_client_policy validation. Returns error
// codes (empty = valid) so the settings UI can point at fields.
export function validateClientPolicy(input = {}) {
  const errors = [];
  const cancel = Number(
    input.cancel_notice_hours ?? input.cancelNoticeHours,
  );
  const reschedule = Number(
    input.reschedule_notice_hours ?? input.rescheduleNoticeHours,
  );
  if (!Number.isInteger(cancel) || cancel < 0 || cancel > 168) {
    errors.push("INVALID_CANCEL_NOTICE_HOURS");
  }
  if (!Number.isInteger(reschedule) || reschedule < 0 || reschedule > 168) {
    errors.push("INVALID_RESCHEDULE_NOTICE_HOURS");
  }
  const offsets = input.reminder_offsets_hours ?? input.reminderOffsetsHours;
  if (
    !Array.isArray(offsets) ||
    offsets.length < 1 ||
    offsets.length > 5 ||
    offsets.some((n) => !Number.isInteger(Number(n)) || Number(n) < 1 || Number(n) > 168) ||
    new Set(offsets.map(Number)).size !== offsets.length
  ) {
    errors.push("INVALID_REMINDER_OFFSETS");
  }
  const template = String(
    input.reminder_template ?? input.reminderTemplate ?? "",
  );
  if (template.trim().length < 10 || template.length > 1000) {
    errors.push("INVALID_REMINDER_TEMPLATE");
  } else if (!template.includes("{manage_link}")) {
    errors.push("REMINDER_TEMPLATE_REQUIRES_MANAGE_LINK");
  } else {
    const unknown = [...template.matchAll(/\{([^{}]*)\}/g)]
      .map((m) => m[1])
      .filter((name) => !TEMPLATE_PLACEHOLDERS.includes(name));
    if (unknown.length > 0) errors.push("UNKNOWN_TEMPLATE_PLACEHOLDER");
  }
  return errors;
}

// --- Calendar file (.ics) -------------------------------------------------
// RFC 5545: text values escape backslash, semicolon, comma and
// newlines; content lines fold at 75 BYTES (not chars — Arabic is
// 2 bytes/char) with a single leading space on continuation lines,
// never splitting a multi-byte character. The manage link is never
// included: a calendar file gets forwarded/shared, and whoever holds
// the link can manage the appointment.
export function escapeIcsText(value) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

const utf8Length = (ch) => {
  const cp = ch.codePointAt(0);
  return cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
};

export function foldIcsLine(line) {
  const text = String(line ?? "");
  const chunks = [];
  let current = "";
  let bytes = 0;
  let limit = 75;
  for (const ch of text) {
    const n = utf8Length(ch);
    if (bytes + n > limit) {
      chunks.push(current);
      current = " " + ch;
      bytes = 1 + n;
      limit = 75;
    } else {
      current += ch;
      bytes += n;
    }
  }
  chunks.push(current);
  return chunks.join("\r\n");
}

export function buildAppointmentIcs(input = {}) {
  const stamp = (iso) =>
    new Date(iso).toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const startsAt = input.startsAt ?? input.starts_at;
  const endsAt =
    input.endsAt ??
    input.ends_at ??
    new Date(
      Date.parse(startsAt) + (Number(input.durationMinutes) || 30) * 60000,
    ).toISOString();
  const summary = [input.serviceName, input.salonName]
    .filter(Boolean)
    .join(" — ");
  const description = [
    input.bookingCode
      ? `${input.english ? "Booking code" : "رقم الحجز"}: ${input.bookingCode}`
      : null,
    input.specialistName
      ? `${input.english ? "Specialist" : "المختص"}: ${input.specialistName}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Menuun//Booking//AR",
    "BEGIN:VEVENT",
    `UID:${escapeIcsText(input.uid || input.appointmentId || input.bookingCode || startsAt)}@menuun`,
    `DTSTAMP:${stamp(input.now || new Date().toISOString())}`,
    `DTSTART:${stamp(startsAt)}`,
    `DTEND:${stamp(endsAt)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    ...(description ? [`DESCRIPTION:${escapeIcsText(description)}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}

export const MANAGE_LINK_ERROR_MESSAGES = {
  MANAGE_LINK_INVALID: {
    ar: "هذا الرابط غير صالح أو انتهت صلاحيته. تواصل مع الصالون للحصول على رابط جديد.",
    en: "This link is invalid or has expired. Contact the salon for a new link.",
  },
  MANAGE_LINK_RATE_LIMITED: {
    ar: "محاولات كثيرة الآن. حاول بعد قليل.",
    en: "Too many attempts right now. Try again shortly.",
  },
  CANCEL_NOTICE_PERIOD_PASSED: {
    ar: "انتهت مهلة الإلغاء عبر الرابط لهذا الموعد. تواصل مع الصالون مباشرة.",
    en: "The online cancellation deadline for this appointment has passed. Contact the salon directly.",
  },
  RESCHEDULE_NOTICE_PERIOD_PASSED: {
    ar: "انتهت مهلة إعادة الجدولة عبر الرابط لهذا الموعد. تواصل مع الصالون مباشرة.",
    en: "The online rescheduling deadline for this appointment has passed. Contact the salon directly.",
  },
  APPOINTMENT_CONFLICT: {
    ar: "هذا الوقت محجوز أو خارج توفر المختص. اختر وقتاً آخر.",
    en: "That time is taken or outside the specialist's availability. Pick another time.",
  },
  INVALID_APPOINTMENT_TIME: {
    ar: "الوقت المختار غير صالح. اختر وقتاً قادماً.",
    en: "That time is not valid. Pick an upcoming time.",
  },
  SALON_NOT_AVAILABLE: {
    ar: "الصالون غير متاح حالياً لإعادة الجدولة من هنا. يمكنك إلغاء موعدك أو التواصل مع الصالون مباشرة.",
    en: "The salon is currently unavailable for online rescheduling. You can still cancel, or contact the salon directly.",
  },
  RESCHEDULE_LIMIT_REACHED: {
    ar: "وصلت إلى حد إعادة الجدولة عبر الرابط (٥ مرات خلال ٢٤ ساعة). تواصل مع الصالون مباشرة لأي تغيير آخر.",
    en: "You have reached the online reschedule limit (5 times in 24 hours). Contact the salon directly for any further change.",
  },
  REMINDER_NOT_DUE: {
    ar: "هذا التذكير غير مستحق الآن.",
    en: "This reminder is not due right now.",
  },
  INVALID_CANCELLATION_REASON: {
    ar: "سبب الإلغاء طويل جداً.",
    en: "The cancellation reason is too long.",
  },
};

export function manageLinkErrorMessage(error, locale = "ar") {
  const text = String(
    (error && (error.error || error.message || error.code)) || error || "",
  );
  for (const [code, messages] of Object.entries(MANAGE_LINK_ERROR_MESSAGES)) {
    if (text.includes(code)) return messages[locale] || messages.ar;
  }
  return locale === "en"
    ? "Something went wrong. Please try again."
    : "حدث خطأ. حاول مرة أخرى.";
}
