"use client";

// Specialist schedule (batch 3): weekly hours, time off / exceptions,
// linked services with a per-service buffer, and an honest
// "when will they appear bookable" summary.
//
// DATA CONTRACT (aligned with the batch-3 migration being built in
// parallel, supabase/migrations/20270101090000_batch3_appointments.sql):
// - weekday: 0 = Sunday .. 6 = Saturday (extract(dow), as business_hours).
// - Read directly (RLS-scoped), each query isolated so a missing table
//   degrades only its own section:
//     barber_weekly_hours(salon_id, barber_id, weekday, opens_at,
//       closes_at, is_off)  unique(salon_id, barber_id, weekday)
//     barber_time_off(id, salon_id, barber_id, starts_at, ends_at, reason)
//       timestamptz range [starts_at, ends_at); the UI's whole-day dates
//       map to local midnight .. midnight after the last day.
//     barber_services(salon_id, barber_id, service_id)
//     services.buffer_minutes (0..120): prep gap kept AFTER an appointment
//       of that service before the next booking may start. It is a
//       per-SERVICE value (all specialists), passed in via the services
//       prop; if the prop carries no buffer_minutes, buffer editing is
//       disabled with an honest note.
// - Backend availability semantics (private.barber_available /
//   barber_offers_services) the summary below mirrors honestly:
//     * No barber_weekly_hours rows at all => the specialist follows salon
//       business_hours. Any rows => only open rows count.
//     * No barber_services mapping anywhere in the salon => every
//       specialist offers every service. Once a mapping exists it is
//       authoritative, so zero links then means shown for nothing.
//     * Bookable only when active, inside specialist hours INTERSECT salon
//       hours, not in time off, free of overlapping appointments + buffer.
// - Writes (batch-3 migration, section 10 + existing manager RLS):
//     set_barber_weekly_hours(p_salon_id, p_barber_id, p_rows jsonb)
//       owner/manager; replaces ALL weekly rows atomically; p_rows:
//       [{weekday, is_off, opens_at, closes_at}] (max 7). p_rows = []
//       deletes the personal schedule -> back to following salon hours.
//       Errors: INVALID_WEEKLY_HOURS, BARBER_NOT_AVAILABLE,
//       SALON_ROLE_REQUIRED. No clash check vs existing appointments:
//       changing hours never cancels bookings, it only stops new ones.
//     add_barber_time_off(p_salon_id, p_barber_id, p_starts_at, p_ends_at,
//       p_reason) owner/manager, or specialist for themselves; returns
//       {id, ..., conflicting_appointments} — surfaced in the UI.
//     remove_barber_time_off(p_salon_id, p_time_off_id)
//     Service links + buffers have no RPC: direct writes under the
//     existing manager RLS policies (barber_services insert/delete,
//     services.buffer_minutes update). Save is therefore three writes,
//     not one transaction: the UI reports partial failure honestly and
//     reloads the saved state instead of pretending all-or-nothing.
// Before the batch-3 migration these tables/RPCs may not exist: sections
// show an honest "not enabled yet" state and saving is disabled — never a
// fake success.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CalendarClock,
  CalendarOff,
  Copy,
  Info,
  RotateCcw,
  Save,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import styles from "./batch3-schedule-clients.module.css";

export type ScheduleSpecialist = {
  id: string;
  display_name: string;
  display_name_en?: string | null;
  is_active: boolean;
};
export type ScheduleService = {
  id: string;
  name_ar: string;
  name_en: string | null;
  is_active: boolean;
  duration_minutes: number;
  buffer_minutes?: number | null;
};
export type SalonHour = {
  weekday: number;
  opens_at: string | null;
  closes_at: string | null;
  is_closed: boolean;
};

type Lang = "ar" | "en";
type DayState = { weekday: number; closed: boolean; opens: string; closes: string };
type TimeOff = { id: string; starts_at: string; ends_at: string; reason: string };

const BUFFER_CHOICES = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120];

const copy = {
  ar: {
    title: "جدولة المختص",
    intro:
      "حدّد ساعات كل مختص وإجازاته والخدمات التي يقدمها. يظهر المختص متاحاً للحجز فقط داخل هذه الساعات، ومتقاطعةً مع ساعات الصالون، وللخدمات المرتبطة به.",
    specialist: "المختص",
    inactive: "غير نشط",
    noSpecialists: "لا يوجد مختصون بعد",
    noSpecialistsHint:
      "أضف مختصاً من قسم «الملفات» في تبويب الفريق أولاً، ثم ارجع هنا لضبط ساعاته وخدماته.",
    loading: "جارٍ تحميل جدولة المختص…",
    loadError: "تعذر تحميل الجدولة.",
    retry: "إعادة المحاولة",
    readonly:
      "دورك الحالي للاطّلاع فقط في الجدولة؛ التعديل للمالك أو المدير. ما تراه هو الجدولة المحفوظة.",
    hoursTitle: "الساعات الأسبوعية",
    hoursHint:
      "أغلق اليوم كاملاً أو حدّد وقت البدء والانتهاء. «نسخ لباقي الأسبوع» يطبّق ساعات هذا اليوم على الأيام الستة الأخرى — راجعها قبل الحفظ.",
    closedDay: "مغلق هذا اليوم",
    opens: "يبدأ",
    closes: "ينتهي",
    copyDay: "نسخ لباقي الأسبوع",
    copyDone: "نُسخت ساعات اليوم لباقي الأسبوع. راجع الأيام ثم احفظ.",
    invalidRange: "وقت الانتهاء يجب أن يكون بعد وقت البدء.",
    startFromSalon: "ابدأ من ساعات الصالون",
    startFromSalonHint:
      "لا توجد جدولة خاصة محفوظة لهذا المختص، فهو يتبع ساعات الصالون حالياً ويظهر متاحاً ضمنها. الأيام أدناه تعرض ساعات الصالون؛ عدّلها واحفظ لإنشاء جدولته الخاصة.",
    noSavedHours: "لا توجد جدولة خاصة محفوظة لهذا المختص، فهو يتبع ساعات الصالون حالياً. عدّل الأيام واحفظ لإنشاء جدولته الخاصة.",
    hoursUnavailable:
      "جدولة المختصين غير مفعّلة بعد — فعّل الدفعة 3 (تحديث قاعدة البيانات) ثم أعد المحاولة. لن يُحفظ أي تعديل قبل ذلك.",
    servicesTitle: "الخدمات المرتبطة وفاصل التحضير",
    servicesHint:
      "اختر كل الخدمات التي يقدمها هذا المختص. فاصل التحضير خاص بالخدمة نفسها وينطبق على كل المختصين: وقت يُحجز بعد كل موعد منها (تنظيف/تجهيز) قبل أن يبدأ الموعد التالي.",
    linkedCount: (n: number) => `مرتبط بـ ${n} خدمة`,
    selectAllActive: "تحديد كل النشطة",
    clearAll: "إلغاء الكل",
    buffer: "فاصل بعد الموعد",
    bufferNone: "بدون فاصل",
    minutes: (n: number) => `${n} دقيقة`,
    duration: (n: number) => `المدة ${n} دقيقة`,
    serviceInactive: "خدمة غير نشطة — لن تظهر للحجز حتى تُفعَّل",
    noServices: "لا توجد خدمات بعد. أضف خدمة من تبويب الخدمات أولاً، ثم اربطها بالمختص هنا.",
    bufferUnavailable:
      "قيم فاصل التحضير غير متاحة في هذه الشاشة بعد؛ يمكنك ربط الخدمات، ويُضبط الفاصل عند تمرير قيمه من قاعدة البيانات.",
    linksUnavailable:
      "ربط الخدمات بالمختص غير متاح حالياً من قاعدة البيانات؛ لن تُحفظ تغييرات الربط حتى يُفعَّل.",
    timeOffTitle: "الإجازات والاستثناءات",
    timeOffHint:
      "إجازة أو غياب بتاريخ محدد يمنع الحجز عند هذا المختص في تلك الأيام، حتى لو كانت ساعاته الأسبوعية مفتوحة. المواعيد المحجوزة مسبقاً في تلك الفترة لا تُلغى تلقائياً — راجعها وأعد جدولتها بنفسك.",
    timeOffEmpty: "لا توجد إجازات أو استثناءات مسجلة لهذا المختص.",
    from: "من تاريخ",
    to: "إلى تاريخ",
    reason: "السبب",
    reasonPlaceholder: "مثال: إجازة سنوية، دورة تدريبية، ظرف عائلي",
    addTimeOff: "إضافة الإجازة",
    addingTimeOff: "جارٍ الإضافة…",
    timeOffAdded: "أُضيفت الإجازة ولن يُقبل حجز جديد عنده في تلك الأيام.",
    timeOffInvalidDates: "تاريخ الانتهاء يجب أن يكون في يوم البدء أو بعده.",
    timeOffReasonRequired: "اكتب سبباً مختصراً للإجازة (حرفان على الأقل).",
    timeOffUnavailable:
      "تسجيل الإجازات غير مفعّل بعد — فعّل الدفعة 3 (تحديث قاعدة البيانات) ثم أعد المحاولة.",
    deleteTimeOff: "حذف",
    confirmDeleteTimeOff: "تأكيد الحذف؟ سيعود متاحاً للحجز في تلك الأيام.",
    cancel: "إلغاء",
    timeOffDeleted: "حُذفت الإجازة.",
    past: "انتهت",
    summaryTitle: "متى يظهر متاحاً للحجز؟",
    summaryPreview: "هذه معاينة لتعديلاتك غير المحفوظة بعد — لن تتغير صفحة الحجز حتى تحفظ.",
    summarySaved: "هذا ملخص الجدولة المحفوظة حالياً.",
    summaryClosed: "مغلق — لا يظهر للحجز",
    summaryNote:
      "الأوقات الفعلية المعروضة للعملاء تتأثر أيضاً بالمواعيد المحجوزة وفاصل التحضير ومهلة الحجز المسبق إن وُجدت؛ هذا الملخص يشرح قواعد الجدولة لا كل خانة زمنية.",
    warnInactive:
      "هذا المختص غير نشط، فلن يظهر للحجز إطلاقاً حتى يُفعَّل من ملفه في الفريق — مهما كانت ساعاته.",
    warnNoDays: "كل الأيام مغلقة، فلن يظهر متاحاً في أي يوم.",
    warnNoServices: "لا توجد خدمة مرتبطة به، فلن يظهر عند اختيار أي خدمة حتى تربط خدمة واحدة على الأقل.",
    warnSalonClosed: (day: string) =>
      `يوم ${day}: الصالون مغلق، فلا يظهر للحجز رغم أن ساعات المختص مفتوحة.`,
    warnClipped: (day: string, range: string) =>
      `يوم ${day}: ساعات المختص تتجاوز ساعات الصالون، فيظهر فقط ضمن ${range}.`,
    warnUpcomingOff: (range: string, reason: string) =>
      `إجازة قادمة ${range} (${reason}) — لا حجوزات جديدة عنده في تلك الأيام.`,
    bufferEffect: (n: number) =>
      `يُحجز فاصل تحضير حتى ${n} دقيقة بعد بعض مواعيده، فقد تبدو خانات قريبة من موعد محجوز غير متاحة رغم أنها داخل ساعات عمله.`,
    save: "حفظ الجدولة",
    saving: "جارٍ الحفظ…",
    saved: "حُفظت الجدولة وستنعكس على صفحة الحجز.",
    unsaved: "لديك تغييرات غير محفوظة في الجدولة.",
    reset: "التراجع عن التعديلات",
    clearSchedule: "إلغاء الجدولة الخاصة واتباع ساعات الصالون",
    clearScheduleConfirm: "تأكيد: ستُحذف ساعات هذا المختص الخاصة ويتبع ساعات الصالون. روابط خدماته وإجازاته تبقى كما هي.",
    clearScheduleDone: "أُلغيت الجدولة الخاصة؛ يتبع المختص الآن ساعات الصالون.",
    noMappingAnywhere:
      "لا يوجد ربط خدمات بالمختصين في الصالون بعد، لذا يظهر كل مختص لكل خدمة. أول ربط تحفظه يجعل الربط هو المرجع: من لا خدمة مرتبطة به لن يظهر لأي خدمة.",
    saveInvalid: "صحّح الأيام المميزة أولاً: وقت الانتهاء يجب أن يكون بعد وقت البدء.",
    savePartial:
      "حُفظ جزء من التعديلات وتعذر حفظ الباقي؛ أعدنا تحميل الجدولة المحفوظة لترى الوضع الفعلي. راجع ثم أعد المحاولة.",
    timeOffConflicts: (n: number) =>
      `تنبيه: توجد ${n} مواعيد محجوزة مسبقاً داخل هذه الإجازة. لم تُلغَ تلقائياً — راجعها وأعد جدولتها أو ألغها بنفسك.`,
    saveFailed: "تعذر حفظ الجدولة. لم يتغير شيء محفوظ؛ أعد المحاولة.",
    days: ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"],
  },
  en: {
    title: "Specialist schedule",
    intro:
      "Set each specialist's hours, time off and services. A specialist appears bookable only inside these hours, intersected with salon hours, and only for linked services.",
    specialist: "Specialist",
    inactive: "Inactive",
    noSpecialists: "No specialists yet",
    noSpecialistsHint:
      "Add a specialist from Profiles in the Team tab first, then come back to set their hours and services.",
    loading: "Loading the specialist schedule…",
    loadError: "Could not load the schedule.",
    retry: "Retry",
    readonly:
      "Your role can only view the schedule; editing is for the owner or manager. You are seeing the saved schedule.",
    hoursTitle: "Weekly hours",
    hoursHint:
      "Close a whole day or set start and end times. “Copy to rest of week” applies this day's hours to the other six days — review them before saving.",
    closedDay: "Closed this day",
    opens: "Starts",
    closes: "Ends",
    copyDay: "Copy to rest of week",
    copyDone: "Copied this day to the rest of the week. Review the days, then save.",
    invalidRange: "End time must be after start time.",
    startFromSalon: "Start from salon hours",
    startFromSalonHint:
      "No saved personal schedule for this specialist, so they currently follow salon hours and appear bookable within them. The days below show salon hours; adjust and save to create their own schedule.",
    noSavedHours: "No saved personal schedule for this specialist, so they currently follow salon hours. Adjust the days and save to create their own schedule.",
    hoursUnavailable:
      "Specialist scheduling is not enabled yet — activate batch 3 (database update), then try again. Nothing will be saved before that.",
    servicesTitle: "Linked services & prep buffer",
    servicesHint:
      "Select every service this specialist offers. The prep buffer belongs to the service itself and applies to every specialist: time kept after each such appointment (cleanup/setup) before the next booking may start.",
    linkedCount: (n: number) => `Linked to ${n} service${n === 1 ? "" : "s"}`,
    selectAllActive: "Select all active",
    clearAll: "Clear all",
    buffer: "Buffer after appointment",
    bufferNone: "No buffer",
    minutes: (n: number) => `${n} min`,
    duration: (n: number) => `${n} min duration`,
    serviceInactive: "Inactive service — will not appear for booking until activated",
    noServices: "No services yet. Add a service in the Services tab first, then link it here.",
    bufferUnavailable:
      "Prep-buffer values are not available on this screen yet; you can link services, and buffers can be set once their values are passed from the database.",
    linksUnavailable:
      "Linking services to a specialist is not available from the database right now; link changes will not be saved until it is enabled.",
    timeOffTitle: "Time off & exceptions",
    timeOffHint:
      "Dated time off blocks new bookings with this specialist on those days, even if weekly hours are open. Appointments already booked in that period are not cancelled automatically — review and reschedule them yourself.",
    timeOffEmpty: "No time off or exceptions recorded for this specialist.",
    from: "From date",
    to: "To date",
    reason: "Reason",
    reasonPlaceholder: "e.g. annual leave, training course, family matter",
    addTimeOff: "Add time off",
    addingTimeOff: "Adding…",
    timeOffAdded: "Time off added; no new bookings will be accepted with them on those days.",
    timeOffInvalidDates: "End date must be on or after the start date.",
    timeOffReasonRequired: "Write a short reason for the time off (at least 2 characters).",
    timeOffUnavailable:
      "Recording time off is not enabled yet — activate batch 3 (database update), then try again.",
    deleteTimeOff: "Delete",
    confirmDeleteTimeOff: "Confirm delete? They become bookable again on those days.",
    cancel: "Cancel",
    timeOffDeleted: "Time off deleted.",
    past: "Ended",
    summaryTitle: "When will they appear bookable?",
    summaryPreview: "This previews your unsaved changes — the booking page will not change until you save.",
    summarySaved: "This summarises the currently saved schedule.",
    summaryClosed: "Closed — not shown for booking",
    summaryNote:
      "Actual slots shown to clients also depend on existing bookings, prep buffers and any booking lead time; this summary explains the schedule rules, not every time slot.",
    warnInactive:
      "This specialist is inactive, so they will not appear for booking at all until activated from their team profile — whatever their hours.",
    warnNoDays: "Every day is closed, so they will not appear available on any day.",
    warnNoServices: "No service is linked, so they will not appear for any service until you link at least one.",
    warnSalonClosed: (day: string) =>
      `${day}: the salon is closed, so they are not shown even though their own hours are open.`,
    warnClipped: (day: string, range: string) =>
      `${day}: their hours exceed salon hours, so they appear only within ${range}.`,
    warnUpcomingOff: (range: string, reason: string) =>
      `Upcoming time off ${range} (${reason}) — no new bookings with them on those days.`,
    bufferEffect: (n: number) =>
      `A prep buffer of up to ${n} minutes is kept after some of their appointments, so slots near a booked appointment may look unavailable even inside working hours.`,
    save: "Save schedule",
    saving: "Saving…",
    saved: "Schedule saved; it will reflect on the booking page.",
    unsaved: "You have unsaved schedule changes.",
    reset: "Discard changes",
    clearSchedule: "Remove personal schedule, follow salon hours",
    clearScheduleConfirm: "Confirm: this specialist's own hours will be deleted and they will follow salon hours. Their service links and time off stay as they are.",
    clearScheduleDone: "Personal schedule removed; the specialist now follows salon hours.",
    noMappingAnywhere:
      "No specialist-service links exist in the salon yet, so every specialist appears for every service. The first links you save make linking authoritative: a specialist with no linked service will then appear for none.",
    saveInvalid: "Fix the highlighted days first: end time must be after start time.",
    savePartial:
      "Part of the changes saved and the rest could not; we reloaded the saved schedule so you see the actual state. Review and try again.",
    timeOffConflicts: (n: number) =>
      `Warning: ${n} existing booking(s) fall inside this time off. They were not cancelled automatically — review, reschedule or cancel them yourself.`,
    saveFailed: "Could not save the schedule. Nothing saved changed; try again.",
    days: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  },
} as const;

function isMissingBackend(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const message = error.message || "";
  return (
    error.code === "PGRST202" ||
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    error.code === "42883" ||
    /does not exist|schema cache|Could not find the (table|function)/i.test(message)
  );
}
const hhmm = (value: string | null | undefined) => (value ? value.slice(0, 5) : "");
const toMinutes = (value: string) => {
  const [h, m] = value.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : NaN;
};
const fromMinutes = (value: number) =>
  `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
const localDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
// [starts_at, ends_at) whole-day range -> inclusive local dates for display.
const timeOffRange = (off: TimeOff) => {
  const start = localDate(new Date(off.starts_at));
  const end = localDate(new Date(new Date(off.ends_at).getTime() - 1));
  return start === end ? start : `${start} → ${end}`;
};
const emptyWeek = (): DayState[] =>
  Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    closed: true,
    opens: "10:00",
    closes: "22:00",
  }));

export default function SpecialistSchedule({
  db,
  salonId,
  lang,
  canEdit,
  specialists,
  services,
  salonHours,
}: {
  db: SupabaseClient | null;
  salonId: string;
  lang: Lang;
  canEdit: boolean;
  specialists: ScheduleSpecialist[];
  services: ScheduleService[];
  salonHours?: SalonHour[];
}) {
  const t = copy[lang];
  const [selectedId, setSelectedId] = useState<string>("");
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [hoursAvailable, setHoursAvailable] = useState(true);
  const [timeOffAvailable, setTimeOffAvailable] = useState(true);
  const [linksAvailable, setLinksAvailable] = useState(true);
  const [bufferAvailable, setBufferAvailable] = useState(true);
  const [hasSavedHours, setHasSavedHours] = useState(false);
  const [days, setDays] = useState<DayState[]>(emptyWeek);
  // Linked service ids for this specialist (value unused, key presence is
  // the link). Buffers are per-service and tracked separately.
  const [links, setLinks] = useState<Record<string, number>>({});
  const [buffers, setBuffers] = useState<Record<string, number>>({});
  const [anyMapping, setAnyMapping] = useState(true);
  const [confirmClear, setConfirmClear] = useState(false);
  const [savedSnapshot, setSavedSnapshot] = useState("");
  const [savedLinkIds, setSavedLinkIds] = useState<string[]>([]);
  const [timeOff, setTimeOff] = useState<TimeOff[]>([]);
  const [offForm, setOffForm] = useState({ starts_on: "", ends_on: "", reason: "" });
  const [offBusy, setOffBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ kind: "info" | "success" | "warning" | "danger"; text: string } | null>(null);
  const loadSeq = useRef(0);

  const specialist = useMemo(
    () => specialists.find((s) => s.id === selectedId) || null,
    [specialists, selectedId],
  );

  useEffect(() => {
    if (!specialists.length) {
      setSelectedId("");
      return;
    }
    if (!specialists.some((s) => s.id === selectedId)) {
      setSelectedId((specialists.find((s) => s.is_active) || specialists[0]).id);
    }
  }, [specialists, selectedId]);

  const snapshot = useCallback(
    (
      nextDays: DayState[],
      nextLinks: Record<string, number>,
      nextBuffers: Record<string, number>,
    ) =>
      JSON.stringify({
        days: nextDays.map((d) => [d.weekday, d.closed, d.closed ? null : d.opens, d.closed ? null : d.closes]),
        links: Object.keys(nextLinks).sort(),
        buffers: Object.entries(nextBuffers).sort(([a], [b]) => a.localeCompare(b)),
      }),
    [],
  );

  useEffect(() => {
    if (!db || !salonId || !selectedId) return;
    const seq = ++loadSeq.current;
    const live = () => loadSeq.current === seq;
    setLoading(true);
    setLoadError(false);
    setNotice(null);
    setConfirmDeleteId(null);
    (async () => {
      const [hoursRes, offRes, linksRes, mappingRes] = await Promise.all([
        db
          .from("barber_weekly_hours")
          .select("weekday,opens_at,closes_at,is_off")
          .eq("salon_id", salonId)
          .eq("barber_id", selectedId),
        db
          .from("barber_time_off")
          .select("id,starts_at,ends_at,reason")
          .eq("salon_id", salonId)
          .eq("barber_id", selectedId)
          .order("starts_at", { ascending: true }),
        db
          .from("barber_services")
          .select("service_id")
          .eq("salon_id", salonId)
          .eq("barber_id", selectedId),
        // Salon-wide: no mapping anywhere => everyone offers everything.
        db.from("barber_services").select("barber_id").eq("salon_id", salonId).limit(1),
      ]);
      if (!live()) return;

      let hardError = false;
      const nextDays = emptyWeek();
      let savedHours = false;
      if (hoursRes.error) {
        if (isMissingBackend(hoursRes.error)) setHoursAvailable(false);
        else hardError = true;
      } else {
        setHoursAvailable(true);
        for (const row of (hoursRes.data || []) as {
          weekday: number;
          opens_at: string | null;
          closes_at: string | null;
          is_off: boolean;
        }[]) {
          if (row.weekday < 0 || row.weekday > 6) continue;
          savedHours = true;
          nextDays[row.weekday] = {
            weekday: row.weekday,
            closed: row.is_off,
            opens: hhmm(row.opens_at) || "10:00",
            closes: hhmm(row.closes_at) || "22:00",
          };
        }
      }
      // No personal rows => follows salon hours (backend fallback). Show
      // salon hours as the current effective schedule, not "closed".
      if (!savedHours && salonHours?.length) {
        for (const salon of salonHours) {
          if (salon.weekday < 0 || salon.weekday > 6) continue;
          nextDays[salon.weekday] = {
            weekday: salon.weekday,
            closed: salon.is_closed,
            opens: hhmm(salon.opens_at) || "10:00",
            closes: hhmm(salon.closes_at) || "22:00",
          };
        }
      }
      setHasSavedHours(savedHours);
      setDays(nextDays);

      if (offRes.error) {
        if (isMissingBackend(offRes.error)) {
          setTimeOffAvailable(false);
          setTimeOff([]);
        } else hardError = true;
      } else {
        setTimeOffAvailable(true);
        setTimeOff(
          ((offRes.data || []) as TimeOff[])
            .filter((r) => r && r.id)
            .map((r) => ({ ...r, reason: r.reason || "" })),
        );
      }

      let nextLinks: Record<string, number> = {};
      if (linksRes.error) {
        if (isMissingBackend(linksRes.error)) setLinksAvailable(false);
        else hardError = true;
      } else {
        setLinksAvailable(true);
        nextLinks = Object.fromEntries(
          ((linksRes.data || []) as { service_id: string }[]).map((r) => [r.service_id, 0]),
        );
      }
      setLinks(nextLinks);
      setAnyMapping(
        mappingRes.error ? true : ((mappingRes.data || []) as unknown[]).length > 0,
      );
      const nextBuffers = Object.fromEntries(
        services
          .filter((svc) => typeof svc.buffer_minutes === "number")
          .map((svc) => [svc.id, Math.min(120, Math.max(0, svc.buffer_minutes as number))]),
      );
      setBuffers(nextBuffers);
      setBufferAvailable(Object.keys(nextBuffers).length > 0);
      setSavedSnapshot(snapshot(nextDays, nextLinks, nextBuffers));
      setSavedLinkIds(Object.keys(nextLinks));
      setLoadError(hardError);
      setLoading(false);
    })();
  }, [db, salonId, selectedId, reloadKey, snapshot, salonHours, services]);

  const dirty = useMemo(
    () => savedSnapshot !== "" && snapshot(days, links, buffers) !== savedSnapshot,
    [days, links, buffers, savedSnapshot, snapshot],
  );
  const invalidDays = useMemo(
    () =>
      new Set(
        days
          .filter((d) => !d.closed && !(toMinutes(d.closes) > toMinutes(d.opens)))
          .map((d) => d.weekday),
      ),
    [days],
  );
  const editable = canEdit && linksAvailable && !loading;
  const linkedActiveCount = useMemo(
    () => services.filter((s) => s.is_active && s.id in links).length,
    [services, links],
  );

  const patchDay = (weekday: number, patch: Partial<DayState>) => {
    setNotice(null);
    setDays((current) => current.map((d) => (d.weekday === weekday ? { ...d, ...patch } : d)));
  };
  const copyDayToWeek = (weekday: number) => {
    setDays((current) => {
      const source = current[weekday];
      return current.map((d) =>
        d.weekday === weekday ? d : { ...d, closed: source.closed, opens: source.opens, closes: source.closes },
      );
    });
    setNotice({ kind: "info", text: t.copyDone });
  };
  const startFromSalon = () => {
    if (!salonHours?.length) return;
    setDays((current) =>
      current.map((d) => {
        const salon = salonHours.find((h) => h.weekday === d.weekday);
        if (!salon) return d;
        return {
          ...d,
          closed: salon.is_closed,
          opens: hhmm(salon.opens_at) || d.opens,
          closes: hhmm(salon.closes_at) || d.closes,
        };
      }),
    );
    setNotice(null);
  };
  const toggleService = (serviceId: string, linked: boolean) => {
    setNotice(null);
    setLinks((current) => {
      const next = { ...current };
      if (linked) next[serviceId] = next[serviceId] ?? 0;
      else delete next[serviceId];
      return next;
    });
  };

  const save = async () => {
    if (!db || !specialist || saving) return;
    if (invalidDays.size) {
      setNotice({ kind: "danger", text: t.saveInvalid });
      return;
    }
    setSaving(true);
    setNotice(null);
    // Three writes (links, buffers, hours) — track each part so a partial
    // failure is reported as partial, with the saved state reloaded.
    const parts: { name: string; ok: boolean; missing?: boolean }[] = [];
    try {
      const currentIds = Object.keys(links);
      const toInsert = currentIds.filter((id) => !savedLinkIds.includes(id));
      const toDelete = savedLinkIds.filter((id) => !currentIds.includes(id));
      if (toInsert.length || toDelete.length) {
        let ok = true;
        if (toInsert.length) {
          const { error } = await db.from("barber_services").insert(
            toInsert.map((service_id) => ({
              salon_id: salonId,
              barber_id: specialist.id,
              service_id,
            })),
          );
          if (error) ok = false;
        }
        if (ok && toDelete.length) {
          const { data, error } = await db
            .from("barber_services")
            .delete()
            .eq("salon_id", salonId)
            .eq("barber_id", specialist.id)
            .in("service_id", toDelete)
            .select("service_id");
          if (error || (data || []).length !== toDelete.length) ok = false;
        }
        parts.push({ name: "links", ok });
      }
      const changedBuffers = bufferAvailable
        ? services.filter(
            (svc) =>
              typeof svc.buffer_minutes === "number" &&
              buffers[svc.id] !== svc.buffer_minutes,
          )
        : [];
      if (changedBuffers.length) {
        let ok = true;
        for (const svc of changedBuffers) {
          const { data, error } = await db
            .from("services")
            .update({ buffer_minutes: buffers[svc.id] })
            .eq("id", svc.id)
            .eq("salon_id", salonId)
            .select("id")
            .maybeSingle();
          if (error || !data) ok = false;
        }
        parts.push({ name: "buffers", ok });
      }
      if (hoursAvailable) {
        const { error } = await db.rpc("set_barber_weekly_hours", {
          p_salon_id: salonId,
          p_barber_id: specialist.id,
          p_rows: days.map((d) => ({
            weekday: d.weekday,
            is_off: d.closed,
            opens_at: d.closed ? null : d.opens,
            closes_at: d.closed ? null : d.closes,
          })),
        });
        if (error && isMissingBackend(error)) {
          setHoursAvailable(false);
          parts.push({ name: "hours", ok: false, missing: true });
        } else {
          parts.push({ name: "hours", ok: !error });
        }
      } else {
        parts.push({ name: "hours", ok: false, missing: true });
      }

      const failed = parts.filter((part) => !part.ok);
      if (!failed.length) {
        setSavedSnapshot(snapshot(days, links, buffers));
        setSavedLinkIds(Object.keys(links));
        setHasSavedHours(true);
        setAnyMapping((current) => current || Object.keys(links).length > 0);
        setNotice({ kind: "success", text: t.saved });
      } else if (failed.length === parts.length && failed.every((f) => f.missing)) {
        setNotice({ kind: "warning", text: t.hoursUnavailable });
      } else if (failed.some((f) => !f.missing) && parts.some((part) => part.ok)) {
        setNotice({ kind: "danger", text: t.savePartial });
        setReloadKey((k) => k + 1);
      } else if (failed.every((f) => f.missing)) {
        // Links/buffers saved; only the not-yet-enabled hours did not.
        setSavedLinkIds(Object.keys(links));
        setNotice({ kind: "warning", text: t.hoursUnavailable });
        setReloadKey((k) => k + 1);
      } else {
        setNotice({ kind: "danger", text: t.saveFailed });
        setReloadKey((k) => k + 1);
      }
    } finally {
      setSaving(false);
    }
  };

  const clearSchedule = async () => {
    if (!db || !specialist || saving) return;
    setSaving(true);
    setNotice(null);
    try {
      const { error } = await db.rpc("set_barber_weekly_hours", {
        p_salon_id: salonId,
        p_barber_id: specialist.id,
        p_rows: [], // delete own hours -> follow salon hours
      });
      if (error) {
        if (isMissingBackend(error)) {
          setHoursAvailable(false);
          setNotice({ kind: "warning", text: t.hoursUnavailable });
        } else setNotice({ kind: "danger", text: t.saveFailed });
        return;
      }
      setConfirmClear(false);
      setNotice({ kind: "success", text: t.clearScheduleDone });
      setReloadKey((k) => k + 1);
    } finally {
      setSaving(false);
    }
  };

  const addTimeOff = async () => {
    if (!db || !specialist || offBusy) return;
    if (!offForm.starts_on || !offForm.ends_on || offForm.ends_on < offForm.starts_on) {
      setNotice({ kind: "danger", text: t.timeOffInvalidDates });
      return;
    }
    if (offForm.reason.trim().length < 2) {
      setNotice({ kind: "danger", text: t.timeOffReasonRequired });
      return;
    }
    setOffBusy(true);
    setNotice(null);
    try {
      // Whole local days -> [midnight, midnight after last day).
      const startsAt = new Date(`${offForm.starts_on}T00:00:00`);
      const endsAt = new Date(`${offForm.ends_on}T00:00:00`);
      endsAt.setDate(endsAt.getDate() + 1);
      const { data, error } = await db.rpc("add_barber_time_off", {
        p_salon_id: salonId,
        p_barber_id: specialist.id,
        p_starts_at: startsAt.toISOString(),
        p_ends_at: endsAt.toISOString(),
        p_reason: offForm.reason.trim(),
      });
      if (error) {
        if (isMissingBackend(error)) {
          setTimeOffAvailable(false);
          setNotice({ kind: "warning", text: t.timeOffUnavailable });
        } else setNotice({ kind: "danger", text: t.saveFailed });
        return;
      }
      const row = (Array.isArray(data) ? data[0] : data) as Partial<TimeOff> | string | null;
      const inserted: TimeOff =
        row && typeof row === "object" && row.id
          ? {
              id: String(row.id),
              starts_at: String(row.starts_at || startsAt.toISOString()),
              ends_at: String(row.ends_at || endsAt.toISOString()),
              reason: String(row.reason || offForm.reason.trim()),
            }
          : {
              id: typeof row === "string" ? row : `local-${offForm.starts_on}-${offForm.ends_on}`,
              starts_at: startsAt.toISOString(),
              ends_at: endsAt.toISOString(),
              reason: offForm.reason.trim(),
            };
      setTimeOff((current) =>
        [...current, inserted].sort((a, b) => a.starts_at.localeCompare(b.starts_at)),
      );
      setOffForm({ starts_on: "", ends_on: "", reason: "" });
      const conflicts =
        row && typeof row === "object"
          ? Number((row as { conflicting_appointments?: unknown }).conflicting_appointments) || 0
          : 0;
      setNotice(
        conflicts > 0
          ? { kind: "warning", text: `${t.timeOffAdded} ${t.timeOffConflicts(conflicts)}` }
          : { kind: "success", text: t.timeOffAdded },
      );
    } finally {
      setOffBusy(false);
    }
  };

  const deleteTimeOff = async (id: string) => {
    if (!db || offBusy) return;
    setOffBusy(true);
    setNotice(null);
    try {
      const { error } = await db.rpc("remove_barber_time_off", {
        p_salon_id: salonId,
        p_time_off_id: id,
      });
      if (error) {
        if (isMissingBackend(error)) {
          setTimeOffAvailable(false);
          setNotice({ kind: "warning", text: t.timeOffUnavailable });
        } else setNotice({ kind: "danger", text: t.saveFailed });
        return;
      }
      setTimeOff((current) => current.filter((r) => r.id !== id));
      setConfirmDeleteId(null);
      setNotice({ kind: "success", text: t.timeOffDeleted });
    } finally {
      setOffBusy(false);
    }
  };

  // Honest availability summary: specialist hours ∩ salon hours, plus the
  // blockers that would hide them entirely.
  const summary = useMemo(() => {
    const warnings: string[] = [];
    if (specialist && !specialist.is_active) warnings.push(t.warnInactive);
    const openDays = days.filter((d) => !d.closed && !invalidDays.has(d.weekday));
    if (hoursAvailable && hasSavedHours && !openDays.length) warnings.push(t.warnNoDays);
    if (linksAvailable && anyMapping && !linkedActiveCount) warnings.push(t.warnNoServices);
    const rows = days.map((d) => {
      if (d.closed || invalidDays.has(d.weekday)) return { day: d, range: null as string | null };
      let start = toMinutes(d.opens);
      let end = toMinutes(d.closes);
      const salon = salonHours?.find((h) => h.weekday === d.weekday);
      if (salon) {
        if (salon.is_closed || !salon.opens_at || !salon.closes_at) {
          warnings.push(t.warnSalonClosed(t.days[d.weekday]));
          return { day: d, range: null };
        }
        const salonStart = toMinutes(hhmm(salon.opens_at));
        const salonEnd = toMinutes(hhmm(salon.closes_at));
        if (start < salonStart || end > salonEnd) {
          start = Math.max(start, salonStart);
          end = Math.min(end, salonEnd);
          if (end > start) {
            warnings.push(
              t.warnClipped(t.days[d.weekday], `${fromMinutes(start)}–${fromMinutes(end)}`),
            );
          }
        }
      }
      return { day: d, range: end > start ? `${fromMinutes(start)}–${fromMinutes(end)}` : null };
    });
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const horizon = new Date(today.getTime() + 60 * 24 * 3600 * 1000);
    for (const off of timeOff) {
      const start = new Date(off.starts_at);
      const end = new Date(off.ends_at);
      if (end >= today && start <= horizon) {
        warnings.push(t.warnUpcomingOff(timeOffRange(off), off.reason));
      }
    }
    const maxBuffer = Math.max(
      0,
      ...Object.keys(links).map((id) => buffers[id] || 0),
    );
    if (bufferAvailable && maxBuffer > 0) warnings.push(t.bufferEffect(maxBuffer));
    return { rows, warnings };
  }, [days, invalidDays, salonHours, specialist, hoursAvailable, hasSavedHours, linksAvailable, anyMapping, linkedActiveCount, timeOff, links, buffers, bufferAvailable, t]);

  const name = (s: ScheduleSpecialist) =>
    lang === "en" && s.display_name_en ? s.display_name_en : s.display_name;
  const serviceName = (s: ScheduleService) => (lang === "ar" ? s.name_ar : s.name_en || s.name_ar);

  if (!specialists.length) {
    return (
      <section className="owner-panel" aria-label={t.title}>
        <div className={styles.root}>
          <div className={styles.head}>
            <h2>
              <CalendarClock size={20} aria-hidden="true" /> {t.title}
            </h2>
          </div>
          <div className={styles.stateBox}>
            <strong>{t.noSpecialists}</strong>
            <p>{t.noSpecialistsHint}</p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="owner-panel" aria-label={t.title}>
      <div className={styles.root}>
        <div>
          <div className={styles.head}>
            <h2>
              <CalendarClock size={20} aria-hidden="true" /> {t.title}
            </h2>
          </div>
          <p className={styles.intro}>{t.intro}</p>
        </div>

        <div className={styles.pickerRow}>
          <label className={styles.field}>
            {t.specialist}
            <select
              className={styles.select}
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
            >
              {specialists.map((s) => (
                <option key={s.id} value={s.id}>
                  {name(s)}
                  {s.is_active ? "" : ` (${t.inactive})`}
                </option>
              ))}
            </select>
          </label>
          {specialist && !specialist.is_active && (
            <span className="owner-badge status-cancelled">{t.inactive}</span>
          )}
        </div>

        {!canEdit && (
          <p className={`${styles.notice} ${styles.noticeWarning}`} role="status">
            <Info size={18} aria-hidden="true" /> {t.readonly}
          </p>
        )}
        {notice && (
          <p
            className={`${styles.notice} ${
              notice.kind === "success"
                ? styles.noticeSuccess
                : notice.kind === "danger"
                  ? styles.noticeDanger
                  : notice.kind === "warning"
                    ? styles.noticeWarning
                    : styles.noticeInfo
            }`}
            role="status"
          >
            <Info size={18} aria-hidden="true" /> {notice.text}
          </p>
        )}

        {loading ? (
          <div className={styles.skeleton} aria-busy="true" aria-label={t.loading}>
            <div className={styles.skeletonRow} />
            <div className={styles.skeletonRow} />
            <div className={styles.skeletonRow} />
          </div>
        ) : loadError ? (
          <div className={styles.stateBox} role="alert">
            <strong>{t.loadError}</strong>
            <button
              type="button"
              className="owner-small-primary"
              onClick={() => setReloadKey((k) => k + 1)}
            >
              {t.retry}
            </button>
          </div>
        ) : (
          <>
            {/* Weekly hours */}
            <div className={styles.block}>
              <h3 className={styles.sectionTitle}>{t.hoursTitle}</h3>
              <p className={styles.sectionHint}>{t.hoursHint}</p>
              {!hoursAvailable && (
                <p className={`${styles.notice} ${styles.noticeWarning}`} role="status">
                  <TriangleAlert size={18} aria-hidden="true" /> {t.hoursUnavailable}
                </p>
              )}
              {hoursAvailable && !hasSavedHours && (
                <div className={styles.actions} style={{ marginBottom: 14 }}>
                  <p className={`${styles.notice} ${styles.noticeInfo}`} role="status" style={{ flex: "1 1 260px" }}>
                    <Info size={18} aria-hidden="true" />
                    {salonHours?.length ? t.startFromSalonHint : t.noSavedHours}
                  </p>
                  {!!salonHours?.length && (
                    <button
                      type="button"
                      className="owner-small-primary"
                      disabled={!editable}
                      onClick={startFromSalon}
                    >
                      <Copy size={16} aria-hidden="true" /> {t.startFromSalon}
                    </button>
                  )}
                </div>
              )}
              <div className={styles.dayList}>
                {days.map((day) => {
                  const invalid = invalidDays.has(day.weekday);
                  return (
                    <div
                      key={day.weekday}
                      className={`${styles.dayRow} ${day.closed ? styles.dayRowClosed : ""}`}
                    >
                      <div className={styles.dayHead}>
                        <span className={styles.dayName}>{t.days[day.weekday]}</span>
                        <label className="owner-check-label">
                          <input
                            type="checkbox"
                            checked={day.closed}
                            disabled={!editable}
                            onChange={(e) => patchDay(day.weekday, { closed: e.target.checked })}
                          />
                          {t.closedDay}
                        </label>
                      </div>
                      <div>
                        <div className={styles.dayTimes}>
                          <label className={styles.field}>
                            {t.opens}
                            <input
                              className={`${styles.input} ${invalid ? styles.invalid : ""}`}
                              type="time"
                              dir="ltr"
                              value={day.opens}
                              disabled={!editable || day.closed}
                              aria-invalid={invalid || undefined}
                              onChange={(e) => patchDay(day.weekday, { opens: e.target.value })}
                            />
                          </label>
                          <label className={styles.field}>
                            {t.closes}
                            <input
                              className={`${styles.input} ${invalid ? styles.invalid : ""}`}
                              type="time"
                              dir="ltr"
                              value={day.closes}
                              disabled={!editable || day.closed}
                              aria-invalid={invalid || undefined}
                              onChange={(e) => patchDay(day.weekday, { closes: e.target.value })}
                            />
                          </label>
                        </div>
                        {invalid && <span className={styles.fieldError}>{t.invalidRange}</span>}
                      </div>
                      <button
                        type="button"
                        className={`owner-small-primary ${styles.copyDay}`}
                        disabled={!editable}
                        aria-label={`${t.copyDay}: ${t.days[day.weekday]}`}
                        onClick={() => copyDayToWeek(day.weekday)}
                      >
                        <Copy size={16} aria-hidden="true" /> {t.copyDay}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <hr className={styles.divider} />

            {/* Linked services + buffer */}
            <div className={styles.block}>
              <h3 className={styles.sectionTitle}>{t.servicesTitle}</h3>
              <p className={styles.sectionHint}>{t.servicesHint}</p>
              {!linksAvailable && (
                <p className={`${styles.notice} ${styles.noticeWarning}`} role="status">
                  <TriangleAlert size={18} aria-hidden="true" /> {t.linksUnavailable}
                </p>
              )}
              {linksAvailable && !anyMapping && (
                <p className={`${styles.notice} ${styles.noticeInfo}`} role="status">
                  <Info size={18} aria-hidden="true" /> {t.noMappingAnywhere}
                </p>
              )}
              {linksAvailable && !bufferAvailable && (
                <p className={`${styles.notice} ${styles.noticeInfo}`} role="status">
                  <Info size={18} aria-hidden="true" /> {t.bufferUnavailable}
                </p>
              )}
              {!services.length ? (
                <div className={styles.stateBox}>
                  <p>{t.noServices}</p>
                </div>
              ) : (
                <>
                  <div className={styles.actions} style={{ marginBottom: 14 }}>
                    <span className="owner-badge">{t.linkedCount(Object.keys(links).length)}</span>
                    <button
                      type="button"
                      className="owner-small-primary"
                      disabled={!editable}
                      onClick={() => {
                        setLinks((current) => {
                          const next = { ...current };
                          for (const s of services) if (s.is_active) next[s.id] = next[s.id] ?? 0;
                          return next;
                        });
                        setNotice(null);
                      }}
                    >
                      {t.selectAllActive}
                    </button>
                    <button
                      type="button"
                      className="owner-small-primary"
                      disabled={!editable || !Object.keys(links).length}
                      onClick={() => {
                        setLinks({});
                        setNotice(null);
                      }}
                    >
                      {t.clearAll}
                    </button>
                  </div>
                  <div className={styles.serviceGrid}>
                    {services.map((service) => {
                      const linked = service.id in links;
                      return (
                        <div
                          key={service.id}
                          className={`${styles.serviceCard} ${linked ? styles.serviceCardLinked : ""}`}
                        >
                          <label className="owner-check-label">
                            <input
                              type="checkbox"
                              checked={linked}
                              disabled={!editable}
                              onChange={(e) => toggleService(service.id, e.target.checked)}
                            />
                            <span className={styles.serviceName}>{serviceName(service)}</span>
                          </label>
                          <span className={styles.serviceMeta}>
                            {t.duration(service.duration_minutes)}
                            {!service.is_active && <> · {t.serviceInactive}</>}
                          </span>
                          <label className={styles.field}>
                            {t.buffer}
                            <select
                              className={styles.select}
                              value={buffers[service.id] ?? 0}
                              disabled={!editable || !bufferAvailable}
                              onChange={(e) =>
                                setBuffers((current) => ({
                                  ...current,
                                  [service.id]: Number(e.target.value),
                                }))
                              }
                            >
                              {BUFFER_CHOICES.map((n) => (
                                <option key={n} value={n}>
                                  {n === 0 ? t.bufferNone : t.minutes(n)}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            <hr className={styles.divider} />

            {/* Time off */}
            <div className={styles.block}>
              <h3 className={styles.sectionTitle}>
                <CalendarOff size={18} aria-hidden="true" /> {t.timeOffTitle}
              </h3>
              <p className={styles.sectionHint}>{t.timeOffHint}</p>
              {!timeOffAvailable && (
                <p className={`${styles.notice} ${styles.noticeWarning}`} role="status">
                  <TriangleAlert size={18} aria-hidden="true" /> {t.timeOffUnavailable}
                </p>
              )}
              {timeOffAvailable &&
                (timeOff.length ? (
                  <ul className={styles.timeOffList} style={{ marginBottom: 16 }}>
                    {timeOff.map((off) => {
                      const past = new Date(off.ends_at).getTime() <= Date.now();
                      return (
                        <li key={off.id} className={`${styles.timeOffItem} ${past ? styles.past : ""}`}>
                          <span className={styles.timeOffCopy}>
                            <strong dir="ltr" style={{ textAlign: "start" }}>
                              {timeOffRange(off)}
                            </strong>
                            <small>{off.reason}</small>
                          </span>
                          {past && <span className="owner-badge status-cancelled">{t.past}</span>}
                          {canEdit &&
                            (confirmDeleteId === off.id ? (
                              <span className={styles.actions}>
                                <span className={styles.serviceMeta}>{t.confirmDeleteTimeOff}</span>
                                <button
                                  type="button"
                                  className="owner-small-danger"
                                  disabled={offBusy}
                                  onClick={() => void deleteTimeOff(off.id)}
                                >
                                  <Trash2 size={16} aria-hidden="true" /> {t.deleteTimeOff}
                                </button>
                                <button
                                  type="button"
                                  className="owner-small-primary"
                                  disabled={offBusy}
                                  onClick={() => setConfirmDeleteId(null)}
                                >
                                  {t.cancel}
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="owner-small-danger"
                                disabled={offBusy}
                                aria-label={`${t.deleteTimeOff}: ${timeOffRange(off)}`}
                                onClick={() => setConfirmDeleteId(off.id)}
                              >
                                <Trash2 size={16} aria-hidden="true" /> {t.deleteTimeOff}
                              </button>
                            ))}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className={styles.stateBox} style={{ marginBottom: 16 }}>
                    <p>{t.timeOffEmpty}</p>
                  </div>
                ))}
              {canEdit && timeOffAvailable && (
                <form
                  className={styles.grid2}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void addTimeOff();
                  }}
                >
                  <label className={styles.field}>
                    {t.from}
                    <input
                      className={styles.input}
                      type="date"
                      dir="ltr"
                      required
                      value={offForm.starts_on}
                      onChange={(e) =>
                        setOffForm((f) => ({
                          ...f,
                          starts_on: e.target.value,
                          ends_on: f.ends_on && f.ends_on >= e.target.value ? f.ends_on : e.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className={styles.field}>
                    {t.to}
                    <input
                      className={styles.input}
                      type="date"
                      dir="ltr"
                      required
                      min={offForm.starts_on || undefined}
                      value={offForm.ends_on}
                      onChange={(e) => setOffForm((f) => ({ ...f, ends_on: e.target.value }))}
                    />
                  </label>
                  <label className={styles.field} style={{ gridColumn: "1 / -1" }}>
                    {t.reason}
                    <input
                      className={styles.input}
                      required
                      minLength={2}
                      maxLength={200}
                      placeholder={t.reasonPlaceholder}
                      value={offForm.reason}
                      onChange={(e) => setOffForm((f) => ({ ...f, reason: e.target.value }))}
                    />
                  </label>
                  <div className={styles.actions}>
                    <button type="submit" className="owner-primary" disabled={offBusy}>
                      {offBusy ? t.addingTimeOff : t.addTimeOff}
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Availability summary */}
            <div className={styles.summary} aria-label={t.summaryTitle}>
              <h3>{t.summaryTitle}</h3>
              <p>{dirty ? t.summaryPreview : t.summarySaved}</p>
              <ul className={styles.summaryDays}>
                {summary.rows.map(({ day, range }) => (
                  <li key={day.weekday}>
                    <span className={styles.dayLabel}>{t.days[day.weekday]}</span>
                    {range ? (
                      <span className={styles.timeRange}>{range}</span>
                    ) : (
                      <span className={styles.closedLabel}>{t.summaryClosed}</span>
                    )}
                  </li>
                ))}
              </ul>
              {summary.warnings.map((warning) => (
                <p key={warning} className={styles.summaryWarn} role="status">
                  <TriangleAlert size={18} aria-hidden="true" /> {warning}
                </p>
              ))}
              <p>{t.summaryNote}</p>
            </div>

            {canEdit && (
              <div className={styles.actions}>
                <button
                  type="button"
                  className="owner-primary"
                  disabled={!editable || saving || !dirty}
                  title={!hoursAvailable || !linksAvailable ? t.hoursUnavailable : undefined}
                  onClick={() => void save()}
                >
                  <Save size={17} aria-hidden="true" /> {saving ? t.saving : t.save}
                </button>
                <button
                  type="button"
                  className="owner-small-primary"
                  disabled={!dirty || saving}
                  onClick={() => setReloadKey((k) => k + 1)}
                >
                  <RotateCcw size={16} aria-hidden="true" /> {t.reset}
                </button>
                {dirty && (
                  <span className={styles.countNote} role="status">
                    {t.unsaved}
                  </span>
                )}
                {hasSavedHours &&
                  (confirmClear ? (
                    <>
                      <span className={styles.countNote}>{t.clearScheduleConfirm}</span>
                      <button
                        type="button"
                        className="owner-small-danger"
                        disabled={saving}
                        onClick={() => void clearSchedule()}
                      >
                        {t.clearSchedule}
                      </button>
                      <button
                        type="button"
                        className="owner-small-primary"
                        disabled={saving}
                        onClick={() => setConfirmClear(false)}
                      >
                        {t.cancel}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="owner-small-primary"
                      disabled={saving || dirty}
                      onClick={() => setConfirmClear(true)}
                    >
                      {t.clearSchedule}
                    </button>
                  ))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
