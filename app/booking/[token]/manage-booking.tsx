"use client";

// Batch 4 — "my appointment" page (no account). The manage link itself
// is the credential, so this page never echoes the token, sends no
// referrer to third parties (rel="noreferrer" everywhere + page-level
// referrer policy), and shows nothing until the server confirms the
// token. All copy is Arabic-first with a full English mirror.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import styles from "./manage.module.css";
import { buildDirections } from "@/lib/maps.mjs";
import {
  LEGAL_LINKS, SUPPORT_HOURS, SUPPORT_WHATSAPP_DISPLAY,
  supportMessage, supportWhatsAppUrl,
} from "@/lib/support.mjs";
import { reminderState } from "@/lib/alert-tones.mjs";
import QueuePosition from "./queue-position";
import ToneSettingsPanel, {
  playAlertTone, useToneSettings,
} from "@/app/components/tone-settings";

const CLIENT_TONE_KEY = "menuun-client-reminder-tone";
import {
  ManageError, addDaysToKey, activeGroupParticipants, canSelfCancel, canSelfReschedule,
  createManageAdapter, dayKeyInTz, dayLabelFromKey, displayState,
  hoursUntil, moneyLabel, timeLabel, todayKeyInTz, whatsappUrl,
  type Lang, type ManagedAppointment, type ManagedSlot, type ManageErrorKind,
} from "./manage-data";

const copy = {
  ar: {
    brand: "Menuun", switchLang: "English",
    eyebrow: "موعدي · إدارة الحجز",
    greeting: (name: string) => `أهلاً ${name}، هذا موعدك القادم.`,
    greetingPlain: "هذا موعدك القادم. احتفظ بهذا الرابط لإدارته في أي وقت.",
    bookingCode: "رقم الحجز",
    statuses: {
      pending: "بانتظار تأكيد الصالون", confirmed: "مؤكد",
      reschedule_requested: "طلب إعادة جدولة", completed: "مكتمل",
      cancelled: "ملغي", no_show: "لم تحضر", expired: "منتهٍ",
    } as Record<string, string>,
    service: "الخدمة", specialist: "المختص/المختصة", duration: "المدة",
    minutes: "دقيقة", price: "السعر", address: "العنوان",
    directions: "الاتجاهات",
    directionsHint: "يفتح خرائط Google بمسار من موقعك الحالي إلى الصالون.",
    reminderTitle: "نغمة تذكير داخل الصفحة",
    reminderHelp: "اختيارية: إن فعّلتها وبقيت الصفحة مفتوحة، تُشغَّل النغمة مرة واحدة عند اقتراب موعدك (قبل ساعتين أو أقل). لا تعمل والصفحة مغلقة، ولا نعدك بإشعار خارجها.",
    inDays: (d: number) => d === 1 ? "غداً" : `بعد ${d} أيام`,
    inHours: (h: number) => h === 1 ? "بعد ساعة" : h === 2 ? "بعد ساعتين" : `بعد ${h} ساعات`,
    inMinutes: (m: number) => m <= 1 ? "الآن تقريباً" : `بعد ${m} دقيقة`,
    today: "اليوم",
    manageTitle: "إدارة الموعد",
    manageHint: "يمكنك إعادة الجدولة أو الإلغاء من هنا مباشرة، دون حساب ودون اتصال.",
    reschedule: "إعادة الجدولة", cancel: "إلغاء الموعد",
    policy: (cancelH: number, reschedH: number) =>
      `سياسة الصالون: الإلغاء متاح حتى ${cancelH} ساعات قبل الموعد، وإعادة الجدولة حتى ${reschedH} ساعات قبله. بعد ذلك تواصل مع الصالون مباشرة.`,
    outsideWindowTitle: "اقترب موعدك",
    outsideWindow: (h: number) =>
      `تبقّى أقل من ${h} ساعات على موعدك، فلم يعد الإلغاء أو التغيير متاحاً من هنا. تواصل مع الصالون مباشرة وسيساعدك.`,
    callSalon: "اتصال بالصالون", whatsappSalon: "واتساب الصالون",
    // cancel flow
    cancelTitle: "إلغاء الموعد",
    cancelHint: "سيصل إلغاؤك إلى الصالون فوراً ويتحرر الوقت لعميل آخر.",
    cancelReason: "سبب الإلغاء (اختياري)",
    cancelReasonPlaceholder: "مثال: ظرف طارئ، سأحجز في وقت آخر",
    confirmCancel: "تأكيد الإلغاء", keepAppointment: "إبقاء الموعد",
    cancelling: "جارٍ الإلغاء…",
    cancelledTitle: "تم إلغاء موعدك",
    cancelledBody: "أُلغي الموعد بنجاح ووصل الخبر إلى الصالون. نتمنى أن نراك قريباً في وقت يناسبك.",
    bookAgain: "حجز موعد جديد",
    // reschedule flow
    rescheduleTitle: "اختر وقتاً جديداً",
    rescheduleHint: "الأوقات المعروضة متاحة فعلياً لدى الصالون الآن.",
    pickDay: "اليوم", pickTime: "الوقت المتاح",
    loadingSlots: "جارٍ تحميل الأوقات المتاحة…",
    noSlots: "لا أوقات متاحة في هذا اليوم. جرّب يوماً آخر.",
    slotsError: "تعذّر تحميل الأوقات. حاول مرة أخرى.",
    retry: "حاول مرة أخرى",
    confirmReschedule: "تأكيد الوقت الجديد", back: "رجوع",
    rescheduling: "جارٍ حفظ الوقت الجديد…",
    rescheduledTitle: "تم تغيير موعدك",
    rescheduledBody: "حُفظ الوقت الجديد ووصل إلى الصالون. يبقى رابط الإدارة نفسه صالحاً.",
    slotTaken: "هذا الوقت لم يعد متاحاً. اختر وقتاً آخر من القائمة المحدّثة.",
    policyWindowError: "لم يعد التغيير متاحاً من هنا لقرب الموعد. تواصل مع الصالون مباشرة.",
    genericError: "تعذّر إتمام العملية الآن. حاول مرة أخرى، أو تواصل مع الصالون.",
    // terminal states
    completedTitle: "موعد مكتمل",
    completedBody: "انتهت زيارتك. شكراً لاختيارك الصالون، ونراك في زيارتك القادمة.",
    expiredTitle: "انتهى هذا الموعد",
    expiredBody: "مرّ وقت هذا الموعد أو انتهت مهلة تأكيده. يمكنك حجز موعد جديد من صفحة الصالون.",
    noShowTitle: "سُجّل عدم حضور",
    noShowBody: "سجّل الصالون عدم الحضور لهذا الموعد. إن كان ذلك خطأً، تواصل مع الصالون مباشرة.",
    cancelledStateTitle: "هذا الموعد ملغي",
    cancelledStateBody: "هذا الموعد ملغي ولا يحتاج أي إجراء. يمكنك حجز موعد جديد متى شئت.",
    cancelledBySalon: "ألغى الصالون هذا الموعد.",
    cancelledByClient: "أُلغي هذا الموعد من رابط الإدارة.",
    cancelledBySystem: "أُلغي هذا الموعد تلقائياً.",
    cancellationReasonLabel: "سبب الإلغاء",
    cancelledAtLabel: "وقت الإلغاء",
    cancellationCodes: {
      expired_unconfirmed: "انتهت مهلة تأكيد الصالون لهذا الطلب، فأُلغي تلقائياً.",
      deposit_hold_expired: "انتهت مهلة العربون، فأُلغي الحجز وتحرر الوقت.",
      deposit_rejected: "لم يؤكد الصالون استلام العربون، فأُلغي الحجز.",
      rejected_by_salon: "اعتذر الصالون عن قبول هذا الموعد.",
      client_deletion_request: "أُلغي هذا الموعد بناءً على طلب حذف البيانات.",
    } as Record<string, string>,
    // token states (no data revealed)
    invalidTitle: "الرابط غير صالح أو منتهٍ",
    invalidBody: "هذا الرابط غير صالح أو انتهت صلاحيته أو استُبدل برابط أحدث. تأكد من استخدام أحدث رابط وصلك، أو تواصل مع الصالون للحصول على رابط جديد.",
    rateLimitedTitle: "محاولات كثيرة الآن",
    rateLimitedBody: "وصلت محاولات كثيرة لهذا الرابط. انتظر قليلاً ثم حاول مرة أخرى.",
    revokedTitle: "استُبدل هذا الرابط",
    revokedBody: "أصدر الصالون رابط إدارة جديداً لهذا الموعد، فلم يعد هذا الرابط يعمل. استخدم أحدث رابط وصلك، أو تواصل مع الصالون.",
    tokenExpiredTitle: "انتهت صلاحية الرابط",
    tokenExpiredBody: "انتهت صلاحية رابط الإدارة هذا. تواصل مع الصالون لإصدار رابط جديد أو لإدارة موعدك.",
    unavailableTitle: "الخدمة غير مفعّلة بعد",
    unavailableBody: "إدارة الموعد بالرابط لم تُفعَّل في هذا الصالون بعد. تواصل مع الصالون مباشرة لإلغاء موعدك أو تغييره.",
    loadErrorTitle: "تعذّر تحميل موعدك",
    loadErrorBody: "حدثت مشكلة في الاتصال. تحقق من الإنترنت وحاول مرة أخرى.",
    loading: "جارٍ تحميل موعدك…",
    privacy: "هذا الرابط خاص بك وحدك: من يملكه يستطيع إدارة الموعد، فلا تشاركه مع أحد.",
    pendingNote: "طلبك بانتظار تأكيد الصالون. ستظهر هنا الحالة فور تأكيده، ويمكنك الإلغاء أو التغيير قبل ذلك أيضاً.",
    salonUnavailableTitle: "الصالون غير متاح حالياً",
    salonUnavailable: "الصالون متوقف أو غير منشور حالياً، فإعادة الجدولة من هنا غير متاحة. يمكنك إلغاء موعدك من هنا، أو التواصل مع الصالون مباشرة.",
    rescheduleLimitError: "وصلت إلى حد إعادة الجدولة عبر الرابط (٥ مرات خلال ٢٤ ساعة). تواصل مع الصالون مباشرة لأي تغيير آخر.",
    bookNew: "حجز موعد جديد",
    invalidContactHint: "إن وصلك الرابط من الصالون، اطلب منه إعادة إرسال أحدث رابط؛ أو احجز موعداً جديداً من صفحة الصالون.",
  },
  en: {
    brand: "Menuun", switchLang: "العربية",
    eyebrow: "My appointment · Manage booking",
    greeting: (name: string) => `Hello ${name}, here is your upcoming appointment.`,
    greetingPlain: "Here is your upcoming appointment. Keep this link to manage it anytime.",
    bookingCode: "Booking code",
    statuses: {
      pending: "Awaiting salon confirmation", confirmed: "Confirmed",
      reschedule_requested: "Reschedule requested", completed: "Completed",
      cancelled: "Cancelled", no_show: "No-show", expired: "Expired",
    } as Record<string, string>,
    service: "Service", specialist: "Specialist", duration: "Duration",
    minutes: "min", price: "Price", address: "Address",
    directions: "Directions",
    directionsHint: "Opens Google Maps with a route from your current location to the salon.",
    reminderTitle: "In-page reminder tone",
    reminderHelp: "Optional: if you enable it and keep this page open, the tone plays once as your appointment approaches (within 2 hours). It does not work while the page is closed, and we do not promise any alert outside it.",
    inDays: (d: number) => d === 1 ? "Tomorrow" : `In ${d} days`,
    inHours: (h: number) => h === 1 ? "In 1 hour" : `In ${h} hours`,
    inMinutes: (m: number) => m <= 1 ? "Starting now" : `In ${m} minutes`,
    today: "Today",
    manageTitle: "Manage your appointment",
    manageHint: "Reschedule or cancel right here — no account, no phone call needed.",
    reschedule: "Reschedule", cancel: "Cancel appointment",
    policy: (cancelH: number, reschedH: number) =>
      `Salon policy: cancel up to ${cancelH} hours before your appointment, reschedule up to ${reschedH} hours before. After that, please contact the salon directly.`,
    outsideWindowTitle: "Your appointment is soon",
    outsideWindow: (h: number) =>
      `Less than ${h} hours remain, so cancelling or changing online is no longer available. Contact the salon directly and they will help.`,
    callSalon: "Call the salon", whatsappSalon: "WhatsApp the salon",
    cancelTitle: "Cancel appointment",
    cancelHint: "The salon is notified immediately and the time opens for another client.",
    cancelReason: "Cancellation reason (optional)",
    cancelReasonPlaceholder: "e.g. Something came up, I will book another time",
    confirmCancel: "Confirm cancellation", keepAppointment: "Keep appointment",
    cancelling: "Cancelling…",
    cancelledTitle: "Your appointment is cancelled",
    cancelledBody: "The appointment was cancelled and the salon has been notified. We hope to see you soon at a time that suits you.",
    bookAgain: "Book a new appointment",
    rescheduleTitle: "Choose a new time",
    rescheduleHint: "The times shown are genuinely available at the salon right now.",
    pickDay: "Day", pickTime: "Available times",
    loadingSlots: "Loading available times…",
    noSlots: "No times available that day. Try another day.",
    slotsError: "Could not load times. Please try again.",
    retry: "Try again",
    confirmReschedule: "Confirm new time", back: "Back",
    rescheduling: "Saving your new time…",
    rescheduledTitle: "Your appointment was moved",
    rescheduledBody: "The new time is saved and the salon has it. This same manage link keeps working.",
    slotTaken: "That time is no longer available. Pick another from the refreshed list.",
    policyWindowError: "Changing online is no longer available this close to the appointment. Contact the salon directly.",
    genericError: "We could not complete that just now. Try again, or contact the salon.",
    completedTitle: "Appointment completed",
    completedBody: "Your visit is done. Thank you for choosing the salon — see you next time.",
    expiredTitle: "This appointment has passed",
    expiredBody: "This appointment time has passed or its confirmation window ended. You can book a new appointment from the salon page.",
    noShowTitle: "Marked as no-show",
    noShowBody: "The salon recorded a no-show for this appointment. If that is a mistake, contact the salon directly.",
    cancelledStateTitle: "This appointment is cancelled",
    cancelledStateBody: "This appointment is cancelled and needs no action. Book a new one whenever you like.",
    cancelledBySalon: "The salon cancelled this appointment.",
    cancelledByClient: "This appointment was cancelled from the manage link.",
    cancelledBySystem: "This appointment was cancelled automatically.",
    cancellationReasonLabel: "Cancellation reason",
    cancelledAtLabel: "Cancelled at",
    cancellationCodes: {
      expired_unconfirmed: "The salon confirmation window ended, so this request was cancelled automatically.",
      deposit_hold_expired: "The deposit deadline passed, so the hold was cancelled and the time released.",
      deposit_rejected: "The salon did not confirm the deposit, so the booking was cancelled.",
      rejected_by_salon: "The salon could not accept this appointment.",
      client_deletion_request: "This appointment was cancelled following a data-deletion request.",
    } as Record<string, string>,
    invalidTitle: "This link is invalid or expired",
    invalidBody: "This link is invalid, has expired, or was replaced by a newer one. Make sure you use the newest link you received, or contact the salon for a new link.",
    rateLimitedTitle: "Too many attempts right now",
    rateLimitedBody: "Many attempts were made with this link. Wait a little, then try again.",
    revokedTitle: "This link was replaced",
    revokedBody: "The salon issued a new manage link for this appointment, so this one no longer works. Use the newest link you received, or contact the salon.",
    tokenExpiredTitle: "This link has expired",
    tokenExpiredBody: "This manage link has expired. Contact the salon for a new link or to manage your appointment.",
    unavailableTitle: "Not activated yet",
    unavailableBody: "Managing by link is not activated for this salon yet. Contact the salon directly to cancel or change your appointment.",
    loadErrorTitle: "Could not load your appointment",
    loadErrorBody: "There was a connection problem. Check your internet and try again.",
    loading: "Loading your appointment…",
    privacy: "This link is private to you: anyone who has it can manage the appointment, so please do not share it.",
    pendingNote: "Your request is awaiting salon confirmation. The status updates here once confirmed, and you can still cancel or change it meanwhile.",
    salonUnavailableTitle: "The salon is currently unavailable",
    salonUnavailable: "The salon is paused or unpublished right now, so rescheduling online is unavailable. You can still cancel here, or contact the salon directly.",
    rescheduleLimitError: "You have reached the online reschedule limit (5 times in 24 hours). Contact the salon directly for any further change.",
    bookNew: "Book a new appointment",
    invalidContactHint: "If the salon sent you this link, ask them to resend the newest one — or book a new appointment from the salon page.",
  },
} as const;
type Copy = (typeof copy)["ar"];

type Phase =
  | { kind: "loading" }
  | { kind: "error"; error: ManageErrorKind }
  | { kind: "ready"; appt: ManagedAppointment };

type Panel = "main" | "cancel" | "reschedule" | "cancelled" | "rescheduled";

export default function ManageBooking({ token, initialLang }: {
  token: string; initialLang: Lang;
}) {
  const [lang, setLang] = useState<Lang>(initialLang);
  const t = copy[lang] as unknown as Copy;
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [panel, setPanel] = useState<Panel>("main");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [reason, setReason] = useState("");
  const [cancelSelection, setCancelSelection] = useState<string[]>([]);
  const [cancelScope, setCancelScope] = useState<"selected" | "all" | null>(null);
  const [cancelSuccess, setCancelSuccess] = useState("");
  const adapter = useMemo(() => {
    try {
      return createManageAdapter(createSupabaseBrowserClient(), token);
    } catch {
      return null;
    }
  }, [token]);

  const load = useCallback(async () => {
    if (!adapter) { setPhase({ kind: "error", error: "unavailable" }); return; }
    setPhase({ kind: "loading" });
    try {
      const appt = await adapter.get();
      setPhase({ kind: "ready", appt });
    } catch (e) {
      setPhase({
        kind: "error",
        error: e instanceof ManageError ? e.kind : "network",
      });
    }
  }, [adapter]);

  useEffect(() => { void load(); }, [load]);

  // In-page reminder tone: only while this page stays open, once, when
  // the appointment enters the announced window. Honest by design — no
  // promise of any alert while the page is closed.
  const { settings: toneSettings } = useToneSettings(CLIENT_TONE_KEY);
  const reminderPlayedRef = useRef<Set<string>>(new Set());
  const reminderAppt = phase.kind === "ready" ? phase.appt : null;
  useEffect(() => {
    if (!reminderAppt || !toneSettings.enabled || toneSettings.muted) return;
    if (displayState(reminderAppt) !== "active") return;
    // In-memory only: nothing about this booking is stored on the
    // device. Reopening the page inside the window plays it again,
    // which is the point of an in-page reminder.
    const playedKey = `${reminderAppt.bookingCode || ""}:${reminderAppt.startsAt}`;
    const playOnce = () => {
      if (reminderPlayedRef.current.has(playedKey)) return;
      reminderPlayedRef.current.add(playedKey);
      void playAlertTone(CLIENT_TONE_KEY);
    };
    const state = reminderState(reminderAppt.startsAt);
    if (state.state === "due") { playOnce(); return; }
    if (state.state !== "waiting") return;
    const timer = window.setTimeout(
      playOnce, Math.min(state.msUntilWindow, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [reminderAppt, toneSettings.enabled, toneSettings.muted]);

  function switchLang() {
    const next: Lang = lang === "ar" ? "en" : "ar";
    setLang(next);
    document.documentElement.lang = next;
    document.documentElement.dir = next === "ar" ? "rtl" : "ltr";
    document.cookie = `menuun-locale=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
  }

  const appt = phase.kind === "ready" ? phase.appt : null;
  const state = appt ? displayState(appt) : null;
  const salonName = appt
    ? (lang === "ar" ? appt.salonNameAr || appt.salonNameEn : appt.salonNameEn || appt.salonNameAr)
    : null;
  const salonPageHref = appt?.salonSlug
    ? `/s/${encodeURIComponent(appt.salonSlug)}${lang === "en" ? "?lang=en" : ""}#booking`
    : null;
  const waHref = appt
    ? whatsappUrl(appt.salonWhatsapp || appt.salonPhone,
        lang === "ar"
          ? `مرحباً، أتواصل بخصوص موعدي${appt.bookingCode ? ` (رقم الحجز ${appt.bookingCode})` : ""}.`
          : `Hello, I am contacting you about my appointment${appt.bookingCode ? ` (booking code ${appt.bookingCode})` : ""}.`)
    : null;

  async function doCancel() {
    if (!adapter || busy) return;
    setBusy(true); setActionError("");
    try {
      if (appt?.group) {
        const active = activeGroupParticipants(appt);
        const partial = cancelScope === "selected";
        await adapter.cancelGroup(
          partial ? cancelSelection : null, reason);
        setCancelSuccess(partial
          ? (lang === "en"
              ? `Cancelled ${cancelSelection.length} of ${active.length} people. The rest of the group stays booked.`
              : `أُلغي ${cancelSelection.length} من ${active.length} أشخاص. بقية المجموعة ما تزال محجوزة.`)
          : "");
        setPanel(partial ? "main" : "cancelled");
        setCancelSelection([]);
        setCancelScope(null);
      } else {
        await adapter.cancel(reason);
        setPanel("cancelled");
      }
      // Batch 7: ping Push dispatch so the salon hears about the freed
      // slot even while the studio is closed. Fire-and-forget.
      if (appt?.salonSlug) {
        fetch("/api/push/dispatch", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slug: appt.salonSlug }), keepalive: true,
        }).catch(() => {});
      }
      // Refresh quietly so the ticket reflects the server state.
      adapter.get().then((fresh) => setPhase({ kind: "ready", appt: fresh })).catch(() => {});
    } catch (e) {
      const kind = e instanceof ManageError ? e.kind : "unknown";
      if (kind === "policy-window") setActionError(t.policyWindowError);
      else if (kind === "not-actionable") { setPanel("main"); void load(); }
      else setActionError(t.genericError);
    } finally { setBusy(false); }
  }

  async function doReschedule(startsAtIso: string) {
    if (!adapter || busy) return;
    setBusy(true); setActionError("");
    try {
      if (appt?.group) await adapter.rescheduleGroup(startsAtIso);
      else await adapter.reschedule(startsAtIso);
      setPanel("rescheduled");
      // Ping Push dispatch so the salon hears about the move even
      // while the studio is closed (same as cancel). Fire-and-forget.
      if (appt?.salonSlug) {
        fetch("/api/push/dispatch", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slug: appt.salonSlug }), keepalive: true,
        }).catch(() => {});
      }
      adapter.get().then((fresh) => setPhase({ kind: "ready", appt: fresh })).catch(() => {});
    } catch (e) {
      const kind = e instanceof ManageError ? e.kind : "unknown";
      if (kind === "policy-window") setActionError(t.policyWindowError);
      else if (kind === "reschedule-limit") setActionError(t.rescheduleLimitError);
      else if (kind === "salon-unavailable") { setPanel("main"); void load(); }
      else if (kind === "slot-taken") setActionError(t.slotTaken);
      else if (kind === "not-actionable") { setPanel("main"); void load(); }
      else setActionError(t.genericError);
      throw e; // let the slot picker refresh its list
    } finally { setBusy(false); }
  }

  return (
    <main className={styles.page} dir={lang === "ar" ? "rtl" : "ltr"} lang={lang}>
      <div className={styles.shell}>
        <div className={styles.topbar}>
          <a className={styles.brand} href="/" rel="noreferrer">
            <span className={styles.brandMark} aria-hidden="true">✳</span>
            {t.brand}
          </a>
          <button type="button" className={styles.langToggle} onClick={switchLang}
            lang={lang === "ar" ? "en" : "ar"}>
            {t.switchLang}
          </button>
        </div>

        {phase.kind === "loading" && (
          <div className={styles.skeleton} role="status" aria-label={t.loading}>
            <div className={styles.skeletonBar} style={{ height: 168 }} />
            <div className={styles.skeletonBar} style={{ height: 120 }} />
            <div className={styles.skeletonBar} style={{ height: 96 }} />
            <p className={styles.footerNote}>{t.loading}</p>
          </div>
        )}

        {phase.kind === "error" && (
          <TokenStateCard kind={phase.error} t={t} lang={lang}
            onRetry={() => void load()} />
        )}

        {appt && state && (
          <>
            <Ticket appt={appt} t={t} lang={lang} salonName={salonName} state={state} />
            {state === "active" && panel === "main" && (
              <QueuePosition token={token} lang={lang} />
            )}
            {state === "active" && appt.depositStatus === "awaiting" && (
              <p className={styles.footerNote} role="note">
                {lang === "en"
                  ? `Deposit awaiting: transfer ${appt.depositAmountSar ?? ""} SAR directly to the salon${appt.depositDeadline ? ` before ${new Date(appt.depositDeadline).toLocaleString("en-GB", { timeZone: appt.timezone || "Asia/Riyadh" })}` : ""} and send them the notice. Your appointment confirms once the salon confirms receipt; if the deadline passes, the hold cancels automatically.`
                  : `بانتظار العربون: حوّلي ${appt.depositAmountSar ?? ""} ر.س إلى الصالون نفسه مباشرة${appt.depositDeadline ? ` قبل ${new Date(appt.depositDeadline).toLocaleString("ar-SA-u-ca-gregory", { timeZone: appt.timezone || "Asia/Riyadh" })}` : ""} وأرسلي له الإشعار. يثبت موعدك عند تأكيد الصالون الاستلام، وإن انتهت المهلة يُلغى الحجز تلقائياً.`}
                {appt.depositInstructions ? <>{" "}{appt.depositInstructions}</> : null}
              </p>
            )}
            {state === "active" && appt.depositStatus === "confirmed" && (
              <p className={styles.footerNote} role="note">
                {lang === "en" ? "Deposit confirmed by the salon ✓" : "أكّد الصالون استلام العربون ✓"}
              </p>
            )}

            {panel === "cancelled" ? (
              <section className={styles.stateCard} role="status">
                <span className={`${styles.stateMark} ${styles.stateMarkOk}`} aria-hidden="true">✓</span>
                <h1>{t.cancelledTitle}</h1>
                <p>{t.cancelledBody}</p>
                {salonPageHref && (
                  <div className={styles.stateActions}>
                    <a className={styles.btnPrimary} href={salonPageHref} rel="noreferrer">{t.bookAgain}</a>
                  </div>
                )}
              </section>
            ) : panel === "rescheduled" ? (
              <section className={styles.stateCard} role="status">
                <span className={`${styles.stateMark} ${styles.stateMarkOk}`} aria-hidden="true">✓</span>
                <h1>{t.rescheduledTitle}</h1>
                <p>{t.rescheduledBody}</p>
                <div className={styles.stateActions}>
                  <button type="button" className={styles.btnPrimary}
                    onClick={() => setPanel("main")}>{t.manageTitle}</button>
                </div>
              </section>
            ) : state !== "active" ? (
              <section className={styles.stateCard} role="status">
                <span className={styles.stateMark} aria-hidden="true">
                  {state === "completed" ? "✓" : state === "cancelled" ? "✕" : "◷"}
                </span>
                <h1>{
                  state === "completed" ? t.completedTitle
                  : state === "cancelled" ? t.cancelledStateTitle
                  : state === "no_show" ? t.noShowTitle
                  : t.expiredTitle
                }</h1>
                <p>{
                  state === "completed" ? t.completedBody
                  : state === "cancelled" ? t.cancelledStateBody
                  : state === "no_show" ? t.noShowBody
                  : t.expiredBody
                }</p>
                {(state === "cancelled" || state === "expired") && (
                  <div className={styles.terminalDetail}>
                    <p>{
                      appt.cancellationCode && t.cancellationCodes[appt.cancellationCode]
                        ? t.cancellationCodes[appt.cancellationCode]
                        : appt.cancellationActor === "salon" ? t.cancelledBySalon
                        : appt.cancellationActor === "system" ? t.cancelledBySystem
                        : t.cancelledByClient
                    }</p>
                    {appt.cancellationReason && (
                      <p><strong>{t.cancellationReasonLabel}:</strong> {appt.cancellationReason}</p>
                    )}
                    {appt.cancelledAt && (
                      <p><strong>{t.cancelledAtLabel}:</strong>{" "}
                        {dayLabelFromKey(dayKeyInTz(appt.cancelledAt, appt.timezone), lang, appt.timezone)}
                        {" · "}{timeLabel(appt.cancelledAt, lang, appt.timezone)}
                      </p>
                    )}
                  </div>
                )}
                {(salonPageHref || waHref) && (
                  <div className={styles.stateActions}>
                    {salonPageHref && (
                      <a className={styles.btnPrimary} href={salonPageHref} rel="noreferrer">{t.bookAgain}</a>
                    )}
                    {waHref && (
                      <a className={styles.btnSecondary} href={waHref}
                        target="_blank" rel="noreferrer noopener">{t.whatsappSalon}</a>
                    )}
                  </div>
                )}
              </section>
            ) : panel === "cancel" ? (
              <section className={styles.panel} aria-label={t.cancelTitle}>
                <h2>{t.cancelTitle}</h2>
                <p className={styles.panelHint}>{t.cancelHint}</p>
                {appt.group && (
                  <fieldset className={styles.field}>
                    <legend>{lang === "en"
                      ? "What exactly do you want to cancel?"
                      : "ما الذي تريد إلغاءه بالضبط؟"}</legend>
                    <label className={styles.cancelScopeRow}>
                      <input type="radio" name="cancel-scope" value="selected"
                        checked={cancelScope === "selected"}
                        onChange={() => setCancelScope("selected")} />
                      <span>{lang === "en"
                        ? "Cancel selected people only"
                        : "إلغاء أشخاص محددين فقط"}</span>
                    </label>
                    {activeGroupParticipants(appt).map((person) => (
                      <label key={person.appointmentId}
                        className={styles.cancelPersonRow}
                        data-disabled={cancelScope !== "selected"}>
                        <input type="checkbox"
                          disabled={cancelScope !== "selected"}
                          checked={cancelSelection.includes(person.appointmentId)}
                          onChange={(e) => setCancelSelection(
                            e.target.checked
                              ? [...cancelSelection, person.appointmentId]
                              : cancelSelection.filter(
                                  (id) => id !== person.appointmentId))} />
                        <span>
                          {person.label
                            || (person.position === 0
                              ? (lang === "en" ? "You" : "أنت")
                              : `${lang === "en" ? "Person" : "الشخص"} ${person.position + 1}`)}
                          {" · "}
                          {lang === "ar" ? person.serviceNameAr
                            : person.serviceNameEn || person.serviceNameAr}
                          {" · "}{timeLabel(person.startsAt, lang, appt.timezone)}
                        </span>
                      </label>
                    ))}
                    <label className={styles.cancelScopeRow}>
                      <input type="radio" name="cancel-scope" value="all"
                        checked={cancelScope === "all"}
                        onChange={() => setCancelScope("all")} />
                      <span>{lang === "en"
                        ? `Cancel the whole group (${activeGroupParticipants(appt).length} people)`
                        : `إلغاء المجموعة كلها (${activeGroupParticipants(appt).length} أشخاص)`}</span>
                    </label>
                    <p className={styles.panelHint} role="status">
                      {cancelScope === null
                        ? (lang === "en"
                            ? "Choose one option above to continue. Nothing is cancelled yet."
                            : "اختر خياراً أعلاه للمتابعة. لم يُلغَ شيء بعد.")
                        : cancelScope === "all"
                          ? (lang === "en"
                              ? "Everyone in the group will be cancelled."
                              : "سيُلغى جميع أفراد المجموعة.")
                          : cancelSelection.length === 0
                            ? (lang === "en"
                                ? "Tick at least one person to cancel."
                                : "حدّد شخصاً واحداً على الأقل لإلغائه.")
                            : (lang === "en"
                                ? `Only the ${cancelSelection.length} selected ${cancelSelection.length === 1 ? "person" : "people"} will be cancelled; the rest stays booked.`
                                : `سيُلغى المحددون فقط (${cancelSelection.length}) وتبقى بقية المجموعة محجوزة.`)}
                    </p>
                  </fieldset>
                )}
                <label className={styles.field}>{t.cancelReason}
                  <textarea rows={3} maxLength={500} value={reason}
                    placeholder={t.cancelReasonPlaceholder}
                    onChange={(e) => setReason(e.target.value)} />
                </label>
                {actionError && <p className={`${styles.notice} ${styles.noticeError}`} role="alert">{actionError}</p>}
                <div className={styles.actionGrid} style={{ marginTop: 16 }}>
                  <button type="button" className={styles.btnGhost} disabled={busy}
                    onClick={() => { setPanel("main"); setActionError(""); }}>
                    {t.keepAppointment}
                  </button>
                  <button type="button" className={styles.btnDanger}
                    disabled={busy || (Boolean(appt.group) && (
                      cancelScope === null
                      || (cancelScope === "selected"
                          && cancelSelection.length === 0)))}
                    onClick={() => void doCancel()}>
                    {busy ? t.cancelling
                      : appt.group && cancelScope === "all"
                        ? (lang === "en" ? "Cancel whole group" : "إلغاء المجموعة كلها")
                        : appt.group && cancelScope === "selected"
                          ? (lang === "en"
                              ? `Cancel selected (${cancelSelection.length})`
                              : `إلغاء المحددين (${cancelSelection.length})`)
                          : t.confirmCancel}
                  </button>
                </div>
              </section>
            ) : panel === "reschedule" ? (
              <ReschedulePanel
                appt={appt} t={t} lang={lang} busy={busy}
                actionError={actionError}
                loadSlots={(dateKey) => appt.group
                  ? adapter!.slotsGroup(dateKey)
                  : adapter!.slots(dateKey)}
                onConfirm={doReschedule}
                onBack={() => { setPanel("main"); setActionError(""); }}
              />
            ) : (
              <section className={styles.panel} aria-label={t.manageTitle}>
                <h2>{t.manageTitle}</h2>
                {cancelSuccess && (
                  <p className={`${styles.notice} ${styles.noticeInfo}`}
                    role="status" style={{ marginBottom: 14 }}>
                    ✓ {cancelSuccess}
                  </p>
                )}
                {(canSelfCancel(appt) || canSelfReschedule(appt)) && (
                  <p className={styles.panelHint}>{t.manageHint}</p>
                )}
                {!appt.salonAvailable && (
                  <p className={`${styles.notice} ${styles.noticeInfo}`} role="status"
                    style={{ marginBottom: 14 }}>
                    <strong>{t.salonUnavailableTitle} — </strong>{t.salonUnavailable}
                  </p>
                )}
                {appt.status === "pending" && (
                  <p className={`${styles.notice} ${styles.noticeInfo}`} role="status"
                    style={{ marginBottom: 14 }}>{t.pendingNote}</p>
                )}
                {actionError && (
                  <p className={`${styles.notice} ${styles.noticeError}`} role="alert"
                    style={{ marginBottom: 14 }}>{actionError}</p>
                )}
                {(canSelfCancel(appt) || canSelfReschedule(appt)) ? (
                  <>
                    <div className={styles.actionGrid}>
                      <button type="button" className={styles.btnPrimary}
                        disabled={!canSelfReschedule(appt)}
                        onClick={() => { setPanel("reschedule"); setActionError(""); }}>
                        {t.reschedule}
                      </button>
                      <button type="button" className={styles.btnSecondary}
                        disabled={!canSelfCancel(appt)}
                        onClick={() => { setPanel("cancel"); setActionError(""); }}>
                        {t.cancel}
                      </button>
                    </div>
                    <p className={styles.policyNote} style={{ marginTop: 16 }}>
                      <span aria-hidden="true">◷</span>
                      <span>{t.policy(appt.cancelNoticeHours, appt.rescheduleNoticeHours)}</span>
                    </p>
                  </>
                ) : (
                  <>
                    <p className={styles.policyNote}>
                      <span aria-hidden="true">◷</span>
                      <span>
                        <strong>{t.outsideWindowTitle} — </strong>
                        {t.outsideWindow(Math.max(appt.cancelNoticeHours, appt.rescheduleNoticeHours))}
                      </span>
                    </p>
                    <div className={styles.contactRow} style={{ marginTop: 16 }}>
                      {appt.salonPhone && (
                        <a className={styles.btnPrimary}
                          href={`tel:${appt.salonPhone.replace(/[^\d+]/g, "")}`}
                          rel="noreferrer">{t.callSalon}</a>
                      )}
                      {waHref && (
                        <a className={styles.btnSecondary} href={waHref}
                          target="_blank" rel="noreferrer noopener">{t.whatsappSalon}</a>
                      )}
                    </div>
                  </>
                )}
                <ToneSettingsPanel
                  storageKey={CLIENT_TONE_KEY}
                  lang={lang}
                  title={t.reminderTitle}
                  help={t.reminderHelp}
                  previewOnEnable={false}
                />
              </section>
            )}

            <p className={styles.footerNote}>{t.privacy}</p>
            <p className={styles.footerNote}>
              {LEGAL_LINKS.map((link) => (
                <span key={link.href}>
                  <a href={lang === "en" ? `${link.href}?lang=en` : link.href} target="_blank" rel="noreferrer">
                    {lang === "en" ? link.en : link.ar}
                  </a>{" · "}
                </span>
              ))}
              <a href={supportWhatsAppUrl(supportMessage(lang))} target="_blank" rel="noreferrer">
                {lang === "en" ? "Menuun support" : "دعم Menuun"}{" "}
                <bdi dir="ltr">{SUPPORT_WHATSAPP_DISPLAY}</bdi>
              </a>
              {" — "}{lang === "en" ? SUPPORT_HOURS.en : SUPPORT_HOURS.ar}
            </p>
          </>
        )}
      </div>
    </main>
  );
}

function Ticket({ appt, t, lang, salonName, state }: {
  appt: ManagedAppointment; t: Copy; lang: Lang;
  salonName: string | null; state: ReturnType<typeof displayState>;
}) {
  const tz = appt.timezone || "Asia/Riyadh";
  const statusKey = state === "active" ? appt.status : state;
  const statusClass =
    statusKey === "confirmed" ? styles.statusConfirmed
    : statusKey === "pending" || statusKey === "reschedule_requested" ? styles.statusPending
    : statusKey === "completed" ? styles.statusCompleted
    : statusKey === "expired" ? styles.statusExpired
    : styles.statusCancelled;
  const hours = hoursUntil(appt.startsAt);
  const countdown = state !== "active" ? null
    : hours >= 48 ? t.inDays(Math.round(hours / 24))
    : hours >= 24 ? t.inDays(1)
    : hours >= 1 ? t.inHours(Math.floor(hours))
    : t.inMinutes(Math.max(0, Math.round(hours * 60)));
  const specialist = lang === "ar"
    ? appt.specialistName
    : appt.specialistNameEn || appt.specialistName;

  return (
    <article className={styles.ticket} aria-label={t.eyebrow}>
      <div className={styles.ticketHead}>
        <p className={styles.eyebrow}>{t.eyebrow}</p>
        <h1 className={styles.salonName}>{salonName || t.brand}</h1>
        <p className={styles.greeting}>
          {state === "active"
            ? (appt.customerName ? t.greeting(appt.customerName) : t.greetingPlain)
            : state === "cancelled" ? t.cancelledStateBody
            : state === "completed" ? t.completedBody
            : state === "no_show" ? t.noShowBody
            : t.expiredBody}
        </p>
        <div className={styles.statusRow}>
          <span className={`${styles.statusPill} ${statusClass}`}>
            {t.statuses[statusKey] || appt.status}
          </span>
          {appt.bookingCode && (
            <span className={styles.bookingCode}>
              {t.bookingCode}: <bdi>{appt.bookingCode}</bdi>
            </span>
          )}
        </div>
      </div>
      <div className={styles.perforation} aria-hidden="true" />
      <div className={styles.whenBlock}>
        <p className={styles.whenDay}>{dayLabelFromKey(dayKeyInTz(appt.startsAt, tz), lang, tz)}</p>
        <p className={styles.whenTime}>
          <bdi dir={lang === "ar" ? "rtl" : "ltr"}>
            {timeLabel(appt.startsAt, lang, tz)}
            {appt.endsAt && <small> – {timeLabel(appt.endsAt, lang, tz)}</small>}
          </bdi>
        </p>
        {countdown && <span className={styles.countdown}>{countdown}</span>}
      </div>
      <dl className={styles.detailGrid}>
        {appt.services.length > 0 && (
          <div className={styles.detailWide}>
            <dt>{t.service}</dt>
            <dd>
              <ul className={styles.serviceList}>
                {appt.services.map((s, i) => (
                  <li key={i}>{lang === "ar" ? s.nameAr : s.nameEn || s.nameAr}</li>
                ))}
              </ul>
            </dd>
          </div>
        )}
        {specialist && (
          <div><dt>{t.specialist}</dt><dd>{specialist}</dd></div>
        )}
        {!appt.group && appt.durationMinutes != null && appt.durationMinutes > 0 && (
          <div><dt>{t.duration}</dt><dd>{appt.durationMinutes} {t.minutes}</dd></div>
        )}
        {!appt.group && appt.priceSar != null && (
          <div>
            <dt>{t.price}</dt>
            <dd className={styles.price}><bdi>{moneyLabel(appt.priceSar, appt.currency, lang)}</bdi></dd>
          </div>
        )}
        {appt.group && (
          <div className={styles.detailWide}>
            <dt>{lang === "en"
              ? `Group booking (${appt.group.participants.length} people)`
              : `حجز جماعي (${appt.group.participants.length} أشخاص)`}</dt>
            <dd>
              <ul className={styles.serviceList}>
                {appt.group.participants.map((person) => (
                  <li key={person.appointmentId}
                    style={person.status === "cancelled"
                      ? { opacity: 0.55, textDecoration: "line-through" }
                      : undefined}>
                    {person.label
                      || (person.position === 0
                        ? (lang === "en" ? "You" : "أنت")
                        : `${lang === "en" ? "Person" : "الشخص"} ${person.position + 1}`)}
                    {" · "}
                    {lang === "ar" ? person.serviceNameAr
                      : person.serviceNameEn || person.serviceNameAr}
                    {" · "}{timeLabel(person.startsAt, lang, tz)}
                    {(lang === "ar" ? person.barberName
                      : person.barberNameEn || person.barberName)
                      ? ` · ${lang === "ar" ? person.barberName
                          : person.barberNameEn || person.barberName}` : ""}
                    {person.status === "cancelled"
                      ? (lang === "en" ? " (cancelled)" : " (ملغي)") : ""}
                  </li>
                ))}
              </ul>
              {appt.group.totalPriceSar != null && (
                <strong>{lang === "en" ? "Group total: " : "إجمالي المجموعة: "}
                  <bdi>{moneyLabel(
                    appt.group.totalPriceSar, appt.currency, lang)}</bdi>
                </strong>
              )}
            </dd>
          </div>
        )}
        {appt.address && (
          <div className={styles.detailWide}><dt>{t.address}</dt><dd>{appt.address}</dd></div>
        )}
      </dl>
      {state === "active" && (() => {
        const directions = buildDirections({
          latitude: appt.latitude, longitude: appt.longitude,
          address: appt.address, googleMapsUrl: appt.googleMapsUrl,
        });
        return directions ? (
          <div style={{ marginTop: 16, display: "grid", gap: 8 }}>
            <a className={styles.btnPrimary} href={directions.href}
              target="_blank" rel="noreferrer noopener">
              ⌖ {t.directions}
            </a>
            <small style={{ textAlign: "center", opacity: 0.75 }}>{t.directionsHint}</small>
          </div>
        ) : null;
      })()}
    </article>
  );
}

function TokenStateCard({ kind, t, lang, onRetry }: {
  kind: ManageErrorKind; t: Copy; lang: Lang; onRetry: () => void;
}) {
  const map: Partial<Record<ManageErrorKind, { mark: string; title: string; body: string }>> = {
    invalid: { mark: "✕", title: t.invalidTitle, body: t.invalidBody },
    revoked: { mark: "↻", title: t.revokedTitle, body: t.revokedBody },
    expired: { mark: "◷", title: t.tokenExpiredTitle, body: t.tokenExpiredBody },
    unavailable: { mark: "◷", title: t.unavailableTitle, body: t.unavailableBody },
    "rate-limited": { mark: "◷", title: t.rateLimitedTitle, body: t.rateLimitedBody },
  };
  const entry = map[kind] || { mark: "!", title: t.loadErrorTitle, body: t.loadErrorBody };
  const retryable = kind === "network" || kind === "unknown" || kind === "rate-limited";
  return (
    <section className={styles.stateCard} role="alert">
      <span className={`${styles.stateMark} ${styles.stateMarkBad}`} aria-hidden="true">{entry.mark}</span>
      <h1>{entry.title}</h1>
      <p>{entry.body}</p>
      {!retryable && <p>{t.invalidContactHint}</p>}
      {/* No dead end: a bad token reveals no salon identity (anti-
          enumeration), so there is no salon to call from here — the
          honest exits are booking again via the salon's own page
          (home) or retrying in case the failure was transient. */}
      <div className={styles.stateActions}>
        {retryable ? (
          <button type="button" className={styles.btnPrimary} onClick={onRetry}>{t.retry}</button>
        ) : (
          <>
            <a className={styles.btnPrimary} href={lang === "en" ? "/?lang=en" : "/"}
              rel="noreferrer">{t.bookNew}</a>
            <button type="button" className={styles.btnSecondary} onClick={onRetry}>
              {t.retry}
            </button>
          </>
        )}
      </div>
    </section>
  );
}

function ReschedulePanel({ appt, t, lang, busy, actionError, loadSlots, onConfirm, onBack }: {
  appt: ManagedAppointment; t: Copy; lang: Lang; busy: boolean;
  actionError: string;
  loadSlots: (dateKey: string) => Promise<ManagedSlot[]>;
  onConfirm: (startsAtIso: string) => Promise<void>;
  onBack: () => void;
}) {
  const tz = appt.timezone || "Asia/Riyadh";
  const today = todayKeyInTz(tz);
  const days = useMemo(
    () => Array.from({ length: 14 }, (_, i) => addDaysToKey(today, i)),
    [today],
  );
  const [day, setDay] = useState(() => {
    const current = dayKeyInTz(appt.startsAt, tz);
    return current >= today ? current : today;
  });
  const [slots, setSlots] = useState<ManagedSlot[] | null>(null);
  const [slotsError, setSlotsError] = useState(false);
  const [selected, setSelected] = useState("");
  const stripRef = useRef<HTMLDivElement>(null);

  const fetchSlots = useCallback(async (dateKey: string) => {
    setSlots(null); setSlotsError(false); setSelected("");
    try {
      setSlots(await loadSlots(dateKey));
    } catch {
      setSlotsError(true);
      setSlots([]);
    }
  }, [loadSlots]);

  useEffect(() => { void fetchSlots(day); }, [day, fetchSlots]);

  // Keep the chosen day visible in the strip on phones.
  useEffect(() => {
    stripRef.current
      ?.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  }, [day]);

  const weekday = (key: string) =>
    new Intl.DateTimeFormat(lang === "ar" ? "ar-SA" : "en-GB", { weekday: "short", timeZone: tz })
      .format(new Date(key + "T12:00:00Z"));

  return (
    <section className={styles.panel} aria-label={t.rescheduleTitle}>
      <h2>{appt.group
        ? (lang === "en" ? "Reschedule everyone" : "إعادة جدولة الجميع")
        : t.rescheduleTitle}</h2>
      <p className={styles.panelHint}>{appt.group
        ? (lang === "en"
            ? "The new time moves the whole group together. Times show start–end and how you will be scheduled."
            : "الوقت الجديد ينقل المجموعة كلها معاً. الأوقات تعرض البداية–النهاية وطريقة الترتيب.")
        : t.rescheduleHint}</p>

      <p className={styles.field} style={{ marginBottom: 8 }}>{t.pickDay}</p>
      <div className={styles.dayStrip} ref={stripRef} role="group" aria-label={t.pickDay}>
        {days.map((key) => (
          <button key={key} type="button" className={
              styles.dayChip + (key === today ? ` ${styles.isToday}` : "")}
            aria-pressed={day === key}
            aria-label={dayLabelFromKey(key, lang, tz)}
            onClick={() => setDay(key)}>
            <small>{key === today ? t.today : weekday(key)}</small>
            <strong>{Number(key.slice(8, 10))}</strong>
          </button>
        ))}
      </div>
      <label className={styles.field} style={{ marginTop: 10 }}>
        <span className="appt-sr-only">{t.pickDay}</span>
        <input type="date" value={day} min={today} max={addDaysToKey(today, 90)}
          onChange={(e) => e.target.value && setDay(e.target.value)} />
      </label>

      <p className={styles.field} style={{ margin: "18px 0 10px" }}>{t.pickTime}</p>
      {slots === null ? (
        <p className={styles.panelHint} role="status">{t.loadingSlots}</p>
      ) : slotsError ? (
        <div>
          <p className={`${styles.notice} ${styles.noticeError}`} role="alert">{t.slotsError}</p>
          <button type="button" className={styles.btnGhost} style={{ marginTop: 12 }}
            onClick={() => void fetchSlots(day)}>{t.retry}</button>
        </div>
      ) : slots.length === 0 ? (
        <p className={styles.panelHint} role="status">{t.noSlots}</p>
      ) : (
        <div className={styles.slotGrid} role="group" aria-label={t.pickTime}>
          {slots.map((slot) => (
            <button key={slot.startsAt} type="button" className={styles.slotBtn}
              aria-pressed={selected === slot.startsAt}
              onClick={() => setSelected(slot.startsAt)}>
              <strong>{timeLabel(slot.startsAt, lang, tz)}
                {slot.endsAt ? ` – ${timeLabel(slot.endsAt, lang, tz)}` : ""}
              </strong>
              {slot.modeUsed && <small>{slot.modeUsed === "parallel"
                ? (lang === "en" ? "Same time, different specialists"
                   : "نفس الوقت، مختصون مختلفون")
                : (lang === "en" ? "One after another, same specialist"
                   : "واحداً بعد الآخر، نفس المختص")}</small>}
              {slot.totalPriceSar != null && slot.totalPriceSar > 0 && (
                <small>{moneyLabel(slot.totalPriceSar, appt.currency, lang)}</small>
              )}
              {slot.specialistName && <small>{slot.specialistName}</small>}
            </button>
          ))}
        </div>
      )}

      {actionError && (
        <p className={`${styles.notice} ${styles.noticeError}`} role="alert"
          style={{ marginTop: 16 }}>{actionError}</p>
      )}
      <div className={styles.actionGrid} style={{ marginTop: 18 }}>
        <button type="button" className={styles.btnGhost} disabled={busy} onClick={onBack}>
          {t.back}
        </button>
        <button type="button" className={styles.btnPrimary} disabled={busy || !selected}
          onClick={() => {
            void onConfirm(selected).catch(() => { void fetchSlots(day); });
          }}>
          {busy ? t.rescheduling
            : appt.group
              ? (lang === "en" ? "Move everyone to this time"
                 : "نقل الجميع إلى هذا الوقت")
              : t.confirmReschedule}
        </button>
      </div>
    </section>
  );
}
