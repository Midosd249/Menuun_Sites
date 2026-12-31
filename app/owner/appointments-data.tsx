// Batch 3 appointments — data layer (isolated for backend merge).
//
// The UI talks ONLY to createAppointmentsAdapter(). The backend teammate
// owns lib/appointments* + migrations; when their RPCs land, this adapter
// picks them up with no UI change. Until then every method degrades
// honestly to what the live schema already allows, and says so via
// `degraded` codes the UI turns into a clear Arabic/English message —
// never a fake success.
//
// BACKEND CONTRACT (aligned 2026-12-30 with the backend teammate's
// migration 20270101090000_batch3_appointments.sql; every call falls
// back honestly when the migration is not applied yet):
//   list_appointments(p_salon_id, p_from, p_to, p_statuses text[],
//     p_barber_id, p_search, p_include_archived, p_sort, p_limit,
//     p_cursor_starts_at, p_cursor_id) -> rows + total_count
//     (search = name / booking_code / phone digits; specialist rows are
//     scoped + phone-masked server-side)
//   get_appointment_detail(p_salon_id, p_appointment_id) -> summary jsonb
//     (internal_note, cancellation_reason, booking_code, payment block
//     for non-specialists) + list_appointment_events(...) -> event rows
//   set_appointment_status(p_salon_id, p_appointment_id, p_status,
//     p_reason) — cancellation reason is REQUIRED by the backend
//   reschedule_appointment(p_salon_id, p_appointment_id, p_new_starts_at,
//     p_new_barber_id, p_allow_outside_hours) — conflict raises
//     APPOINTMENT_CONFLICT; alternatives are computed client-side
//   assign_appointment_barber(p_salon_id, p_appointment_id, p_barber_id,
//     p_clear) for specialist-only changes
//   set_appointment_internal_note(p_salon_id, p_appointment_id,
//     p_internal_note)
//   create_manual_appointment(p_salon_id, p_service_ids uuid[],
//     p_barber_id, p_customer_name, p_customer_phone, p_starts_at,
//     p_customer_note, p_internal_note, p_source 'phone'|'walk_in',
//     p_status, p_allow_outside_hours)
//   archive_finished_appointments(p_salon_id, p_older_than_days)
// Availability pre-checks are local (loaded day rows); the database
// exclusion constraint remains the final arbiter.
// Payment stays on the existing get_appointment_payments /
// record_appointment_payment RPCs; no direct payment-column writes.

import type { SupabaseClient } from "@supabase/supabase-js";

export type Lang = "ar" | "en";
export type ApptStatus =
  | "pending" | "confirmed" | "reschedule_requested"
  | "completed" | "cancelled" | "no_show";
export type DisplayStatus = ApptStatus | "expired";

export type AppointmentRow = {
  id: string;
  salon_id?: string;
  service_id?: string | null;
  barber_id: string | null;
  customer_name: string;
  customer_phone: string;
  customer_note?: string | null;
  starts_at: string;
  ends_at?: string | null;
  status: string;
  service_name_ar_snapshot: string | null;
  service_name_en_snapshot: string | null;
  price_sar_snapshot: number | null;
  duration_minutes_snapshot?: number | null;
  source?: string | null;
  created_at?: string;
  updated_at?: string;
  // Batch 3 columns (present only after the backend migration).
  booking_code?: string | null;
  phone_masked?: boolean;
  internal_note?: string | null;
  cancellation_reason?: string | null;
  cancellation_reason_client?: string | null;
  archived_at?: string | null;
  // Guarded manual deposit (readiness close).
  deposit_status?: string | null;
  deposit_amount_sar?: number | null;
  deposit_deadline?: string | null;
  deposit_decided_at?: string | null;
  // Group booking (fixes-group migration; absent before it).
  group_id?: string | null;
  group_position?: number | null;
  participant_label?: string | null;
};

export type AppointmentEvent = {
  id: string;
  event_kind?: string | null;
  from_status: string | null;
  to_status: string;
  reason: string | null;
  created_at: string;
  actor_label?: string | null;
  actor_role?: string | null;
};

export type Specialist = {
  id: string;
  display_name: string;
  display_name_en: string | null;
  is_active: boolean;
  sort_order?: number;
};

export type ServiceOption = {
  id: string;
  name_ar: string;
  name_en: string | null;
  price_sar: number;
  duration_minutes: number;
  is_active: boolean;
};

export type BusinessHour = {
  weekday: number;
  opens_at: string | null;
  closes_at: string | null;
  is_closed: boolean;
};

export type DegradedCode =
  | "list-fallback"        // RPC missing: direct table read (still paginated)
  | "events-unavailable"   // event log could not be read
  | "reason-not-saved"     // cancel/no-show reason has nowhere to go yet
  | "notes-unavailable"    // internal notes column/RPC not live yet
  | "manual-create-unavailable" // insert is revoked; needs the RPC
  | "availability-local"   // conflict check ran on loaded rows only
  | "payment-unavailable" // record_appointment_payment not live yet
  | "archive-unavailable" // archive_finished_appointments not live yet
  | "client-reason-not-saved"; // terminal-link migration not live yet

export type AdapterResult<T> = { data: T; degraded?: DegradedCode };

export class ApptConflictError extends Error {
  alternatives: string[];
  constructor(alternatives: string[]) {
    super("APPOINTMENT_CONFLICT");
    this.alternatives = alternatives;
  }
}
export class ApptUnavailableError extends Error {
  feature: DegradedCode;
  constructor(feature: DegradedCode) {
    super("FEATURE_UNAVAILABLE:" + feature);
    this.feature = feature;
  }
}

export function isMissingBackend(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "PGRST202" || error.code === "PGRST205" ||
    error.code === "42P01" || error.code === "42883" || error.code === "42703" ||
    /does not exist|schema cache|Could not find the (table|function|column)/i.test(error.message || "");
}
const isConflictDbError = (error: { code?: string; message?: string } | null | undefined) =>
  !!error && (error.code === "23P01" || /APPOINTMENT_CONFLICT|exclusion constraint|overlap/i.test(error.message || ""));

// --- Status / labels -------------------------------------------------------

export const STATUS_LABELS: Record<string, { ar: string; en: string }> = {
  pending: { ar: "بانتظار التأكيد", en: "Pending confirmation" },
  expired: { ar: "منتهي (لم يُؤكَّد)", en: "Expired (unconfirmed)" },
  confirmed: { ar: "مؤكد", en: "Confirmed" },
  reschedule_requested: { ar: "طلب إعادة جدولة", en: "Reschedule requested" },
  completed: { ar: "مكتمل", en: "Completed" },
  cancelled: { ar: "ملغي", en: "Cancelled" },
  no_show: { ar: "لم تحضر", en: "No-show" },
};

export const isExpiredPending = (a: AppointmentRow, now = Date.now()) =>
  a.status === "pending" &&
  (new Date(a.starts_at).getTime() <= now ||
    (a.created_at ? new Date(a.created_at).getTime() < now - 24 * 3600 * 1000 : false));

export const displayStatus = (a: AppointmentRow): DisplayStatus =>
  isExpiredPending(a) ? "expired" : (a.status as DisplayStatus);

export const ACTIVE_STATUSES = ["pending", "confirmed", "reschedule_requested"];
export const FINISHED_STATUSES = ["completed", "cancelled", "no_show"];

/** Human booking code; derived from the id until the backend column lands. */
export function bookingCode(a: AppointmentRow): string {
  if (a.booking_code) return a.booking_code;
  return "M-" + a.id.replace(/-/g, "").slice(0, 6).toUpperCase();
}

export function durationOf(a: AppointmentRow): number {
  if (a.duration_minutes_snapshot) return a.duration_minutes_snapshot;
  if (a.ends_at) return Math.max(5, Math.round((Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60000));
  return 30;
}
export const endsAtOf = (a: AppointmentRow): string =>
  a.ends_at || new Date(Date.parse(a.starts_at) + durationOf(a) * 60000).toISOString();

// --- Timezone day math (salon timezone, phone-first calendar) --------------

export function dayKeyInTz(iso: string, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(iso));
}
export const todayKeyInTz = (tz: string) => dayKeyInTz(new Date().toISOString(), tz);

export function addDaysToKey(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}
/** 0=Sunday … 6=Saturday for a YYYY-MM-DD key (calendar math, tz-free). */
export function weekdayOfKey(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
/** Sunday-first week containing the anchor day (Saudi working week). */
export function weekKeys(anchorKey: string): string[] {
  const start = addDaysToKey(anchorKey, -weekdayOfKey(anchorKey));
  return Array.from({ length: 7 }, (_, i) => addDaysToKey(start, i));
}

/** UTC instant for a wall-clock time ("HH:MM") on a day key in tz. */
export function zonedTimeToUtc(key: string, hhmm: string, tz: string): string {
  const [y, m, d] = key.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  let guess = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 2; i++) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(new Date(guess));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
    guess += Date.UTC(y, m - 1, d, hh, mm) - asUtc;
  }
  return new Date(guess).toISOString();
}
export const dayRangeUtc = (key: string, tz: string) => ({
  fromIso: zonedTimeToUtc(key, "00:00", tz),
  toIso: zonedTimeToUtc(addDaysToKey(key, 1), "00:00", tz),
});
export function minutesInTz(iso: string, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit",
  }).formatToParts(new Date(iso));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
  return get("hour") * 60 + get("minute");
}
export const hhmm = (minutes: number) =>
  String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");

// --- Conflict logic (mirrors the DB exclusion constraint) ------------------

export function findConflict(
  rows: AppointmentRow[], barberId: string | null,
  startsAtIso: string, durationMinutes: number, excludeId?: string,
): AppointmentRow | null {
  if (!barberId) return null;
  const start = Date.parse(startsAtIso);
  const end = start + durationMinutes * 60000;
  return rows.find((a) =>
    a.id !== excludeId && a.barber_id === barberId &&
    ACTIVE_STATUSES.includes(a.status) && !isExpiredPending(a) &&
    Date.parse(a.starts_at) < end && start < Date.parse(endsAtOf(a))) || null;
}

/** Nearest free start times on the same salon day, 15-minute steps. */
export function suggestAlternatives(
  rows: AppointmentRow[], barberId: string | null, desiredIso: string,
  durationMinutes: number,
  opts: { tz: string; openMinutes?: number; closeMinutes?: number; excludeId?: string; count?: number },
): string[] {
  const count = opts.count ?? 4;
  const open = opts.openMinutes ?? 9 * 60;
  const close = opts.closeMinutes ?? 22 * 60;
  const key = dayKeyInTz(desiredIso, opts.tz);
  const desired = minutesInTz(desiredIso, opts.tz);
  const candidates: number[] = [];
  for (let m = open; m + durationMinutes <= close; m += 15) candidates.push(m);
  candidates.sort((x, y) => Math.abs(x - desired) - Math.abs(y - desired) || x - y);
  const out: string[] = [];
  for (const m of candidates) {
    if (m === desired) continue;
    const iso = zonedTimeToUtc(key, hhmm(m), opts.tz);
    if (Date.parse(iso) < Date.now() - 60000) continue;
    if (!findConflict(rows, barberId, iso, durationMinutes, opts.excludeId)) out.push(iso);
    if (out.length >= count) break;
  }
  return out.sort();
}

export function matchesSearch(a: AppointmentRow, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const digits = q.replace(/\D/g, "");
  return a.customer_name.toLowerCase().includes(q) ||
    bookingCode(a).toLowerCase().includes(q) ||
    (digits.length >= 3 && a.customer_phone.replace(/\D/g, "").includes(digits));
}

/**
 * Archive = view partition only. Finished appointments whose start has
 * passed leave the daily list for the archive section; nothing is
 * deleted or mutated.
 */
export function partitionArchive(rows: AppointmentRow[], now = Date.now()) {
  const current: AppointmentRow[] = [];
  const archived: AppointmentRow[] = [];
  for (const a of rows) {
    const finished = FINISHED_STATUSES.includes(a.status) || isExpiredPending(a, now);
    if (finished && Date.parse(a.starts_at) < now) archived.push(a);
    else current.push(a);
  }
  return { current, archived };
}

// --- Formatting ------------------------------------------------------------

export const money = (n: number, lang: Lang) =>
  new Intl.NumberFormat(lang === "ar" ? "ar-SA" : "en-SA", {
    style: "currency", currency: "SAR", minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(n || 0);

export const timeLabel = (iso: string, lang: Lang, tz: string) =>
  new Intl.DateTimeFormat(lang === "ar" ? "ar-SA" : "en-GB", {
    hour: "numeric", minute: "2-digit", timeZone: tz,
  }).format(new Date(iso));

export const dayLabel = (key: string, lang: Lang, tz: string, style: "long" | "short" = "long") =>
  new Intl.DateTimeFormat(lang === "ar" ? "ar-SA" : "en-GB", style === "long"
    ? { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: tz }
    : { weekday: "short", day: "numeric", month: "short", timeZone: tz },
  ).format(new Date(zonedTimeToUtc(key, "12:00", tz)));

// --- Adapter ---------------------------------------------------------------

export type ListQuery = {
  status?: string | null;        // DisplayStatus | 'all'
  barberId?: string | null;
  search?: string;
  fromIso?: string | null;
  toIso?: string | null;
  cursor?: string | null;        // opaque (RPC) / offset (fallback)
  limit?: number;
};
export type PageResult = {
  rows: AppointmentRow[];
  hasMore: boolean;
  nextCursor: string | null;
  degraded?: DegradedCode;
};

const EXTENDED_COLUMNS =
  "id,salon_id,service_id,barber_id,customer_name,customer_phone,customer_note,starts_at,ends_at,status,service_name_ar_snapshot,service_name_en_snapshot,price_sar_snapshot,duration_minutes_snapshot,source,created_at,updated_at,booking_code,internal_note,cancellation_reason,archived_at,deposit_status,deposit_amount_sar,deposit_deadline,deposit_decided_at,group_id,group_position,participant_label";
const LEGACY_COLUMNS =
  "id,salon_id,service_id,barber_id,customer_name,customer_phone,customer_note,starts_at,ends_at,status,service_name_ar_snapshot,service_name_en_snapshot,price_sar_snapshot,duration_minutes_snapshot,source,created_at,updated_at";
// After the batch-3 migration customer_phone is RPC-only (specialist
// masking cannot be bypassed by a direct read), so the direct-read
// fallback retries without it on a permission error.
const stripPhone = (columns: string) => columns.replace("customer_phone,", "");
const isPermissionError = (error: { code?: string; message?: string } | null | undefined) =>
  !!error && (error.code === "42501" || /permission denied/i.test(error.message || ""));

export function createAppointmentsAdapter(db: SupabaseClient, salonId: string, role?: string) {
  // Outside-hours override is owner/manager only in the database;
  // reception books inside working hours (conflict error otherwise).
  const allowOutsideHours = role === "owner" || role === "manager";
  let extendedAvailable: boolean | null = null;

  async function selectRows(build: (columns: string) => PromiseLike<{ data: unknown; error: any }>) {
    if (extendedAvailable !== false) {
      const res = await build(EXTENDED_COLUMNS);
      if (!res.error) { extendedAvailable = true; return res; }
      if (isPermissionError(res.error)) {
        const noPhone = await build(stripPhone(EXTENDED_COLUMNS));
        if (!noPhone.error) { extendedAvailable = true; return noPhone; }
        if (!isMissingBackend(noPhone.error)) return noPhone;
      } else if (!isMissingBackend(res.error)) return res;
      extendedAvailable = false;
    }
    const legacy = await build(LEGACY_COLUMNS);
    if (legacy.error && isPermissionError(legacy.error)) {
      return build(stripPhone(LEGACY_COLUMNS));
    }
    return legacy;
  }

  async function listPage(query: ListQuery): Promise<PageResult> {
    const limit = Math.min(Math.max(query.limit ?? 30, 1), 100);
    const [cursorStartsAt, cursorId] = (query.cursor || "").split("|");
    const rpc = await db.rpc("list_appointments", {
      p_salon_id: salonId,
      p_from: query.fromIso ?? null,
      p_to: query.toIso ?? null,
      p_statuses: query.status && query.status !== "all"
        ? [query.status === "expired" ? "pending" : query.status] : null,
      p_barber_id: query.barberId ?? null,
      p_search: query.search?.trim() || null,
      p_include_archived: true,
      p_sort: "asc",
      p_limit: limit,
      p_cursor_starts_at: cursorStartsAt || null,
      p_cursor_id: cursorId || null,
    });
    if (!rpc.error && Array.isArray(rpc.data)) {
      let rows = rpc.data as AppointmentRow[];
      if (query.status === "expired") rows = rows.filter((a) => isExpiredPending(a));
      const last = rows[rows.length - 1];
      const hasMore = rows.length === limit;
      return {
        rows, hasMore,
        nextCursor: hasMore && last ? `${last.starts_at}|${last.id}` : null,
      };
    }
    if (rpc.error && !isMissingBackend(rpc.error)) throw rpc.error;

    // Fallback: direct read, offset cursor, still paginated (no fixed cap).
    const offset = Number(query.cursor || 0) || 0;
    const search = (query.search || "").trim();
    const res = await selectRows((columns) => {
      let q = db.from("appointments").select(columns)
        .eq("salon_id", salonId)
        .order("starts_at", { ascending: true }).order("id", { ascending: true })
        .range(offset, offset + limit); // one extra row detects hasMore
      if (query.fromIso) q = q.gte("starts_at", query.fromIso);
      if (query.toIso) q = q.lt("starts_at", query.toIso);
      if (query.barberId) q = q.eq("barber_id", query.barberId);
      if (query.status === "expired") {
        q = q.eq("status", "pending").lt("starts_at", new Date().toISOString());
      } else if (query.status && query.status !== "all") {
        q = q.eq("status", query.status);
      }
      if (search) {
        const safe = search.replace(/[%_,()]/g, " ").trim();
        if (safe) {
          const codeClause = columns.includes("booking_code") ? `,booking_code.ilike.%${safe}%` : "";
          const phoneClause = columns.includes("customer_phone") ? `,customer_phone.ilike.%${safe}%` : "";
          q = q.or(`customer_name.ilike.%${safe}%${phoneClause}${codeClause}`);
        }
      }
      return q;
    });
    if (res.error) throw res.error;
    let rows = (res.data || []) as AppointmentRow[];
    // Derived booking codes are searchable client-side until the column lands.
    if (search && extendedAvailable === false) {
      rows = rows.filter((a) => matchesSearch(a, search));
    }
    const hasMore = rows.length > limit;
    return {
      rows: rows.slice(0, limit),
      hasMore,
      nextCursor: hasMore ? String(offset + limit) : null,
      degraded: "list-fallback",
    };
  }

  /** Calendar range load: pages through listPage, never silently truncates. */
  async function listRange(fromIso: string, toIso: string, barberId?: string | null) {
    const rows: AppointmentRow[] = [];
    let cursor: string | null = null;
    let degraded: DegradedCode | undefined;
    for (let page = 0; page < 40; page++) {
      const res = await listPage({ fromIso, toIso, barberId, cursor, limit: 100 });
      rows.push(...res.rows);
      degraded = degraded || res.degraded;
      if (!res.hasMore || !res.nextCursor) return { rows, degraded, truncated: false };
      cursor = res.nextCursor;
    }
    return { rows, degraded, truncated: true };
  }

  async function detail(id: string): Promise<AdapterResult<{ appointment: AppointmentRow; events: AppointmentEvent[] }>> {
    const rpc = await db.rpc("get_appointment_detail", {
      p_salon_id: salonId, p_appointment_id: id,
    });
    if (!rpc.error && rpc.data) {
      const appointment = rpc.data as AppointmentRow;
      const eventsRes = await db.rpc("list_appointment_events", {
        p_salon_id: salonId, p_appointment_id: id,
      });
      return {
        data: {
          appointment,
          events: eventsRes.error ? [] : ((eventsRes.data || []) as AppointmentEvent[]),
        },
        degraded: eventsRes.error ? "events-unavailable" : undefined,
      };
    }
    if (rpc.error && !isMissingBackend(rpc.error)) throw rpc.error;
    const rowRes = await selectRows((columns) =>
      db.from("appointments").select(columns).eq("salon_id", salonId).eq("id", id).maybeSingle());
    if (rowRes.error) throw rowRes.error;
    if (!rowRes.data) throw new Error("APPOINTMENT_NOT_FOUND");
    const eventsRes = await db.from("appointment_events")
      .select("id,from_status,to_status,reason,created_at")
      .eq("salon_id", salonId).eq("appointment_id", id)
      .order("created_at", { ascending: false }).limit(50);
    return {
      data: {
        appointment: rowRes.data as AppointmentRow,
        events: eventsRes.error ? [] : ((eventsRes.data || []) as AppointmentEvent[]),
      },
      degraded: eventsRes.error ? "events-unavailable" : undefined,
    };
  }

  async function transitionGroup(groupId: string, status: ApptStatus) {
    // Confirm the whole group at once from the alert popup, through
    // the same status RPC per child (role checks + notifications).
    // The deposit guard still blocks confirming while a group
    // deposit is awaiting its one-tap decision.
    const { data, error } = await db.from("appointments")
      .select("id")
      .eq("salon_id", salonId).eq("group_id", groupId)
      .in("status", ["pending", "reschedule_requested"])
      .order("group_position");
    if (error) throw error;
    if (!data?.length) throw new Error("APPOINTMENT_NOT_FOUND");
    for (const row of data as Array<{ id: string }>) {
      await transition(row.id, status);
    }
    return data.length;
  }

  async function transition(
    id: string, toStatus: ApptStatus, reason?: string, clientReason?: string | null,
  ): Promise<AdapterResult<AppointmentRow | null>> {
    const rpc = await db.rpc("set_appointment_status", {
      p_salon_id: salonId, p_appointment_id: id,
      p_status: toStatus, p_reason: reason?.trim() || null,
      p_client_reason: clientReason?.trim() || null,
    });
    if (!rpc.error) return { data: (rpc.data as AppointmentRow) || null };
    // Pre-migration backend has no p_client_reason: retry the old
    // signature so cancellation still works, and say honestly that
    // the client-visible wording was not saved yet.
    if (isMissingBackend(rpc.error)) {
      const legacy = await db.rpc("set_appointment_status", {
        p_salon_id: salonId, p_appointment_id: id,
        p_status: toStatus, p_reason: reason?.trim() || null,
      });
      if (!legacy.error) {
        return { data: (legacy.data as AppointmentRow) || null, degraded: clientReason?.trim() ? "client-reason-not-saved" : undefined };
      }
      if (!isMissingBackend(legacy.error)) throw legacy.error;
    }
    if (!isMissingBackend(rpc.error)) throw rpc.error;
    const { data, error } = await db.from("appointments").update({ status: toStatus })
      .eq("id", id).eq("salon_id", salonId).select("id,status").maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("APPOINTMENT_NOT_FOUND");
    return { data: null, degraded: reason?.trim() ? "reason-not-saved" : undefined };
  }

  /** One-tap deposit decision: confirm receipt or reject the hold. */
  async function decideDeposit(
    id: string, confirm: boolean,
  ): Promise<AdapterResult<AppointmentRow | null>> {
    const rpc = await db.rpc("decide_appointment_deposit", {
      p_salon_id: salonId, p_appointment_id: id, p_confirm: confirm,
    });
    if (!rpc.error) return { data: (rpc.data as AppointmentRow) || null };
    throw rpc.error;
  }

  async function checkAvailability(input: {
    barberId: string | null; startsAtIso: string; durationMinutes: number;
    excludeId?: string; dayRows: AppointmentRow[]; tz: string;
    openMinutes?: number; closeMinutes?: number;
  }): Promise<AdapterResult<{ available: boolean; alternatives: string[] }>> {
    // No availability RPC in the backend contract: local check on the
    // loaded day rows; the DB exclusion constraint decides on write.
    const conflict = findConflict(input.dayRows, input.barberId, input.startsAtIso, input.durationMinutes, input.excludeId);
    return {
      data: {
        available: !conflict,
        alternatives: conflict
          ? suggestAlternatives(input.dayRows, input.barberId, input.startsAtIso, input.durationMinutes, {
              tz: input.tz, openMinutes: input.openMinutes,
              closeMinutes: input.closeMinutes, excludeId: input.excludeId,
            })
          : [],
      },
      degraded: "availability-local",
    };
  }

  /** Reschedule and/or reassign specialist (same conflict rules). */
  async function reschedule(input: {
    appointment: AppointmentRow; startsAtIso: string; barberId: string | null;
    dayRows: AppointmentRow[]; tz: string; openMinutes?: number; closeMinutes?: number;
  }): Promise<AdapterResult<AppointmentRow | null>> {
    const duration = durationOf(input.appointment);
    const specialistOnly = input.startsAtIso === input.appointment.starts_at &&
      input.barberId !== input.appointment.barber_id;
    const rpc = specialistOnly
      ? await db.rpc("assign_appointment_barber", {
          p_salon_id: salonId, p_appointment_id: input.appointment.id,
          p_barber_id: input.barberId, p_clear: input.barberId === null,
        })
      : await db.rpc("reschedule_appointment", {
          p_salon_id: salonId, p_appointment_id: input.appointment.id,
          p_new_starts_at: input.startsAtIso, p_new_barber_id: input.barberId,
          p_allow_outside_hours: allowOutsideHours,
        });
    if (!rpc.error) return { data: (rpc.data as AppointmentRow) || null };
    if (isConflictDbError(rpc.error)) {
      throw new ApptConflictError(suggestAlternatives(
        input.dayRows, input.barberId, input.startsAtIso, duration,
        { tz: input.tz, openMinutes: input.openMinutes, closeMinutes: input.closeMinutes, excludeId: input.appointment.id }));
    }
    if (!isMissingBackend(rpc.error)) throw rpc.error;

    const conflict = findConflict(input.dayRows, input.barberId, input.startsAtIso, duration, input.appointment.id);
    if (conflict) {
      throw new ApptConflictError(suggestAlternatives(
        input.dayRows, input.barberId, input.startsAtIso, duration,
        { tz: input.tz, openMinutes: input.openMinutes, closeMinutes: input.closeMinutes, excludeId: input.appointment.id }));
    }
    const { data, error } = await db.from("appointments").update({
      starts_at: input.startsAtIso,
      ends_at: new Date(Date.parse(input.startsAtIso) + duration * 60000).toISOString(),
      barber_id: input.barberId,
    }).eq("id", input.appointment.id).eq("salon_id", salonId).select("id").maybeSingle();
    if (error && isConflictDbError(error)) {
      throw new ApptConflictError(suggestAlternatives(
        input.dayRows, input.barberId, input.startsAtIso, duration,
        { tz: input.tz, openMinutes: input.openMinutes, closeMinutes: input.closeMinutes, excludeId: input.appointment.id }));
    }
    if (error) throw error;
    if (!data) throw new Error("APPOINTMENT_NOT_FOUND");
    return { data: null, degraded: "availability-local" };
  }

  async function saveInternalNotes(id: string, notes: string): Promise<AdapterResult<null>> {
    const rpc = await db.rpc("set_appointment_internal_note", {
      p_salon_id: salonId, p_appointment_id: id, p_internal_note: notes,
    });
    if (!rpc.error) return { data: null };
    if (!isMissingBackend(rpc.error)) throw rpc.error;
    // Never write internal notes into customer_note (customer-visible).
    throw new ApptUnavailableError("notes-unavailable");
  }

  async function createManual(input: {
    service: ServiceOption; barberId: string; startsAtIso: string;
    customerName: string; customerPhone: string;
    source: "phone" | "walk_in"; note?: string;
    dayRows: AppointmentRow[]; tz: string; openMinutes?: number; closeMinutes?: number;
  }): Promise<AdapterResult<AppointmentRow | null>> {
    // Local conflict pre-check gives the clear message even before the RPC.
    const conflict = findConflict(input.dayRows, input.barberId, input.startsAtIso, input.service.duration_minutes);
    if (conflict) {
      throw new ApptConflictError(suggestAlternatives(
        input.dayRows, input.barberId, input.startsAtIso, input.service.duration_minutes,
        { tz: input.tz, openMinutes: input.openMinutes, closeMinutes: input.closeMinutes }));
    }
    const rpc = await db.rpc("create_manual_appointment", {
      p_salon_id: salonId, p_service_ids: [input.service.id],
      p_barber_id: input.barberId, p_customer_name: input.customerName,
      p_customer_phone: input.customerPhone, p_starts_at: input.startsAtIso,
      p_customer_note: input.note?.trim() || null, p_internal_note: null,
      p_source: input.source, p_status: "confirmed",
      p_allow_outside_hours: allowOutsideHours,
    });
    if (!rpc.error) return { data: (rpc.data as AppointmentRow) || null };
    if (rpc.error && isConflictDbError(rpc.error)) {
      throw new ApptConflictError(suggestAlternatives(
        input.dayRows, input.barberId, input.startsAtIso, input.service.duration_minutes,
        { tz: input.tz, openMinutes: input.openMinutes, closeMinutes: input.closeMinutes }));
    }
    if (rpc.error && !isMissingBackend(rpc.error)) throw rpc.error;
    // Direct insert is revoked for authenticated (batch 2 grants), so
    // manual creation honestly waits for the backend RPC.
    throw new ApptUnavailableError("manual-create-unavailable");
  }

  async function collectPayment(id: string, method: "cash" | "card" | "transfer", amount: number) {
    const { error } = await db.rpc("record_appointment_payment", {
      p_salon_id: salonId, p_appointment_id: id, p_is_paid: true,
      p_paid_amount_sar: amount, p_payment_method: method,
    });
    if (error) {
      if (isMissingBackend(error)) throw new ApptUnavailableError("payment-unavailable");
      throw error;
    }
  }

  /** Archive finished appointments older than N days (owner/manager in
   *  the database). Returns how many were archived; nothing is deleted. */
  async function archiveFinished(olderThanDays = 90): Promise<number> {
    const { data, error } = await db.rpc("archive_finished_appointments", {
      p_salon_id: salonId, p_older_than_days: olderThanDays,
    });
    if (error) {
      if (isMissingBackend(error)) throw new ApptUnavailableError("archive-unavailable");
      throw error;
    }
    return Number(data) || 0;
  }

  /** Realtime inserts/updates for in-studio alerts; caller also polls. */
  function subscribeAlerts(onChange: (row: AppointmentRow, eventType: string) => void): () => void {
    try {
      const channel = db.channel(`batch3-appointments-${salonId}`)
        .on("postgres_changes",
          { event: "*", schema: "public", table: "appointments", filter: `salon_id=eq.${salonId}` },
          (payload: any) => { if (payload.new) onChange(payload.new as AppointmentRow, payload.eventType); })
        .subscribe();
      return () => { void db.removeChannel(channel); };
    } catch {
      return () => {};
    }
  }

  return {
    listPage, listRange, detail, transition, transitionGroup, decideDeposit, checkAvailability,
    reschedule, saveInternalNotes, createManual, collectPayment, archiveFinished, subscribeAlerts,
  };
}
export type AppointmentsAdapter = ReturnType<typeof createAppointmentsAdapter>;
