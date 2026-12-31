"use client";

// Batch 3 — appointment detail sheet + manual creation sheet.
// Text buttons everywhere (no icon-only actions), phone-first bottom
// sheet, full Arabic RTL / English LTR copy.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ManageLinkSection } from "./reminders";
import {
  ApptConflictError, ApptUnavailableError, STATUS_LABELS, bookingCode, dayRangeUtc,
  dayKeyInTz, dayLabel, displayStatus, durationOf, findConflict, hhmm,
  isExpiredPending, minutesInTz, money, suggestAlternatives, timeLabel,
  todayKeyInTz, weekdayOfKey, zonedTimeToUtc,
  type AppointmentEvent, type AppointmentRow, type AppointmentsAdapter,
  type BusinessHour, type DegradedCode, type Lang, type ServiceOption,
  type Specialist,
} from "./appointments-data";

const copy = {
  ar: {
    close: "إغلاق", bookingCode: "رقم الحجز", customer: "العميلة", service: "الخدمة",
    specialist: "المختص/المختصة", unassigned: "غير مُسند", when: "الموعد", price: "السعر",
    duration: "المدة", minutes: "دقيقة", source: "المصدر", call: "اتصال", whatsapp: "واتساب",
    confirmAppointment: "تأكيد الموعد", completeAndCollect: "إكمال وتحصيل",
    depositAwaiting: "بانتظار عربون العميلة — حوّلت إلى الصالون مباشرة؟ أكّد الاستلام ليثبت الموعد، أو ارفض ليُلغى ويتحرر الوقت. ينتهي الحجز تلقائياً عند انتهاء المهلة.",
    depositConfirm: "تأكيد استلام العربون", depositReject: "رفض العربون وإلغاء الحجز",
    completeOnly: "إكمال دون تحصيل", complete: "إكمال الموعد", collect: "تحصيل المبلغ",
    cancelAppointment: "إلغاء الموعد", noShow: "لم تحضر", reschedule: "إعادة الجدولة",
    changeSpecialist: "تغيير المختص", internalNotes: "ملاحظات داخلية",
    internalNotesHint: "تظهر للفريق فقط، ولا تصل إلى العميلة.",
    saveNotes: "حفظ الملاحظات", eventHistory: "سجل الأحداث",
    cancellationReason: "سبب الإلغاء", reasonPlaceholder: "اكتب سبب الإلغاء (إلزامي)",
    showReasonToClient: "إظهار هذا السبب للعميل في صفحة موعدي",
    showReasonHint: "إن أوقفته يبقى السبب داخلياً للفريق فقط، ويرى العميل أن الصالون ألغى الموعد دون تفاصيل.",
    clientReasonNotSaved: "تم الإلغاء، لكن إظهار السبب للعميل ينتظر تحديث قاعدة البيانات.",
    confirmCancel: "تأكيد الإلغاء", keepAppointment: "إبقاء الموعد",
    confirmNoShow: "تأكيد: لم تحضر", back: "رجوع",
    newDate: "التاريخ الجديد", newTime: "الوقت الجديد", saveReschedule: "حفظ الموعد الجديد",
    saveSpecialist: "حفظ المختص", amount: "المبلغ (ر.س)", method: "طريقة الدفع",
    cash: "نقداً", card: "بطاقة", transfer: "تحويل", paid: "مدفوع",
    alternatives: "أوقات بديلة متاحة — اختر وقتاً:",
    conflict: "هذا الوقت محجوز لدى هذا المختص. اختر وقتاً آخر أو غيّر المختص.",
    checking: "جارٍ فحص التعارض…", available: "الوقت متاح لهذا المختص.",
    loading: "جارٍ تحميل تفاصيل الموعد…", eventsEmpty: "لا أحداث مسجلة بعد لهذا الموعد.",
    eventsUnavailable: "سجل الأحداث غير متاح حالياً — سيظهر بعد تفعيل تحديث الدفعة 3.",
    reasonNotSaved: "تم الإلغاء، لكن سبب الإلغاء لم يُحفظ بعد — حفظ السبب ينتظر تفعيل الدفعة 3.",
    notesUnavailable: "الملاحظات الداخلية غير مفعّلة بعد — تنتظر تحديث قاعدة بيانات الدفعة 3. لم يُحفظ شيء.",
    manualUnavailable: "إنشاء المواعيد اليدوية غير مفعّل بعد — ينتظر تحديث قاعدة بيانات الدفعة 3. لم يُنشأ أي موعد.",
    paymentUnavailable: "التحصيل غير مفعّل بعد في هذا الحساب.",
    paymentLoading: "جارٍ تحميل حالة الدفع…",
    done: "تم بنجاح.", error: "تعذر إكمال العملية. حاول مرة أخرى.",
    customerNote: "ملاحظة العميلة", closedDay: "الصالون مغلق في هذا اليوم حسب ساعات العمل — يمكنك الحجز استثناءً بصفتك الإدارة.",
    // manual create
    createTitle: "موعد يدوي جديد", phoneBooking: "حجز هاتفي", walkIn: "حضوري",
    customerName: "اسم العميلة", mobile: "رقم الجوال", date: "التاريخ", time: "الوقت",
    note: "ملاحظة (اختياري)", create: "إنشاء الموعد المؤكد",
    pickService: "اختر الخدمة", pickSpecialist: "اختر المختص/المختصة",
    nameRequired: "أدخل اسم العميلة (حرفان على الأقل).",
    phoneRequired: "أدخل رقم جوال صحيحاً (8 أرقام على الأقل).",
    serviceRequired: "اختر الخدمة والمختص والوقت أولاً.",
    sources: { public_web: "حجز من الموقع", owner_manual: "يدوي من الاستوديو", phone: "هاتفي", walk_in: "حضوري" } as Record<string, string>,
    eventKinds: { created: "إنشاء", status_changed: "تغيير حالة", rescheduled: "إعادة جدولة", reassigned: "تغيير مختص", note_updated: "تحديث ملاحظة", archived: "أرشفة", unarchived: "إلغاء أرشفة", manage_token_rotated: "تدوير رابط الإدارة — الرابط السابق توقف", reminder_sent: "تذكير مُرسل" } as Record<string, string>,
  },
  en: {
    close: "Close", bookingCode: "Booking code", customer: "Customer", service: "Service",
    specialist: "Specialist", unassigned: "Unassigned", when: "Appointment", price: "Price",
    duration: "Duration", minutes: "min", source: "Source", call: "Call", whatsapp: "WhatsApp",
    confirmAppointment: "Confirm appointment", completeAndCollect: "Complete & collect",
    depositAwaiting: "Awaiting the client deposit — transferred directly to the salon? Confirm receipt to lock the appointment, or reject to cancel and free the slot. The hold auto-cancels at the deadline.",
    depositConfirm: "Confirm deposit received", depositReject: "Reject deposit & cancel",
    completeOnly: "Complete without collecting", complete: "Complete appointment", collect: "Collect payment",
    cancelAppointment: "Cancel appointment", noShow: "No-show", reschedule: "Reschedule",
    changeSpecialist: "Change specialist", internalNotes: "Internal notes",
    internalNotesHint: "Visible to staff only, never sent to the customer.",
    saveNotes: "Save notes", eventHistory: "Event history",
    cancellationReason: "Cancellation reason", reasonPlaceholder: "Reason for cancelling (required)",
    showReasonToClient: "Show this reason to the client on their appointment page",
    showReasonHint: "If off, the reason stays internal to staff and the client only sees that the salon cancelled.",
    clientReasonNotSaved: "Cancelled, but showing the reason to the client awaits the database update.",
    confirmCancel: "Confirm cancellation", keepAppointment: "Keep appointment",
    confirmNoShow: "Confirm no-show", back: "Back",
    newDate: "New date", newTime: "New time", saveReschedule: "Save new time",
    saveSpecialist: "Save specialist", amount: "Amount (SAR)", method: "Payment method",
    cash: "Cash", card: "Card", transfer: "Transfer", paid: "Paid",
    alternatives: "Available alternative times — pick one:",
    conflict: "This time is already booked for this specialist. Pick another time or change the specialist.",
    checking: "Checking for conflicts…", available: "This time is available for this specialist.",
    loading: "Loading appointment details…", eventsEmpty: "No events recorded for this appointment yet.",
    eventsUnavailable: "Event history is not available yet — it appears after the batch 3 database update.",
    reasonNotSaved: "Cancelled, but the reason was not saved yet — saving reasons awaits the batch 3 update.",
    notesUnavailable: "Internal notes are not enabled yet — they await the batch 3 database update. Nothing was saved.",
    manualUnavailable: "Manual appointment creation is not enabled yet — it awaits the batch 3 database update. No appointment was created.",
    paymentUnavailable: "Collecting payment is not enabled on this account yet.",
    paymentLoading: "Loading payment status…",
    done: "Done.", error: "Could not complete the operation. Try again.",
    customerNote: "Customer note", closedDay: "The salon is closed this day per opening hours — as management you may still book an exception.",
    createTitle: "New manual appointment", phoneBooking: "Phone booking", walkIn: "Walk-in",
    customerName: "Customer name", mobile: "Mobile number", date: "Date", time: "Time",
    note: "Note (optional)", create: "Create confirmed appointment",
    pickService: "Choose a service", pickSpecialist: "Choose a specialist",
    nameRequired: "Enter the customer name (at least 2 characters).",
    phoneRequired: "Enter a valid mobile number (at least 8 digits).",
    serviceRequired: "Choose the service, specialist and time first.",
    sources: { public_web: "Website booking", owner_manual: "Manual (studio)", phone: "Phone", walk_in: "Walk-in" } as Record<string, string>,
    eventKinds: { created: "Created", status_changed: "Status change", rescheduled: "Rescheduled", reassigned: "Specialist changed", note_updated: "Note updated", archived: "Archived", unarchived: "Unarchived", manage_token_rotated: "Manage link rotated — previous link stopped", reminder_sent: "Reminder sent" } as Record<string, string>,
  },
} as const;
type Copy = (typeof copy)["ar"];

export function degradedMessage(code: DegradedCode | undefined, lang: Lang): string | null {
  if (!code) return null;
  const t = copy[lang];
  switch (code) {
    case "reason-not-saved": return t.reasonNotSaved;
    case "client-reason-not-saved": return t.clientReasonNotSaved;
    case "notes-unavailable": return t.notesUnavailable;
    case "manual-create-unavailable": return t.manualUnavailable;
    case "events-unavailable": return t.eventsUnavailable;
    case "payment-unavailable": return t.paymentUnavailable;
    case "archive-unavailable":
      return lang === "ar"
        ? "أرشفة المنتهية غير مفعّلة بعد — تُفعَّل مع ترحيل الدفعة 3. لم يتغير شيء."
        : "Archiving finished appointments is not enabled yet — it activates with the batch-3 migration. Nothing changed.";
    default: return null; // list/availability fallbacks are silent (results are real)
  }
}

function Sheet({ title, lang, onClose, children }: {
  title: string; lang: Lang; onClose: () => void; children: ReactNode;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="owner-dialog-overlay" onClick={onClose}>
      <div className="owner-dialog appt-sheet" role="dialog" aria-modal="true" aria-label={title}
        onClick={(e) => e.stopPropagation()}>
        <div className="owner-dialog-head">
          <h2>{title}</h2>
          <button ref={closeRef} type="button" className="appt-text-button" onClick={onClose}>
            {copy[lang].close}
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function specialistName(specialists: Specialist[], id: string | null, lang: Lang): string | null {
  const s = specialists.find((x) => x.id === id);
  if (!s) return null;
  return lang === "ar" ? s.display_name : s.display_name_en || s.display_name;
}
export const serviceName = (a: AppointmentRow, lang: Lang) =>
  lang === "ar" ? a.service_name_ar_snapshot || "—"
    : a.service_name_en_snapshot || a.service_name_ar_snapshot || "—";

function whatsappHref(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  const normalized = digits.startsWith("00") ? digits.slice(2)
    : digits.startsWith("0") ? "966" + digits.slice(1)
    : /^5\d{8}$/.test(digits) ? "966" + digits : digits;
  return "https://wa.me/" + normalized;
}

/** Opening window (minutes) for a day key; falls back to 09:00–22:00. */
export function dayWindow(hours: BusinessHour[], key: string) {
  const row = hours.find((h) => h.weekday === weekdayOfKey(key));
  if (!row) return { open: 9 * 60, close: 22 * 60, closed: false, known: false };
  if (row.is_closed || !row.opens_at || !row.closes_at) {
    return { open: 9 * 60, close: 22 * 60, closed: true, known: true };
  }
  const toMin = (v: string) => {
    const [h, m] = v.split(":").map(Number);
    return h * 60 + (m || 0);
  };
  return { open: toMin(row.opens_at), close: toMin(row.closes_at), closed: false, known: true };
}

export function slotOptions(open: number, close: number, duration: number): number[] {
  const out: number[] = [];
  for (let m = open; m + duration <= close; m += 15) out.push(m);
  return out;
}

/** Rows for the chosen day (conflict checks must not rely on the
 *  calendar's currently loaded range when the user picks another day). */
function useDayRows(adapter: AppointmentsAdapter, day: string, tz: string, fallback: AppointmentRow[]) {
  const [rows, setRows] = useState<AppointmentRow[]>(fallback);
  useEffect(() => {
    let live = true;
    const { fromIso, toIso } = dayRangeUtc(day, tz);
    adapter.listRange(fromIso, toIso)
      .then((res) => { if (live) setRows(res.rows); })
      .catch(() => { if (live) setRows(fallback); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter, day, tz]);
  return rows;
}

type SheetCommon = {
  lang: Lang; tz: string; adapter: AppointmentsAdapter;
  specialists: Specialist[]; services: ServiceOption[]; businessHours: BusinessHour[];
  dayRows: AppointmentRow[]; // rows around the relevant day, for conflict checks
  onClose: () => void;
  onChanged: (message?: string) => void;
};

type Panel = "main" | "cancel" | "no_show" | "reschedule" | "specialist" | "collect";

export function AppointmentDetailSheet(props: SheetCommon & {
  // Specialist role: reschedule/reassign are rejected server-side
  // (SPECIALIST_CANNOT_RESCHEDULE / role guard), so hide them instead
  // of surfacing an error after the fact.
  role?: string;
  // Batch 4 manage link (copy/rotate). Optional so older mounts degrade.
  db?: SupabaseClient;
  salonId?: string;
  salonName?: string;
  appointment: AppointmentRow;
  canPay: boolean;
  paymentsAvailable: boolean;
  paymentsLoading?: boolean;
  isPaid: boolean;
}) {
  const { lang, tz, adapter, specialists, businessHours, dayRows, onClose, onChanged } = props;
  const t = copy[lang] as unknown as Copy;
  const [appt, setAppt] = useState(props.appointment);
  const [events, setEvents] = useState<AppointmentEvent[] | null>(null);
  const [eventsDegraded, setEventsDegraded] = useState(false);
  const [panel, setPanel] = useState<Panel>("main");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [showReason, setShowReason] = useState(false);
  const [notes, setNotes] = useState(props.appointment.internal_note || "");
  const [amount, setAmount] = useState(String(Number(props.appointment.price_sar_snapshot || 0)));
  const [method, setMethod] = useState<"cash" | "card" | "transfer">("cash");
  const [newDay, setNewDay] = useState(dayKeyInTz(props.appointment.starts_at, tz));
  const [newMinutes, setNewMinutes] = useState(minutesInTz(props.appointment.starts_at, tz));
  const [newSpecialist, setNewSpecialist] = useState(props.appointment.barber_id || "");
  const [alternatives, setAlternatives] = useState<string[]>([]);
  const [conflictMsg, setConflictMsg] = useState("");

  const fetchedDayRows = useDayRows(adapter, newDay, tz, dayRows);
  const status = displayStatus(appt);
  const actionable = ["pending", "confirmed", "reschedule_requested"].includes(appt.status) && !isExpiredPending(appt);
  const windowFor = useMemo(() => dayWindow(businessHours, newDay), [businessHours, newDay]);
  const slots = useMemo(
    () => slotOptions(windowFor.open, windowFor.close, durationOf(appt)),
    [windowFor, appt]);

  const refreshDetail = useCallback(async () => {
    try {
      const res = await adapter.detail(appt.id);
      setAppt(res.data.appointment);
      setNotes(res.data.appointment.internal_note || "");
      setEvents(res.data.events);
      setEventsDegraded(res.degraded === "events-unavailable");
    } catch {
      setEvents([]);
      setEventsDegraded(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter, appt.id]);
  useEffect(() => { void refreshDetail(); }, [refreshDetail]);

  async function run(fn: () => Promise<string | void>) {
    if (busy) return;
    setBusy(true); setError(""); setNotice(""); setConflictMsg(""); setAlternatives([]);
    try {
      const message = await fn();
      onChanged(message || t.done);
      await refreshDetail();
      setPanel("main");
    } catch (e: any) {
      if (e instanceof ApptConflictError) {
        setConflictMsg(t.conflict);
        setAlternatives(e.alternatives);
      } else if (e instanceof ApptUnavailableError) {
        setError(degradedMessage(e.feature, lang) || t.error);
      } else {
        setError(e?.message && e.message !== "APPOINTMENT_NOT_FOUND" ? `${t.error} (${e.message})` : t.error);
      }
    } finally { setBusy(false); }
  }

  const doTransition = (to: "confirmed" | "completed" | "cancelled" | "no_show", withReason?: string) =>
    run(async () => {
      const res = await adapter.transition(
        appt.id, to, withReason,
        to === "cancelled" && showReason ? withReason : null);
      setAppt((a) => ({ ...a, status: to }));
      return degradedMessage(res.degraded, lang) || t.done;
    });

  const doReschedule = (startsAtIso: string, barberId: string | null) =>
    run(async () => {
      const res = await adapter.reschedule({
        appointment: appt, startsAtIso, barberId, dayRows: fetchedDayRows, tz,
        openMinutes: windowFor.open, closeMinutes: windowFor.close,
      });
      setAppt((a) => ({ ...a, starts_at: startsAtIso, barber_id: barberId }));
      setNewDay(dayKeyInTz(startsAtIso, tz));
      setNewMinutes(minutesInTz(startsAtIso, tz));
      return degradedMessage(res.degraded, lang) || t.done;
    });

  // Specialist rows carry a masked phone; never offer call/WhatsApp
  // actions built from masked digits.
  const phoneMasked = props.role === "specialist" || !!appt.phone_masked ||
    (appt.customer_phone || "").includes("•");
  const wa = phoneMasked ? null : whatsappHref(appt.customer_phone || "");

  return (
    <Sheet title={`${t.bookingCode} ${bookingCode(appt)}`} lang={lang} onClose={onClose}>
      <div className="appt-detail-head">
        <strong>{appt.customer_name}</strong>
        <span className={"owner-badge appt-status-" + status}>{STATUS_LABELS[status]?.[lang] || appt.status}</span>
        {props.isPaid && <span className="owner-badge appt-status-completed">{t.paid}</span>}
      </div>

      <dl className="appt-detail-grid">
        <div><dt>{t.service}</dt><dd>{serviceName(appt, lang)}</dd></div>
        <div><dt>{t.specialist}</dt><dd>{specialistName(specialists, appt.barber_id, lang) || t.unassigned}</dd></div>
        <div><dt>{t.when}</dt><dd>{dayLabel(dayKeyInTz(appt.starts_at, tz), lang, tz, "short")} · <span dir="ltr">{timeLabel(appt.starts_at, lang, tz)}</span></dd></div>
        <div><dt>{t.duration}</dt><dd>{durationOf(appt)} {t.minutes}</dd></div>
        <div><dt>{t.price}</dt><dd>{money(Number(appt.price_sar_snapshot || 0), lang)}</dd></div>
        <div><dt>{t.source}</dt><dd>{t.sources[appt.source || ""] || appt.source || "—"}</dd></div>
      </dl>
      {appt.customer_note && <p className="appt-note"><strong>{t.customerNote}:</strong> {appt.customer_note}</p>}
      {appt.cancellation_reason && <p className="appt-note"><strong>{t.cancellationReason}:</strong> {appt.cancellation_reason}</p>}
      {appt.cancellation_reason_client && <p className="appt-note"><strong>{t.showReasonToClient}:</strong> {appt.cancellation_reason_client}</p>}

      <div className="appt-contact-row">
        <span dir="ltr">{appt.customer_phone}</span>
        {appt.customer_phone && !phoneMasked && (
          <a className="owner-small-primary" href={`tel:${appt.customer_phone.replace(/[^\d+]/g, "")}`}>{t.call}</a>
        )}
        {wa && <a className="owner-small-primary" href={wa} target="_blank" rel="noreferrer">{t.whatsapp}</a>}
      </div>

      {notice && <p className="owner-notice" role="status">{notice}</p>}
      {error && <p className="appt-alert appt-alert-error" role="alert">{error}</p>}
      {conflictMsg && (
        <div className="appt-alert appt-alert-conflict" role="alert">
          <p>{conflictMsg}</p>
          {alternatives.length > 0 && (
            <>
              <p><strong>{t.alternatives}</strong></p>
              <div className="appt-alt-row">
                {alternatives.map((iso) => (
                  <button key={iso} type="button" className="owner-chip" disabled={busy}
                    onClick={() => void doReschedule(iso, newSpecialist || appt.barber_id)}>
                    {dayLabel(dayKeyInTz(iso, tz), lang, tz, "short")} · {timeLabel(iso, lang, tz)}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {panel === "main" && (
        <div className="appt-action-grid">
          {appt.status === "pending" && appt.deposit_status === "awaiting" && actionable && (
            <>
              <p className="appt-hint" role="note">{t.depositAwaiting}</p>
              <button type="button" className="owner-primary" disabled={busy}
                onClick={() => void run(async () => {
                  await adapter.decideDeposit(appt.id, true);
                  setAppt((a) => ({ ...a, status: "confirmed", deposit_status: "confirmed" }));
                  return t.done;
                })}>{t.depositConfirm}</button>
              <button type="button" className="owner-small-danger" disabled={busy}
                onClick={() => void run(async () => {
                  await adapter.decideDeposit(appt.id, false);
                  setAppt((a) => ({ ...a, status: "cancelled", deposit_status: "rejected" }));
                  return t.done;
                })}>{t.depositReject}</button>
            </>
          )}
          {appt.status === "pending" && appt.deposit_status !== "awaiting" && actionable && (
            <button type="button" className="owner-primary" disabled={busy}
              onClick={() => void doTransition("confirmed")}>{t.confirmAppointment}</button>
          )}
          {appt.status === "confirmed" && (
            <button type="button" className="owner-primary" disabled={busy}
              onClick={() => setPanel("collect")}>
              {props.canPay ? t.completeAndCollect : t.complete}
            </button>
          )}
          {appt.status === "completed" && props.canPay && !props.isPaid && (
            <button type="button" className="owner-primary" disabled={busy}
              onClick={() => setPanel("collect")}>{t.collect}</button>
          )}
          {actionable && props.role !== "specialist" && (
            <button type="button" className="owner-small-primary" disabled={busy}
              onClick={() => setPanel("reschedule")}>{t.reschedule}</button>
          )}
          {actionable && props.role !== "specialist" && (
            <button type="button" className="owner-small-primary" disabled={busy}
              onClick={() => { setNewSpecialist(appt.barber_id || ""); setPanel("specialist"); }}>
              {t.changeSpecialist}
            </button>
          )}
          {appt.status === "confirmed" && (
            <button type="button" className="owner-small-primary" disabled={busy}
              onClick={() => setPanel("no_show")}>{t.noShow}</button>
          )}
          {actionable && (
            <button type="button" className="owner-small-danger" disabled={busy}
              onClick={() => setPanel("cancel")}>{t.cancelAppointment}</button>
          )}
        </div>
      )}

      {panel === "collect" && (
        <div className="appt-panel">
          {props.canPay && (props.paymentsAvailable ? (
            <>
              <label className="appt-field">{t.amount}
                <input type="number" min="0" step=".01" value={amount}
                  onChange={(e) => setAmount(e.target.value)} />
              </label>
              <div className="owner-chip-row" role="radiogroup" aria-label={t.method}>
                {(["cash", "card", "transfer"] as const).map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={method === m}
                    className={method === m ? "owner-chip is-active" : "owner-chip"}
                    onClick={() => setMethod(m)}>{t[m]}</button>
                ))}
              </div>
            </>
          ) : props.paymentsLoading ? <p className="owner-notice" role="status" aria-busy="true">{t.paymentLoading}</p>
          : <p className="owner-notice" role="status">{t.paymentUnavailable}</p>)}
          <div className="appt-action-grid">
            {appt.status === "confirmed" && (
              <button type="button" className="owner-small-primary" disabled={busy}
                onClick={() => void doTransition("completed")}>
                {props.canPay ? t.completeOnly : t.complete}
              </button>
            )}
            {props.canPay && (
              <button type="button" className="owner-primary"
                disabled={busy || !props.paymentsAvailable || !(Number(amount) >= 0)}
                onClick={() => void run(async () => {
                  if (appt.status === "confirmed") {
                    await adapter.transition(appt.id, "completed");
                    setAppt((a) => ({ ...a, status: "completed" }));
                  }
                  await adapter.collectPayment(appt.id, method, Number(amount));
                  return t.done;
                })}>
                {appt.status === "confirmed" ? t.completeAndCollect : t.collect}
              </button>
            )}
            <button type="button" className="appt-text-button" disabled={busy}
              onClick={() => setPanel("main")}>{t.back}</button>
          </div>
        </div>
      )}

      {panel === "cancel" && (
        <div className="appt-panel">
          <label className="appt-field">{t.cancellationReason}
            <textarea rows={3} maxLength={500} value={reason} placeholder={t.reasonPlaceholder}
              onChange={(e) => setReason(e.target.value)} />
          </label>
          <label className="appt-check-row">
            <input type="checkbox" checked={showReason}
              onChange={(e) => setShowReason(e.target.checked)} />
            <span>{t.showReasonToClient}</span>
          </label>
          <p className="appt-hint">{t.showReasonHint}</p>
          <div className="appt-action-grid">
            <button type="button" className="owner-small-primary" disabled={busy}
              onClick={() => setPanel("main")}>{t.keepAppointment}</button>
            <button type="button" className="owner-small-danger" disabled={busy || !reason.trim()}
              onClick={() => void doTransition("cancelled", reason)}>{t.confirmCancel}</button>
          </div>
        </div>
      )}

      {panel === "no_show" && (
        <div className="appt-panel">
          <div className="appt-action-grid">
            <button type="button" className="owner-small-primary" disabled={busy}
              onClick={() => setPanel("main")}>{t.back}</button>
            <button type="button" className="owner-small-danger" disabled={busy}
              onClick={() => void doTransition("no_show")}>{t.confirmNoShow}</button>
          </div>
        </div>
      )}

      {(panel === "reschedule" || panel === "specialist") && (
        <div className="appt-panel">
          {panel === "reschedule" && (
            <>
              <label className="appt-field">{t.newDate}
                <input type="date" value={newDay} min={todayKeyInTz(tz)}
                  onChange={(e) => e.target.value && setNewDay(e.target.value)} />
              </label>
              {windowFor.closed && <p className="owner-notice" role="status">{t.closedDay}</p>}
              <label className="appt-field">{t.newTime}
                <select value={newMinutes} onChange={(e) => setNewMinutes(Number(e.target.value))}>
                  {slots.map((m) => (
                    <option key={m} value={m}>
                      {timeLabel(zonedTimeToUtc(newDay, hhmm(m), tz), lang, tz)}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <label className="appt-field">{t.specialist}
            <select value={newSpecialist} onChange={(e) => setNewSpecialist(e.target.value)}>
              <option value="">{t.unassigned}</option>
              {specialists.filter((s) => s.is_active || s.id === appt.barber_id).map((s) => (
                <option key={s.id} value={s.id}>
                  {lang === "ar" ? s.display_name : s.display_name_en || s.display_name}
                </option>
              ))}
            </select>
          </label>
          <div className="appt-action-grid">
            <button type="button" className="appt-text-button" disabled={busy}
              onClick={() => setPanel("main")}>{t.back}</button>
            <button type="button" className="owner-primary" disabled={busy}
              onClick={() => void doReschedule(
                panel === "reschedule"
                  ? zonedTimeToUtc(newDay, hhmm(newMinutes), tz)
                  : appt.starts_at,
                newSpecialist || null)}>
              {panel === "reschedule" ? t.saveReschedule : t.saveSpecialist}
            </button>
          </div>
        </div>
      )}

      {props.db && props.salonId && props.role !== "specialist" && actionable && (
        <ManageLinkSection
          db={props.db}
          salonId={props.salonId}
          appointmentId={appt.id}
          customerName={appt.customer_name}
          customerPhone={phoneMasked ? null : appt.customer_phone}
          salonName={props.salonName || ""}
          lang={lang}
        />
      )}

      <section className="appt-section" aria-label={t.internalNotes}>
        <h3>{t.internalNotes}</h3>
        <p className="appt-hint">{t.internalNotesHint}</p>
        <textarea rows={3} maxLength={1000} value={notes} aria-label={t.internalNotes}
          onChange={(e) => setNotes(e.target.value)} />
        <button type="button" className="owner-small-primary" disabled={busy}
          onClick={() => void run(async () => {
            await adapter.saveInternalNotes(appt.id, notes);
            return t.done;
          })}>{t.saveNotes}</button>
      </section>

      <section className="appt-section" aria-label={t.eventHistory}>
        <h3>{t.eventHistory}</h3>
        {events === null ? (
          <p className="appt-hint" role="status">{t.loading}</p>
        ) : eventsDegraded ? (
          <p className="owner-notice" role="status">{t.eventsUnavailable}</p>
        ) : events.length === 0 ? (
          <p className="appt-hint">{t.eventsEmpty}</p>
        ) : (
          <ol className="appt-events">
            {events.map((ev) => (
              <li key={ev.id} className={
                ev.event_kind === "manage_token_rotated" ||
                ev.event_kind === "reminder_sent" ||
                ev.actor_role === "client_link"
                  ? "appt-event-highlight" : undefined}>
                {ev.event_kind && t.eventKinds[ev.event_kind] && (
                  <span className="appt-event-kind">{t.eventKinds[ev.event_kind]}</span>
                )}
                <strong>{STATUS_LABELS[ev.to_status]?.[lang] || ev.to_status}</strong>
                {ev.from_status && <> ← {STATUS_LABELS[ev.from_status]?.[lang] || ev.from_status}</>}
                <span className="appt-event-time">
                  {dayLabel(dayKeyInTz(ev.created_at, tz), lang, tz, "short")} · {timeLabel(ev.created_at, lang, tz)}
                </span>
                {ev.reason && <span className="appt-event-reason">{ev.reason}</span>}
                {ev.actor_label && <span className="appt-event-reason">{ev.actor_label}</span>}
              </li>
            ))}
          </ol>
        )}
      </section>
    </Sheet>
  );
}

export function CreateManualSheet(props: SheetCommon & { initialDay: string }) {
  const { lang, tz, adapter, specialists, services, businessHours, dayRows, onClose, onChanged } = props;
  const t = copy[lang] as unknown as Copy;
  const activeServices = services.filter((s) => s.is_active);
  const activeSpecialists = specialists.filter((s) => s.is_active);
  const [source, setSource] = useState<"phone" | "walk_in">("phone");
  const [serviceId, setServiceId] = useState(activeServices[0]?.id || "");
  const [specialistId, setSpecialistId] = useState(activeSpecialists[0]?.id || "");
  const [day, setDay] = useState(props.initialDay);
  const service = activeServices.find((s) => s.id === serviceId) || null;
  const windowFor = useMemo(() => dayWindow(businessHours, day), [businessHours, day]);
  const slots = useMemo(
    () => slotOptions(windowFor.open, windowFor.close, service?.duration_minutes || 30),
    [windowFor, service]);
  const [minutes, setMinutes] = useState<number | null>(null);
  const chosenMinutes = minutes != null && slots.includes(minutes) ? minutes : slots[0] ?? null;
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [alternatives, setAlternatives] = useState<string[]>([]);

  const fetchedDayRows = useDayRows(adapter, day, tz, dayRows);
  const startsAtIso = chosenMinutes != null ? zonedTimeToUtc(day, hhmm(chosenMinutes), tz) : null;
  const localConflict = service && specialistId && startsAtIso
    ? findConflict(fetchedDayRows, specialistId, startsAtIso, service.duration_minutes)
    : null;

  async function submit(atIso?: string) {
    const when = atIso || startsAtIso;
    setError(""); setAlternatives([]);
    if (!service || !specialistId || !when) { setError(t.serviceRequired); return; }
    if (name.trim().length < 2) { setError(t.nameRequired); return; }
    if (phone.replace(/\D/g, "").length < 8) { setError(t.phoneRequired); return; }
    setBusy(true);
    try {
      await adapter.createManual({
        service, barberId: specialistId, startsAtIso: when,
        customerName: name.trim(), customerPhone: phone.trim(),
        source, note, dayRows: fetchedDayRows, tz,
        openMinutes: windowFor.open, closeMinutes: windowFor.close,
      });
      onChanged(t.done);
      onClose();
    } catch (e: any) {
      if (e instanceof ApptConflictError) {
        setError(t.conflict);
        setAlternatives(e.alternatives.length ? e.alternatives
          : suggestAlternatives(fetchedDayRows, specialistId, when, service.duration_minutes,
              { tz, openMinutes: windowFor.open, closeMinutes: windowFor.close }));
      } else if (e instanceof ApptUnavailableError) {
        setError(degradedMessage(e.feature, lang) || t.error);
      } else {
        setError(e?.message ? `${t.error} (${e.message})` : t.error);
      }
    } finally { setBusy(false); }
  }

  return (
    <Sheet title={t.createTitle} lang={lang} onClose={onClose}>
      <div className="owner-chip-row" role="radiogroup" aria-label={t.source}>
        <button type="button" role="radio" aria-checked={source === "phone"}
          className={source === "phone" ? "owner-chip is-active" : "owner-chip"}
          onClick={() => setSource("phone")}>{t.phoneBooking}</button>
        <button type="button" role="radio" aria-checked={source === "walk_in"}
          className={source === "walk_in" ? "owner-chip is-active" : "owner-chip"}
          onClick={() => setSource("walk_in")}>{t.walkIn}</button>
      </div>

      <div className="appt-form-grid">
        <label className="appt-field">{t.service}
          <select value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
            <option value="">{t.pickService}</option>
            {activeServices.map((s) => (
              <option key={s.id} value={s.id}>
                {(lang === "ar" ? s.name_ar : s.name_en || s.name_ar)} · {s.duration_minutes} {t.minutes} · {money(s.price_sar, lang)}
              </option>
            ))}
          </select>
        </label>
        <label className="appt-field">{t.specialist}
          <select value={specialistId} onChange={(e) => setSpecialistId(e.target.value)}>
            <option value="">{t.pickSpecialist}</option>
            {activeSpecialists.map((s) => (
              <option key={s.id} value={s.id}>
                {lang === "ar" ? s.display_name : s.display_name_en || s.display_name}
              </option>
            ))}
          </select>
        </label>
        <label className="appt-field">{t.date}
          <input type="date" value={day} min={todayKeyInTz(tz)}
            onChange={(e) => e.target.value && setDay(e.target.value)} />
        </label>
        <label className="appt-field">{t.time}
          <select value={chosenMinutes ?? ""} onChange={(e) => setMinutes(Number(e.target.value))}>
            {slots.map((m) => (
              <option key={m} value={m}>{timeLabel(zonedTimeToUtc(day, hhmm(m), tz), lang, tz)}</option>
            ))}
          </select>
        </label>
        <label className="appt-field">{t.customerName}
          <input value={name} maxLength={120} autoComplete="name"
            onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="appt-field">{t.mobile}
          <input value={phone} inputMode="tel" dir="ltr" autoComplete="tel"
            onChange={(e) => setPhone(e.target.value)} />
        </label>
        <label className="appt-field appt-field-wide">{t.note}
          <textarea rows={2} maxLength={500} value={note}
            onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>

      {windowFor.closed && <p className="owner-notice" role="status">{t.closedDay}</p>}
      {localConflict && !error && (
        <div className="appt-alert appt-alert-conflict" role="alert"><p>{t.conflict}</p></div>
      )}
      {error && (
        <div className="appt-alert appt-alert-error" role="alert">
          <p>{error}</p>
          {alternatives.length > 0 && (
            <>
              <p><strong>{t.alternatives}</strong></p>
              <div className="appt-alt-row">
                {alternatives.map((iso) => (
                  <button key={iso} type="button" className="owner-chip" disabled={busy}
                    onClick={() => void submit(iso)}>
                    {dayLabel(dayKeyInTz(iso, tz), lang, tz, "short")} · {timeLabel(iso, lang, tz)}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      <div className="appt-action-grid">
        <button type="button" className="appt-text-button" disabled={busy} onClick={onClose}>{t.close}</button>
        <button type="button" className="owner-primary" disabled={busy || !!localConflict}
          onClick={() => void submit()}>{t.create}</button>
      </div>
    </Sheet>
  );
}
