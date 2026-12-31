"use client";

// Batch 4 — client self-service ("my appointment", no account) data layer.
//
// The UI talks ONLY to createManageAdapter(). The backend teammate owns
// the migration + lib/manage-link.mjs; this adapter is built on the fixed
// contract and normalizes payloads defensively (field aliases) so small
// naming differences at merge time do not break the page. Until the RPCs
// exist every call degrades honestly — the page says the feature is not
// activated yet instead of inventing an appointment.
//
// BACKEND CONTRACT (fixed for batch 4):
//   get_managed_appointment(p_token) -> appointment summary (salon,
//     services, specialist, starts_at/ends_at, price, status, booking
//     code, timezone, policy hours, contact) or raises a token error
//   get_managed_slots(p_token, p_date) -> real free slots for that day
//   cancel_managed_appointment(p_token, p_reason)
//   reschedule_managed_appointment(p_token, p_starts_at)
//   Policies: cancel_notice_hours / reschedule_notice_hours (default 4).
//
// Link building delegates to lib/manage-link.mjs (buildManageLink /
// buildWhatsAppUrl); error codes mirror MANAGE_LINK_ERROR_MESSAGES.
// The managed RPCs never raise for a bad token: they return
// { ok:false, error:'MANAGE_LINK_INVALID' } so wrong / expired /
// revoked tokens are indistinguishable and cannot enumerate bookings.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildManageLink, buildWhatsAppUrl, isManageTokenShape,
} from "@/lib/manage-link.mjs";

export type Lang = "ar" | "en";

export type ManagedAppointment = {
  status: string; // pending | confirmed | reschedule_requested | completed | cancelled | no_show | expired
  bookingCode: string | null;
  customerName: string | null;
  salonNameAr: string | null;
  salonNameEn: string | null;
  salonSlug: string | null;
  salonPhone: string | null;
  salonWhatsapp: string | null;
  address: string | null;
  /** Salon coordinates / Maps link for the directions button; null
   *  until the coordinates migration lands (address fallback applies). */
  latitude: number | null;
  longitude: number | null;
  googleMapsUrl: string | null;
  services: { nameAr: string; nameEn: string | null }[];
  specialistName: string | null;
  specialistNameEn: string | null;
  startsAt: string;
  endsAt: string | null;
  durationMinutes: number | null;
  priceSar: number | null;
  currency: string;
  timezone: string;
  cancelNoticeHours: number;
  rescheduleNoticeHours: number;
  /** Server verdicts when provided; null = compute from policy hours. */
  canCancel: boolean | null;
  canReschedule: boolean | null;
  /** false when the salon is inactive/unpublished: view+cancel only. */
  salonAvailable: boolean;
  /** Client-visible reason only. The salon internal reason is never
   *  sent by the backend and is deliberately not read here. */
  cancellationReason: string | null;
  cancelledAt: string | null;
  cancellationCode: string | null;
  cancellationActor: string | null;
  depositStatus: string | null;
  depositAmountSar: number | null;
  depositDeadline: string | null;
  depositInstructions: string | null;
  /** Present only for group bookings (one link manages everyone). */
  group: ManagedGroup | null;
};

export type ManagedSlot = {
  startsAt: string; specialistName: string | null;
  endsAt?: string | null; modeUsed?: string | null;
  totalPriceSar?: number | null;
};

export type ManagedGroupParticipant = {
  appointmentId: string; position: number; label: string | null;
  status: string; startsAt: string; endsAt: string | null;
  serviceNameAr: string | null; serviceNameEn: string | null;
  priceSar: number | null; barberName: string | null;
  barberNameEn: string | null;
};
export type ManagedGroup = {
  groupId: string; mode: string; modeUsed: string | null;
  participantCount: number; totalPriceSar: number | null;
  participants: ManagedGroupParticipant[];
};

export type ManageErrorKind =
  | "invalid"        // token unknown / malformed
  | "revoked"        // token rotated or revoked by the salon
  | "expired"        // token past its lifetime
  | "policy-window"  // inside the notice window: too late to self-serve
  | "slot-taken"     // chosen slot no longer free
  | "not-actionable" // appointment already finished/cancelled server-side
  | "rate-limited"   // MANAGE_LINK_RATE_LIMITED
  | "salon-unavailable" // SALON_NOT_AVAILABLE (inactive/unpublished)
  | "reschedule-limit"  // RESCHEDULE_LIMIT_REACHED (5 per 24h)
  | "unavailable"    // RPC not deployed yet (honest degradation)
  | "network"
  | "unknown";

export class ManageError extends Error {
  kind: ManageErrorKind;
  constructor(kind: ManageErrorKind, message?: string) {
    super(message || kind);
    this.kind = kind;
  }
}

export function isMissingBackend(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return error.code === "PGRST202" || error.code === "PGRST205" ||
    error.code === "42P01" || error.code === "42883" || error.code === "42703" ||
    /does not exist|schema cache|Could not find the (table|function|column)/i
      .test(error.message || "");
}

export function classifyManageError(
  error: { code?: string; message?: string } | null | undefined,
): ManageErrorKind {
  if (!error) return "unknown";
  if (isMissingBackend(error)) return "unavailable";
  const m = error.message || "";
  if (/MANAGE_LINK_RATE_LIMITED|RATE_LIMITED/i.test(m)) return "rate-limited";
  if (/RESCHEDULE_LIMIT_REACHED/i.test(m)) return "reschedule-limit";
  if (/SALON_NOT_AVAILABLE/i.test(m)) return "salon-unavailable";
  if (/REVOKED|ROTATED|SUPERSEDED/i.test(m)) return "revoked";
  if (/TOKEN_EXPIRED|LINK_EXPIRED|EXPIRED_TOKEN/i.test(m)) return "expired";
  if (/NOTICE_PERIOD_PASSED|POLICY|TOO_LATE|WINDOW|CUTOFF/i.test(m)) return "policy-window";
  if (/APPOINTMENT_CONFLICT|SLOT|CONFLICT|EXCLUSION|overlap|duplicate key/i.test(m)) return "slot-taken";
  if (/NOT_ACTIONABLE|ALREADY_(CANCELLED|COMPLETED)|INVALID_STATUS|NOT_CANCELLABLE|NOT_RESCHEDULABLE/i.test(m)) {
    return "not-actionable";
  }
  if (/MANAGE_LINK_INVALID|INVALID_TOKEN|TOKEN_INVALID|NOT_FOUND|no rows/i.test(m)) return "invalid";
  if (/fetch|network|Failed to fetch/i.test(m)) return "network";
  return "unknown";
}

// --- Payload normalization (aliases tolerated until merge alignment) ---

type Row = Record<string, unknown>;
const asRow = (v: unknown): Row | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : null;
const str = (row: Row, ...keys: string[]): string | null => {
  for (const k of keys) {
    const v = row[k];
    if (typeof v === "string" && v.trim()) return v;
    if (typeof v === "number") return String(v);
  }
  return null;
};
const num = (row: Row, ...keys: string[]): number | null => {
  for (const k of keys) {
    const v = row[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
};
const bool = (row: Row, ...keys: string[]): boolean | null => {
  for (const k of keys) if (typeof row[k] === "boolean") return row[k] as boolean;
  return null;
};

export function normalizeManagedAppointment(data: unknown): ManagedAppointment | null {
  // RPC returns { ok:true, appointment:{...} } (aliases tolerated).
  let row = asRow(data);
  if (row && row.ok === false) return null;
  if (Array.isArray(data)) row = asRow(data[0]);
  if (row && asRow(row.appointment)) row = { ...row, ...(asRow(row.appointment) as Row) };
  if (!row) return null;
  const startsAt = str(row, "starts_at", "start_at", "appointment_at");
  if (!startsAt) return null;

  const services: ManagedAppointment["services"] = [];
  const rawServices = row.services ?? row.service_names;
  if (Array.isArray(rawServices)) {
    for (const item of rawServices) {
      const s = asRow(item);
      if (s) {
        const nameAr = str(s, "service_name_ar_snapshot", "name_ar", "service_name_ar", "name");
        if (nameAr) services.push({ nameAr, nameEn: str(s, "service_name_en_snapshot", "name_en", "service_name_en") });
      } else if (typeof item === "string" && item.trim()) {
        services.push({ nameAr: item, nameEn: null });
      }
    }
  }
  if (!services.length) {
    const nameAr = str(row, "service_name_ar_snapshot", "service_name_ar", "service_name");
    if (nameAr) {
      services.push({
        nameAr,
        nameEn: str(row, "service_name_en_snapshot", "service_name_en"),
      });
    }
  }

  const salon = asRow(row.salon) || {};
  const barber = asRow(row.barber) || {};
  const policy = asRow(row.policy) || {};
  const addressParts = [
    str(row, "salon_address", "address_ar", "address") || str(salon, "address_ar", "address"),
    str(salon, "city"),
  ].filter(Boolean);
  return {
    status: (str(row, "status") || "pending").toLowerCase(),
    bookingCode: str(row, "booking_code", "code", "reference"),
    customerName: str(row, "customer_name", "client_name"),
    salonNameAr: str(row, "salon_name_ar", "salon_name") || str(salon, "name_ar", "name"),
    salonNameEn: str(row, "salon_name_en") || str(salon, "name_en"),
    salonSlug: str(row, "salon_slug", "slug") || str(salon, "slug"),
    salonPhone: str(row, "salon_phone", "phone") || str(salon, "phone"),
    salonWhatsapp: str(row, "salon_whatsapp", "whatsapp") || str(salon, "whatsapp"),
    address: addressParts.length ? addressParts.join("، ") : null,
    latitude: num(row, "salon_latitude", "latitude") ?? num(salon, "latitude"),
    longitude: num(row, "salon_longitude", "longitude") ?? num(salon, "longitude"),
    googleMapsUrl: str(row, "google_maps_url") || str(salon, "google_maps_url"),
    services,
    specialistName: str(row, "barber_name", "specialist_name", "barber_display_name")
      || str(barber, "display_name", "name"),
    specialistNameEn: str(row, "barber_name_en", "specialist_name_en")
      || str(barber, "display_name_en", "name_en"),
    startsAt,
    endsAt: str(row, "ends_at", "end_at"),
    durationMinutes: num(row, "duration_minutes_snapshot", "duration_minutes", "total_duration_minutes"),
    priceSar: num(row, "price_sar_snapshot", "price_sar", "total_price_sar", "price"),
    currency: str(row, "currency_code", "currency") || "SAR",
    timezone: str(row, "timezone", "salon_timezone") || str(salon, "timezone") || "Asia/Riyadh",
    cancelNoticeHours: num(row, "cancel_notice_hours") ?? num(policy, "cancel_notice_hours") ?? 4,
    rescheduleNoticeHours: num(row, "reschedule_notice_hours") ?? num(policy, "reschedule_notice_hours") ?? 4,
    canCancel: bool(row, "can_cancel"),
    canReschedule: bool(row, "can_reschedule"),
    salonAvailable: bool(row, "salon_available") ?? true,
    cancellationReason: str(row, "cancellation_reason_client"),
    cancelledAt: str(row, "cancelled_at"),
    cancellationCode: str(row, "cancellation_code"),
    cancellationActor: str(row, "cancellation_actor"),
    depositStatus: str(row, "deposit_status"),
    depositAmountSar: num(row, "deposit_amount_sar"),
    depositDeadline: str(row, "deposit_deadline"),
    depositInstructions: str(row, "deposit_instructions"),
    group: normalizeManagedGroup(row.group),
  };
}

export function normalizeManagedGroup(data: unknown): ManagedGroup | null {
  const row = asRow(data);
  if (!row || !Array.isArray(row.participants)) return null;
  const participants: ManagedGroupParticipant[] = [];
  for (const item of row.participants) {
    const p = asRow(item);
    if (!p) continue;
    const appointmentId = str(p, "appointment_id");
    const startsAt = str(p, "starts_at");
    if (!appointmentId || !startsAt) continue;
    participants.push({
      appointmentId,
      position: num(p, "position") ?? participants.length,
      label: str(p, "label"),
      status: (str(p, "status") || "pending").toLowerCase(),
      startsAt,
      endsAt: str(p, "ends_at"),
      serviceNameAr: str(p, "service_name_ar_snapshot"),
      serviceNameEn: str(p, "service_name_en_snapshot"),
      priceSar: num(p, "price_sar_snapshot"),
      barberName: str(p, "barber_name"),
      barberNameEn: str(p, "barber_name_en"),
    });
  }
  if (participants.length < 2) return null;
  return {
    groupId: str(row, "group_id") || "",
    mode: str(row, "mode") || "fastest",
    modeUsed: str(row, "mode_used"),
    participantCount: num(row, "participant_count") ?? participants.length,
    totalPriceSar: num(row, "total_price_sar"),
    participants: participants.sort((a, b) => a.position - b.position),
  };
}

export function activeGroupParticipants(a: ManagedAppointment) {
  return (a.group?.participants ?? [])
    .filter((p) => ACTIVE_STATUSES.includes(p.status));
}

export function normalizeManagedSlots(data: unknown): ManagedSlot[] {
  const wrapped = asRow(data);
  if (wrapped && Array.isArray(wrapped.slots)) data = wrapped.slots;
  if (!Array.isArray(data)) return [];
  const out: ManagedSlot[] = [];
  const seen = new Set<string>();
  for (const item of data) {
    const row = asRow(item);
    const startsAt = row
      ? str(row, "starts_at", "start_at", "slot_starts_at")
      : typeof item === "string" ? item : null;
    if (!startsAt || seen.has(startsAt)) continue;
    seen.add(startsAt);
    out.push({
      startsAt,
      specialistName: row ? str(row, "barber_name", "specialist_name") : null,
      endsAt: row ? str(row, "ends_at") : null,
      modeUsed: row ? str(row, "mode_used") : null,
      totalPriceSar: row ? num(row, "total_price_sar") : null,
    });
  }
  return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

// --- Policy math (mirrors the server rule; server stays the arbiter) ---

export const ACTIVE_STATUSES = ["pending", "confirmed", "reschedule_requested"];

export function hoursUntil(iso: string, now = Date.now()): number {
  return (Date.parse(iso) - now) / 3600000;
}

/** Self-service allowed only while outside the notice window. */
export function withinPolicy(startsAt: string, noticeHours: number, now = Date.now()): boolean {
  return hoursUntil(startsAt, now) >= noticeHours;
}

export function canSelfCancel(a: ManagedAppointment, now = Date.now()): boolean {
  const active = activeGroupParticipants(a);
  if (a.group && active.length) {
    const earliest = active.map((p) => p.startsAt).sort()[0];
    return withinPolicy(earliest, a.cancelNoticeHours, now);
  }
  if (!ACTIVE_STATUSES.includes(a.status)) return false;
  if (a.canCancel != null) return a.canCancel;
  return withinPolicy(a.startsAt, a.cancelNoticeHours, now);
}

export function canSelfReschedule(a: ManagedAppointment, now = Date.now()): boolean {
  const active = activeGroupParticipants(a);
  if (a.group && active.length) {
    if (!a.salonAvailable) return false;
    const earliest = active.map((p) => p.startsAt).sort()[0];
    return withinPolicy(earliest, a.rescheduleNoticeHours, now);
  }
  if (!ACTIVE_STATUSES.includes(a.status)) return false;
  if (a.canReschedule != null) return a.canReschedule;
  return withinPolicy(a.startsAt, a.rescheduleNoticeHours, now);
}

/** Display state for terminal / past appointments. */
export function displayState(a: ManagedAppointment, now = Date.now()):
  "active" | "cancelled" | "completed" | "no_show" | "expired" {
  // Group link stays active while any participant is still booked,
  // even if the root child itself was cancelled partially.
  if (activeGroupParticipants(a).length) return "active";
  if (a.status === "cancelled" && a.cancellationCode === "expired_unconfirmed") return "expired";
  if (a.status === "cancelled") return "cancelled";
  if (a.status === "completed") return "completed";
  if (a.status === "no_show") return "no_show";
  if (a.status === "expired") return "expired";
  if (Date.parse(a.startsAt) <= now) return "expired";
  return "active";
}

// --- Links (merge: swap for lib/manage-link.mjs exports) ---

export function buildManageUrl(token: string, origin?: string): string | null {
  const base = origin || (typeof window !== "undefined" ? window.location.origin : "");
  // Strict: no fallback string-building around a malformed token or
  // an unsafe origin — a link we cannot vouch for is not shown.
  return buildManageLink(base, token);
}

export function normalizeWhatsappNumber(phone: string | null | undefined): string | null {
  const digits = (phone || "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("0")) return "966" + digits.slice(1);
  if (/^5\d{8}$/.test(digits)) return "966" + digits;
  return digits;
}

export function whatsappUrl(phone: string | null | undefined, text: string): string | null {
  return buildWhatsAppUrl(phone || "", text);
}

/** Share-to-anyone WhatsApp link (no fixed recipient). */
export function whatsappShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

// --- Adapter ---

export function createManageAdapter(db: SupabaseClient, token: string) {
  async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new ManageError(classifyManageError(error), error.message);
    const row = asRow(data);
    if (row && row.ok === false) {
      const code = typeof row.error === "string" ? row.error : "MANAGE_LINK_INVALID";
      throw new ManageError(classifyManageError({ message: code }), code);
    }
    return data as T;
  }

  return {
    async get(): Promise<ManagedAppointment> {
      // Shape gate client-side too: a malformed token never reaches
      // the RPC (the page already filters, this is defence in depth).
      if (!isManageTokenShape(token)) throw new ManageError("invalid");
      const data = await call<unknown>("get_managed_appointment", { p_token: token });
      const appt = normalizeManagedAppointment(data);
      if (!appt) throw new ManageError("invalid");
      return appt;
    },
    async slots(dateKey: string): Promise<ManagedSlot[]> {
      const data = await call<unknown>("get_managed_slots", {
        p_token: token, p_date: dateKey,
      });
      return normalizeManagedSlots(data);
    },
    async cancel(reason: string): Promise<void> {
      await call("cancel_managed_appointment", {
        p_token: token, p_reason: reason.trim() || null,
      });
    },
    async slotsGroup(dateKey: string): Promise<ManagedSlot[]> {
      const data = await call<unknown>("get_managed_group_slots", {
        p_token: token, p_date: dateKey,
      });
      return normalizeManagedSlots(data);
    },
    async cancelGroup(
      appointmentIds: string[] | null, reason: string,
    ): Promise<void> {
      await call("cancel_managed_group", {
        p_token: token,
        p_appointment_ids: appointmentIds,
        p_reason: reason.trim() || null,
      });
    },
    async rescheduleGroup(startsAtIso: string): Promise<void> {
      await call("reschedule_managed_group", {
        p_token: token, p_starts_at: startsAtIso,
      });
    },
    async reschedule(startsAtIso: string): Promise<void> {
      await call("reschedule_managed_appointment", {
        p_token: token, p_starts_at: startsAtIso,
      });
    },
  };
}
export type ManageAdapter = ReturnType<typeof createManageAdapter>;

// --- Formatting helpers (salon timezone, both languages) ---

export function dayKeyInTz(iso: string, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(iso));
}
export const todayKeyInTz = (tz: string) => dayKeyInTz(new Date().toISOString(), tz);

export function addDaysToKey(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function dayLabelFromKey(key: string, lang: Lang, tz: string): string {
  const [y, m, d] = key.split("-").map(Number);
  // Noon UTC keeps the calendar day stable in every Saudi-adjacent zone.
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-SA" : "en-GB", {
    weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: tz,
  }).format(new Date(Date.UTC(y, m - 1, d, 12)));
}

export function timeLabel(iso: string, lang: Lang, tz: string): string {
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-SA" : "en-GB", {
    hour: "numeric", minute: "2-digit", timeZone: tz,
  }).format(new Date(iso));
}

export function moneyLabel(amount: number, currency: string, lang: Lang): string {
  try {
    return new Intl.NumberFormat(lang === "ar" ? "ar-SA" : "en-SA", {
      style: "currency", currency,
      minimumFractionDigits: amount % 1 ? 2 : 0,
      maximumFractionDigits: amount % 1 ? 2 : 0,
    }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}
