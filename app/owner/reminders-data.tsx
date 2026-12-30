"use client";

// Batch 4 studio data layer — due reminders, booking policies, and the
// per-appointment manage link. Isolated behind createRemindersAdapter()
// like the batch-3 appointments adapter; payloads are normalized with
// field aliases so merge-time naming differences do not break the UI.
// Nothing here sends anything automatically: reminders are a manual,
// one-tap WhatsApp action by staff, and the copy says so everywhere.
//
// BACKEND CONTRACT (batch-4 migration + lib/manage-link.mjs):
//   list_due_reminders(p_salon_id) -> due rows (smallest due offset per
//     appointment). Rows deliberately carry NO manage link (only the
//     token hash is stored): staff rotate the token, the fresh link
//     goes into the WhatsApp message, then mark it sent. Rotation
//     invalidates the client's previous link; the reminder carries
//     the new one.
//   mark_reminder_sent(p_salon_id, p_appointment_id, p_offset_hours)
//   rotate_appointment_manage_token(p_salon_id, p_appointment_id)
//     -> new token once; the old link stops working immediately
//   get_salon_client_policy(p_salon_id) /
//   update_salon_client_policy(p_salon_id, p_cancel_notice_hours,
//     p_reschedule_notice_hours, p_reminders_enabled,
//     p_reminder_offsets_hours, p_reminder_template)
//     (salon_client_policies table, RPC-only; template must contain
//     {manage_link}, unknown placeholders are rejected server-side).
// Link/template/WhatsApp helpers delegate to lib/manage-link.mjs.

import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingBackend } from "./appointments-data";
import {
  DEFAULT_CLIENT_POLICY, TEMPLATE_PLACEHOLDERS as LIB_PLACEHOLDERS,
  buildManageLink, buildWhatsAppUrl, isManageTokenShape,
  renderReminderTemplate as libRender, sanitizeTemplateValue,
  validateClientPolicy,
} from "@/lib/manage-link.mjs";

export { sanitizeTemplateValue };

export type Lang = "ar" | "en";

export class RemindersUnavailableError extends Error {
  feature: string;
  constructor(feature: string) {
    super("FEATURE_UNAVAILABLE:" + feature);
    this.feature = feature;
  }
}

export type DueReminder = {
  appointmentId: string;
  offsetHours: number;
  customerName: string;
  customerPhone: string | null;
  serviceNameAr: string | null;
  serviceNameEn: string | null;
  specialistName: string | null;
  startsAt: string;
  bookingCode: string | null;
  sentAt: string | null;
  /** Per-row template from list_due_reminders (salon's current text). */
  reminderTemplate: string | null;
};

export type BookingPolicies = {
  cancelNoticeHours: number;
  rescheduleNoticeHours: number;
  remindersEnabled: boolean;
  reminderOffsetsHours: number[];
  reminderTemplate: string;
};

export const DEFAULT_POLICIES: BookingPolicies = {
  cancelNoticeHours: DEFAULT_CLIENT_POLICY.cancel_notice_hours,
  rescheduleNoticeHours: DEFAULT_CLIENT_POLICY.reschedule_notice_hours,
  remindersEnabled: DEFAULT_CLIENT_POLICY.reminders_enabled,
  reminderOffsetsHours: [...DEFAULT_CLIENT_POLICY.reminder_offsets_hours],
  reminderTemplate: DEFAULT_CLIENT_POLICY.reminder_template,
};

export const TEMPLATE_PLACEHOLDERS = LIB_PLACEHOLDERS.map((name) => `{${name}}`);

// --- Normalization -----------------------------------------------------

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

export function normalizeDueReminders(data: unknown): DueReminder[] {
  const rows = Array.isArray(data) ? data
    : Array.isArray(asRow(data)?.reminders) ? (asRow(data)!.reminders as unknown[])
    : [];
  const out: DueReminder[] = [];
  for (const item of rows) {
    const row = asRow(item);
    if (!row) continue;
    const appointmentId = str(row, "appointment_id", "id");
    const startsAt = str(row, "starts_at", "appointment_starts_at");
    if (!appointmentId || !startsAt) continue;
    const namesAr = Array.isArray(row.service_names_ar)
      ? (row.service_names_ar as unknown[]).filter((v): v is string => typeof v === "string" && !!v.trim())
      : [];
    const namesEn = Array.isArray(row.service_names_en)
      ? (row.service_names_en as unknown[]).filter((v): v is string => typeof v === "string" && !!v.trim())
      : [];
    out.push({
      appointmentId,
      offsetHours: num(row, "offset_hours", "reminder_offset_hours", "hours_before") ?? 24,
      customerName: str(row, "customer_name", "client_name") || "—",
      customerPhone: str(row, "customer_phone", "client_phone", "phone"),
      serviceNameAr: namesAr.length ? namesAr.join("، ")
        : str(row, "service_name_ar_snapshot", "service_name_ar", "service_name", "service"),
      serviceNameEn: namesEn.length ? namesEn.join(", ")
        : str(row, "service_name_en_snapshot", "service_name_en"),
      specialistName: str(row, "barber_name", "specialist_name"),
      startsAt,
      bookingCode: str(row, "booking_code"),
      // No manage link/token is ever read from a due-reminder row:
      // only the hash is stored server-side, so any such field would
      // be foreign data. The link comes from rotation, built locally.
      sentAt: str(row, "reminder_sent_at", "sent_at", "marked_sent_at"),
      reminderTemplate: str(row, "reminder_template"),
    });
  }
  return out.sort((a, b) =>
    a.startsAt.localeCompare(b.startsAt) || b.offsetHours - a.offsetHours);
}

export function normalizePolicies(row: unknown): BookingPolicies {
  const r = asRow(row) || {};
  const offsetsRaw = r.reminder_offsets_hours;
  const offsets = Array.isArray(offsetsRaw)
    ? offsetsRaw.map(Number).filter((n) => Number.isFinite(n) && n > 0)
    : typeof offsetsRaw === "string"
      ? offsetsRaw.replace(/[{}]/g, "").split(",").map(Number)
          .filter((n) => Number.isFinite(n) && n > 0)
      : [];
  return {
    cancelNoticeHours: num(r, "cancel_notice_hours") ?? DEFAULT_POLICIES.cancelNoticeHours,
    rescheduleNoticeHours: num(r, "reschedule_notice_hours") ?? DEFAULT_POLICIES.rescheduleNoticeHours,
    remindersEnabled: typeof r.reminders_enabled === "boolean"
      ? r.reminders_enabled : DEFAULT_POLICIES.remindersEnabled,
    reminderOffsetsHours: offsets.length ? [...new Set(offsets)].sort((a, b) => b - a)
      : [...DEFAULT_POLICIES.reminderOffsetsHours],
    reminderTemplate: str(r, "reminder_template") || DEFAULT_POLICIES.reminderTemplate,
  };
}

// --- Message / link helpers (merge: swap for lib/manage-link.mjs) -----

export function buildManageUrl(token: string, origin?: string): string | null {
  const base = origin || (typeof window !== "undefined" ? window.location.origin : "");
  return buildManageLink(base, token);
}

export function renderReminderTemplate(
  template: string,
  values: {
    clientName: string; salonName: string; service: string;
    date: string; time: string; manageLink: string;
  },
): string {
  return libRender(template, {
    client_name: values.clientName,
    salon_name: values.salonName,
    service: values.service,
    date: values.date,
    time: values.time,
    manage_link: values.manageLink,
    // Pin the link to our own origin: a foreign-host /booking/ link
    // renders as empty instead of reaching the client.
    expected_origin:
      typeof window !== "undefined" ? window.location.origin : undefined,
  });
}

export function normalizeWhatsappNumber(phone: string | null | undefined): string | null {
  const digits = (phone || "").replace(/\D/g, "");
  if (!digits || digits.includes("•")) return null;
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("0")) return "966" + digits.slice(1);
  if (/^5\d{8}$/.test(digits)) return "966" + digits;
  return digits;
}

export function whatsappUrl(phone: string | null | undefined, text: string): string | null {
  if ((phone || "").includes("•")) return null; // masked specialist phone
  return buildWhatsAppUrl(phone || "", text);
}

// --- Adapter -----------------------------------------------------------

export function createRemindersAdapter(db: SupabaseClient, salonId: string) {
  return {
    /** Due + recently-sent reminders. Throws RemindersUnavailableError
     *  until the batch-4 migration is applied. */
    async listDue(): Promise<DueReminder[]> {
      const { data, error } = await db.rpc("list_due_reminders", {
        p_salon_id: salonId,
      });
      if (error) {
        if (isMissingBackend(error)) throw new RemindersUnavailableError("reminders");
        throw error;
      }
      return normalizeDueReminders(data);
    },

    async markSent(appointmentId: string, offsetHours: number): Promise<void> {
      const { error } = await db.rpc("mark_reminder_sent", {
        p_salon_id: salonId,
        p_appointment_id: appointmentId,
        p_offset_hours: offsetHours,
      });
      if (error) {
        if (isMissingBackend(error)) throw new RemindersUnavailableError("reminders");
        throw error;
      }
    },

    /** Policies are RPC-only (salon_client_policies). A missing RPC =
     *  migration not applied yet; defaults are shown, nothing saved. */
    async getPolicies(): Promise<BookingPolicies> {
      const { data, error } = await db.rpc("get_salon_client_policy", {
        p_salon_id: salonId,
      });
      if (error) {
        if (isMissingBackend(error)) throw new RemindersUnavailableError("policies");
        throw error;
      }
      const row = Array.isArray(data) ? data[0] : data;
      return normalizePolicies(row);
    },

    async savePolicies(p: BookingPolicies): Promise<void> {
      const { error } = await db.rpc("update_salon_client_policy", {
        p_salon_id: salonId,
        p_cancel_notice_hours: p.cancelNoticeHours,
        p_reschedule_notice_hours: p.rescheduleNoticeHours,
        p_reminders_enabled: p.remindersEnabled,
        p_reminder_offsets_hours: p.reminderOffsetsHours,
        p_reminder_template: p.reminderTemplate,
      });
      if (error) {
        if (isMissingBackend(error)) throw new RemindersUnavailableError("policies");
        throw error;
      }
    },

    /** H6: issue a SEPARATE reminder manage link. The client's
     *  original link keeps working; only a previous reminder link is
     *  replaced. Returns the full link to embed in the reminder. */
    async issueReminderLink(appointmentId: string): Promise<string> {
      const { data, error } = await db.rpc("issue_reminder_manage_token", {
        p_salon_id: salonId,
        p_appointment_id: appointmentId,
      });
      if (error) {
        if (isMissingBackend(error)) throw new RemindersUnavailableError("manage-link");
        throw error;
      }
      const row = asRow(data) || (Array.isArray(data) ? asRow(data[0]) : null);
      const token = row && isManageTokenShape(row.manage_token)
        ? (row.manage_token as string) : null;
      const link = token ? buildManageUrl(token) : null;
      if (link) return link;
      throw new Error("REMINDER_LINK_EMPTY_RESPONSE");
    },

    /** Rotate (or first-issue) the manage token. Returns the full link
     *  to copy/share; the previous link stops working immediately. */
    async rotateManageLink(appointmentId: string): Promise<string> {
      const { data, error } = await db.rpc("rotate_appointment_manage_token", {
        p_salon_id: salonId,
        p_appointment_id: appointmentId,
      });
      if (error) {
        if (isMissingBackend(error)) throw new RemindersUnavailableError("manage-link");
        throw error;
      }
      // Strict contract: exactly { manage_token } with a well-shaped
      // token; the link is built locally on our origin. No URL or
      // alias fields are trusted from the response.
      const row = asRow(data) || (Array.isArray(data) ? asRow(data[0]) : null);
      const token = row && isManageTokenShape(row.manage_token)
        ? (row.manage_token as string) : null;
      const link = token ? buildManageUrl(token) : null;
      if (link) return link;
      throw new Error("ROTATE_EMPTY_RESPONSE");
    },
  };
}
export type RemindersAdapter = ReturnType<typeof createRemindersAdapter>;

/** Client-side mirror of the server policy validation (template must
 *  contain {manage_link}, bounds, distinct offsets). Returns error
 *  codes from lib/manage-link.mjs; empty = valid. */
export function validatePolicies(p: BookingPolicies): string[] {
  return validateClientPolicy({
    cancel_notice_hours: p.cancelNoticeHours,
    reschedule_notice_hours: p.rescheduleNoticeHours,
    reminder_offsets_hours: p.reminderOffsetsHours,
    reminder_template: p.reminderTemplate,
  });
}
