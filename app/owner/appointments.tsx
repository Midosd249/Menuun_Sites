"use client";

// Batch 3 — appointments workspace: day/week calendar with specialist
// lanes (phone-first), filtered searchable list with load-more paging
// and a finished archive, manual creation, detail sheet, and in-studio
// new-request / cancellation alerts (realtime + polling fallback).
// All data flows through appointments-data.tsx adapter.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  STATUS_LABELS, addDaysToKey, bookingCode, createAppointmentsAdapter,
  dayKeyInTz, dayLabel, dayRangeUtc, displayStatus, durationOf, hhmm,
  isExpiredPending, minutesInTz, money, partitionArchive, timeLabel,
  todayKeyInTz, weekKeys, zonedTimeToUtc,
  type AppointmentRow, type BusinessHour, type Lang, type ServiceOption,
  type Specialist,
} from "./appointments-data";
import {
  AppointmentDetailSheet, CreateManualSheet, dayWindow, serviceName,
  specialistName,
} from "./appointments-sheet";

const copy = {
  ar: {
    title: "المواعيد", day: "اليوم", week: "الأسبوع", list: "القائمة",
    newManual: "موعد يدوي جديد", refresh: "تحديث", previous: "السابق", next: "التالي",
    goToday: "العودة إلى اليوم", today: "اليوم", tomorrow: "غداً",
    search: "ابحث بالاسم أو الجوال أو رقم الحجز",
    allStatuses: "كل الحالات", allSpecialists: "كل المختصين",
    from: "من تاريخ", to: "إلى تاريخ", clearFilters: "مسح الفلاتر",
    loadMore: "تحميل المزيد", loadingMore: "جارٍ التحميل…",
    archive: "أرشيف المنتهية", archiveHint: "المواعيد المنتهية محفوظة هنا ولا تُحذف أبداً.",
    showArchive: "عرض الأرشيف", hideArchive: "إخفاء الأرشيف",
    archiveFinished: "أرشفة المنتهية",
    archiveConfirm: "سيُنقل كل موعد منتهٍ (مكتمل/ملغي/لم تحضر) مضى على بدايته أكثر من 90 يوماً إلى الأرشيف. لا يُحذف شيء، وتبقى المواعيد في الأرشيف قابلة للعرض. متابعة؟",
    archiveConfirmYes: "نعم، أرشف", archiveCancel: "إلغاء",
    archiveDone: (n: number) => n ? `تمت أرشفة ${n} موعد منتهٍ.` : "لا مواعيد منتهية أقدم من 90 يوماً لأرشفتها.",
    archiveUnavailable: "أرشفة المنتهية غير مفعّلة بعد — تُفعَّل مع ترحيل الدفعة 3. لم يتغير شيء.",
    archiveError: "تعذرت الأرشفة. حاول مجدداً.",
    details: "التفاصيل", confirm: "تأكيد", unassigned: "غير مُسند",
    depositAwaiting: "بانتظار العربون", depositConfirm: "تأكيد استلام العربون", depositReject: "رفض العربون وإلغاء الحجز",
    loading: "جارٍ تحميل المواعيد…", retry: "إعادة المحاولة",
    loadError: "تعذر تحميل المواعيد. تحقق من الاتصال ثم أعد المحاولة.",
    emptyDay: "لا مواعيد في هذا اليوم. يمكنك إنشاء موعد يدوي أو التنقل إلى يوم آخر.",
    emptyWeek: "لا مواعيد في هذا الأسبوع.",
    emptyList: "لا مواعيد مطابقة. جرّب تعديل الفلاتر أو مسح البحث.",
    emptyArchive: "لا مواعيد منتهية في الأرشيف ضمن الفلاتر الحالية.",
    emptyLane: "لا مواعيد",
    newRequest: "طلب حجز جديد", cancelledAlert: "تم إلغاء موعد",
    viewAppointment: "عرض الموعد", dismiss: "إخفاء",
    appointmentsCount: "موعد", truncated: "عدد المواعيد كبير جداً لهذه الفترة — ضيّق الفترة أو صفِّ بمختص.",
    closedDay: "مغلق",
  },
  en: {
    title: "Appointments", day: "Day", week: "Week", list: "List",
    newManual: "New manual appointment", refresh: "Refresh", previous: "Previous", next: "Next",
    goToday: "Back to today", today: "Today", tomorrow: "Tomorrow",
    search: "Search name, phone or booking code",
    allStatuses: "All statuses", allSpecialists: "All specialists",
    from: "From date", to: "To date", clearFilters: "Clear filters",
    loadMore: "Load more", loadingMore: "Loading…",
    archive: "Finished archive", archiveHint: "Finished appointments are kept here and never deleted.",
    showArchive: "Show archive", hideArchive: "Hide archive",
    archiveFinished: "Archive finished",
    archiveConfirm: "Every finished appointment (completed/cancelled/no-show) that started more than 90 days ago will move to the archive. Nothing is deleted and archived appointments stay viewable. Continue?",
    archiveConfirmYes: "Yes, archive", archiveCancel: "Cancel",
    archiveDone: (n: number) => n ? `Archived ${n} finished appointment(s).` : "No finished appointments older than 90 days to archive.",
    archiveUnavailable: "Archiving finished appointments is not enabled yet — it activates with the batch-3 migration. Nothing changed.",
    archiveError: "Archiving failed. Please retry.",
    details: "Details", confirm: "Confirm", unassigned: "Unassigned",
    depositAwaiting: "Awaiting deposit", depositConfirm: "Confirm deposit received", depositReject: "Reject deposit & cancel",
    loading: "Loading appointments…", retry: "Retry",
    loadError: "Could not load appointments. Check the connection and retry.",
    emptyDay: "No appointments this day. Create a manual appointment or move to another day.",
    emptyWeek: "No appointments this week.",
    emptyList: "No matching appointments. Adjust the filters or clear the search.",
    emptyArchive: "No finished appointments in the archive for these filters.",
    emptyLane: "No appointments",
    newRequest: "New booking request", cancelledAlert: "Appointment cancelled",
    viewAppointment: "View appointment", dismiss: "Dismiss",
    appointmentsCount: "appointments", truncated: "Too many appointments in this period — narrow the period or filter by specialist.",
    closedDay: "Closed",
  },
} as const;
type Copy = (typeof copy)["ar"];
type View = "day" | "week" | "list";
function groupBadge(a: AppointmentRow, lang: Lang): string {
  if (!a.group_id) return "";
  const who = a.participant_label
    || (a.group_position === 0
      ? (lang === "en" ? "responsible" : "المسؤول")
      : `${lang === "en" ? "person" : "شخص"} ${(a.group_position ?? 0) + 1}`);
  return ` · ${lang === "en" ? "Group" : "مجموعة"}: ${who}`;
}

type Alert = { key: string; kind: "new" | "cancelled"; appointment: AppointmentRow };

const STATUS_FILTERS = ["all", "pending", "confirmed", "reschedule_requested", "completed", "cancelled", "no_show", "expired"];
const PAGE_SIZE = 30;

export default function AppointmentsWorkspace(props: {
  db: SupabaseClient;
  salonId: string;
  salonName?: string;
  lang: Lang;
  // Member role: specialists cannot reschedule/reassign/create manual
  // appointments (server rejects), and archiving is owner/manager only.
  role?: string;
  tz: string;
  services: ServiceOption[];
  specialists: Specialist[];
  businessHours: BusinessHour[];
  canPay: boolean;
  paymentsAvailable: boolean;
  paymentsLoading?: boolean;
  payments: Record<string, { isPaid: boolean }>;
  initialFilter: string | null;
  focusToday: boolean;
  onChanged: () => void;
}) {
  const { db, salonId, lang, tz, services, specialists, businessHours } = props;
  const t = copy[lang] as unknown as Copy;
  const adapter = useMemo(() => createAppointmentsAdapter(db, salonId, props.role), [db, salonId, props.role]);
  const todayKey = todayKeyInTz(tz);

  const [view, setView] = useState<View>(props.initialFilter ? "list" : "day");
  const [anchorDay, setAnchorDay] = useState(todayKey);
  const [statusFilter, setStatusFilter] = useState(props.initialFilter || "all");
  const [specialistFilter, setSpecialistFilter] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const [calendarRows, setCalendarRows] = useState<AppointmentRow[]>([]);
  const [listRows, setListRows] = useState<AppointmentRow[]>([]);
  const [listCursor, setListCursor] = useState<string | null>(null);
  const [listHasMore, setListHasMore] = useState(false);
  const [archiveRows, setArchiveRows] = useState<AppointmentRow[]>([]);
  const [archiveCursor, setArchiveCursor] = useState<string | null>(null);
  const [archiveHasMore, setArchiveHasMore] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [truncated, setTruncated] = useState(false);
  const [selected, setSelected] = useState<AppointmentRow | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [nowTick, setNowTick] = useState(Date.now());
  const [ownSpecialistId, setOwnSpecialistId] = useState<string | null>(null);
  useEffect(() => {
    // A specialist member sees only their own lane (RLS already scopes
    // rows; this keeps empty foreign lanes off their calendar).
    let live = true;
    (async () => {
      try {
        const { data: { user } } = await db.auth.getUser();
        if (!user) return;
        const { data } = await db.from("salon_members").select("barber_id,role")
          .eq("salon_id", salonId).eq("user_id", user.id).eq("is_active", true).maybeSingle();
        if (live && data?.role === "specialist" && data.barber_id) {
          setOwnSpecialistId(data.barber_id);
        }
      } catch { /* pre-batch-2 schema: lanes stay unscoped */ }
    })();
    return () => { live = false; };
  }, [db, salonId]);
  const seenAlertsRef = useRef<Set<string>>(new Set());
  const mountedAtRef = useRef(Date.now());

  // Deep-link filter/focus from the studio router.
  useEffect(() => {
    if (props.focusToday) { setView("day"); setAnchorDay(todayKeyInTz(tz)); }
    else if (props.initialFilter) { setStatusFilter(props.initialFilter); setView("list"); }
  }, [props.focusToday, props.initialFilter, tz]);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);

  const week = useMemo(() => weekKeys(anchorDay), [anchorDay]);
  const range = useMemo(() => {
    if (view === "day") return dayRangeUtc(anchorDay, tz);
    const from = dayRangeUtc(week[0], tz).fromIso;
    const to = dayRangeUtc(addDaysToKey(week[6], 1), tz).fromIso;
    return { fromIso: from, toIso: to };
  }, [view, anchorDay, week, tz]);

  const loadCalendar = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const res = await adapter.listRange(range.fromIso, range.toIso, specialistFilter || null);
      setCalendarRows(res.rows);
      setTruncated(res.truncated);
    } catch (e: any) {
      setError(e?.message ? `${t.loadError} (${e.message})` : t.loadError);
    } finally { setLoading(false); }
  }, [adapter, range, specialistFilter, t.loadError]);

  const listQuery = useCallback((cursor: string | null) => {
    const fromIso = dateFrom ? dayRangeUtc(dateFrom, tz).fromIso
      : dayRangeUtc(todayKeyInTz(tz), tz).fromIso;
    const toIso = dateTo ? dayRangeUtc(addDaysToKey(dateTo, 1), tz).fromIso : null;
    return {
      status: statusFilter, barberId: specialistFilter || null,
      search, fromIso, toIso, cursor, limit: PAGE_SIZE,
    };
  }, [dateFrom, dateTo, tz, statusFilter, specialistFilter, search]);

  const loadList = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const res = await adapter.listPage(listQuery(null));
      setListRows(res.rows);
      setListCursor(res.nextCursor);
      setListHasMore(res.hasMore);
    } catch (e: any) {
      setError(e?.message ? `${t.loadError} (${e.message})` : t.loadError);
    } finally { setLoading(false); }
  }, [adapter, listQuery, t.loadError]);

  const loadArchive = useCallback(async (cursor: string | null, append: boolean) => {
    setLoadingMore(true);
    try {
      const res = await adapter.listPage({
        status: statusFilter, barberId: specialistFilter || null, search,
        fromIso: dateFrom ? dayRangeUtc(dateFrom, tz).fromIso : null,
        toIso: dayRangeUtc(todayKeyInTz(tz), tz).fromIso,
        cursor, limit: PAGE_SIZE,
      });
      const { archived } = partitionArchive(res.rows);
      setArchiveRows((prev) => append ? [...prev, ...archived] : archived);
      setArchiveCursor(res.nextCursor);
      setArchiveHasMore(res.hasMore);
    } catch (e: any) {
      setError(e?.message ? `${t.loadError} (${e.message})` : t.loadError);
    } finally { setLoadingMore(false); }
  }, [adapter, statusFilter, specialistFilter, search, dateFrom, tz, t.loadError]);

  const reload = useCallback(() => {
    if (view === "list") {
      void loadList();
      if (archiveOpen) void loadArchive(null, false);
    } else void loadCalendar();
  }, [view, loadList, loadCalendar, archiveOpen, loadArchive]);

  useEffect(() => { reload(); }, [reload]);

  // Cancellation alerts here; NEW bookings are announced by the global
  // NewBookingAlerts popup+tone (every tab), so they are not duplicated
  // as a banner in this workspace.
  const pushAlert = useCallback((kind: Alert["kind"], appointment: AppointmentRow) => {
    const key = kind + ":" + appointment.id;
    if (seenAlertsRef.current.has(key)) return;
    seenAlertsRef.current.add(key);
    setAlerts((prev) => [{ key, kind, appointment }, ...prev].slice(0, 5));
  }, []);

  useEffect(() => {
    const unsubscribe = adapter.subscribeAlerts((row, eventType) => {
      if (eventType === "UPDATE" && row.status === "cancelled") pushAlert("cancelled", row);
      reload();
    });
    const poll = window.setInterval(async () => {
      try {
        const fromIso = dayRangeUtc(todayKeyInTz(tz), tz).fromIso;
        const [cancelled] = await Promise.all([
          adapter.listPage({ status: "cancelled", fromIso, limit: 20 }),
        ]);
        for (const row of cancelled.rows) {
          if (row.updated_at && Date.parse(row.updated_at) > mountedAtRef.current) {
            pushAlert("cancelled", row);
          }
        }
      } catch { /* polling is best-effort; main load surfaces errors */ }
    }, 45000);
    return () => { unsubscribe(); window.clearInterval(poll); };
  }, [adapter, pushAlert, reload]);

  const handleChanged = useCallback((message?: string) => {
    if (message) setNotice(message);
    reload();
    props.onChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);

  const canArchive = props.role === "owner" || props.role === "manager";
  const doArchiveFinished = async () => {
    if (archiving) return;
    setArchiving(true);
    try {
      const count = await adapter.archiveFinished(90);
      setArchiveConfirmOpen(false);
      setNotice(t.archiveDone(count));
      setArchiveRows([]); setArchiveCursor(null); setArchiveHasMore(false);
      reload();
      props.onChanged();
    } catch (e: any) {
      setArchiveConfirmOpen(false);
      setNotice(
        e?.message === "FEATURE_UNAVAILABLE:archive-unavailable"
          ? t.archiveUnavailable
          : `${t.archiveError}${e?.message ? ` (${e.message})` : ""}`,
      );
    } finally { setArchiving(false); }
  };

  const visibleCalendarRows = useMemo(() => calendarRows.filter((a) => {
    // Daily calendar stays clean: cancelled/no-show/expired live in the
    // archive unless the user explicitly filters for them.
    if (statusFilter === "all" &&
        ["cancelled", "no_show", "expired"].includes(displayStatus(a))) return false;
    if (statusFilter !== "all" && displayStatus(a) !== statusFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      const digits = q.replace(/\D/g, "");
      const hit = a.customer_name.toLowerCase().includes(q) ||
        bookingCode(a).toLowerCase().includes(q) ||
        (digits.length >= 3 && a.customer_phone.replace(/\D/g, "").includes(digits));
      if (!hit) return false;
    }
    return true;
  }), [calendarRows, statusFilter, search]);

  const { current: listCurrent, archived: listArchivedInline } = useMemo(
    () => partitionArchive(listRows), [listRows]);

  const lanes = useMemo(() => {
    const active = specialists.filter((s) => s.is_active);
    const scoped = ownSpecialistId ? active.filter((s) => s.id === ownSpecialistId) : active;
    const base = specialistFilter
      ? scoped.filter((s) => s.id === specialistFilter)
      : scoped;
    const laneIds = new Set(base.map((s) => s.id));
    const hasUnassigned = visibleCalendarRows.some((a) => !a.barber_id || !laneIds.has(a.barber_id));
    return { base, hasUnassigned };
  }, [specialists, specialistFilter, visibleCalendarRows, ownSpecialistId]);

  const dayRowsForSheet = useMemo(
    () => (view === "list" ? [...listRows, ...archiveRows] : calendarRows),
    [view, listRows, archiveRows, calendarRows]);

  const step = view === "week" ? 7 : 1;
  const anchorLabel = view === "week"
    ? `${dayLabel(week[0], lang, tz, "short")} – ${dayLabel(week[6], lang, tz, "short")}`
    : dayLabel(anchorDay, lang, tz);

  function statusChip(a: AppointmentRow) {
    const status = displayStatus(a);
    return <span className={"owner-badge appt-status-" + status}>{STATUS_LABELS[status]?.[lang] || a.status}</span>;
  }

  function renderDayGrid() {
    const win = dayWindow(businessHours, anchorDay);
    const dayRows = visibleCalendarRows.filter((a) => dayKeyInTz(a.starts_at, tz) === anchorDay);
    let open = win.open, close = win.close;
    for (const a of dayRows) {
      open = Math.min(open, Math.floor(minutesInTz(a.starts_at, tz) / 60) * 60);
      close = Math.max(close, Math.ceil((minutesInTz(a.starts_at, tz) + durationOf(a)) / 60) * 60);
    }
    const hours: number[] = [];
    for (let m = open; m < close; m += 60) hours.push(m);
    const pxPerMinute = 1.5; // 30min block = 60px min: time/name + service/status lines fit without clipping
    const gridHeight = Math.max(240, (close - open) * pxPerMinute);
    const isToday = anchorDay === todayKey;
    const nowMinutes = minutesInTz(new Date(nowTick).toISOString(), tz);

    const laneRows = (barberId: string | null) => dayRows
      .filter((a) => barberId ? a.barber_id === barberId
        : !a.barber_id || !lanes.base.some((s) => s.id === a.barber_id))
      .sort((x, y) => x.starts_at.localeCompare(y.starts_at));

    const renderLane = (id: string, name: string, rows: AppointmentRow[]) => (
      <div className="appt-lane" key={id}>
        <div className="appt-lane-head">{name}<span>{rows.length} {t.appointmentsCount}</span></div>
        <div className="appt-lane-body" style={{ height: gridHeight + 18 }}>
          {hours.map((m) => (
            <div key={m} className="appt-hour-line" style={{ top: (m - open) * pxPerMinute }} aria-hidden="true" />
          ))}
          {isToday && nowMinutes >= open && nowMinutes <= close && (
            <div className="appt-now-line" style={{ top: (nowMinutes - open) * pxPerMinute }} aria-hidden="true" />
          )}
          {rows.length === 0 && <p className="appt-lane-empty">{t.emptyLane}</p>}
          {rows.map((a) => {
            const start = minutesInTz(a.starts_at, tz);
            const height = Math.max(60, durationOf(a) * pxPerMinute);
            return (
              <button key={a.id} type="button"
                className={"appt-block appt-block-" + displayStatus(a) + (height < 76 ? " is-short" : "")}
                style={{ top: Math.max(0, (start - open) * pxPerMinute), height }}
                onClick={() => setSelected(a)}
                aria-label={`${a.customer_name} · ${serviceName(a, lang)} · ${timeLabel(a.starts_at, lang, tz)}`}>
                <strong><span dir="ltr">{timeLabel(a.starts_at, lang, tz)}</span> · {a.customer_name}{groupBadge(a, lang)}</strong>
                <span>{serviceName(a, lang)} · {STATUS_LABELS[displayStatus(a)]?.[lang]}</span>
                <span dir="ltr">{bookingCode(a)}</span>
              </button>
            );
          })}
        </div>
      </div>
    );


    const renderAgendaGroup = (id: string, name: string, rows: AppointmentRow[]) => (
      <section className="appt-agenda-group" key={id} aria-label={name}>
        <div className="appt-lane-head">{name}<span>{rows.length} {t.appointmentsCount}</span></div>
        {rows.length === 0
          ? <p className="appt-lane-empty">{t.emptyLane}</p>
          : rows.map((a) => (
            <button key={a.id} type="button"
              className={"appt-agenda-card appt-block-" + displayStatus(a)}
              onClick={() => setSelected(a)}
              aria-label={`${a.customer_name} · ${serviceName(a, lang)} · ${timeLabel(a.starts_at, lang, tz)}`}>
              <span className="appt-agenda-time" dir="ltr">{timeLabel(a.starts_at, lang, tz)}</span>
              <span className="appt-agenda-main">
                <strong>{a.customer_name}{groupBadge(a, lang)}</strong>
                <span>{serviceName(a, lang)} · {durationOf(a)} {lang === "ar" ? "دقيقة" : "min"}</span>
              </span>
              <span className="appt-agenda-side">
                {statusChip(a)}
                <span dir="ltr">{bookingCode(a)}</span>
              </span>
            </button>
          ))}
      </section>
    );

    return (
      <>
      <div className="appt-agenda">
        {lanes.base.map((s) => renderAgendaGroup(s.id,
          lang === "ar" ? s.display_name : s.display_name_en || s.display_name,
          laneRows(s.id)))}
        {lanes.hasUnassigned && renderAgendaGroup("unassigned", t.unassigned, laneRows(null))}
        {lanes.base.length === 0 && !lanes.hasUnassigned && (
          <div className="appt-state-empty">{t.emptyDay}</div>
        )}
        {dayRows.length === 0 && lanes.base.length > 0 && (
          <p className="appt-state-empty">{t.emptyDay}</p>
        )}
      </div>
      <div className="appt-day-scroll">
        <div className="appt-day-grid">
          <div className="appt-time-gutter" aria-hidden="true">
            <div className="appt-lane-head appt-gutter-head">{win.closed ? t.closedDay : ""}</div>
            <div className="appt-gutter-body" style={{ height: gridHeight + 18 }}>
              {hours.map((m) => (
                <span key={m} className="appt-hour-label" style={{ top: (m - open) * pxPerMinute }}>
                  {timeLabel(zonedTimeToUtc(anchorDay, hhmm(m), tz), lang, tz)}
                </span>
              ))}
            </div>
          </div>
          {lanes.base.map((s) => renderLane(s.id,
            lang === "ar" ? s.display_name : s.display_name_en || s.display_name,
            laneRows(s.id)))}
          {lanes.hasUnassigned && renderLane("unassigned", t.unassigned, laneRows(null))}
          {lanes.base.length === 0 && !lanes.hasUnassigned && (
            <div className="appt-state-empty">{t.emptyDay}</div>
          )}
        </div>
        {dayRows.length === 0 && lanes.base.length > 0 && (
          <p className="appt-state-empty">{t.emptyDay}</p>
        )}
      </div>
      </>
    );
  }

  function renderWeek() {
    return (
      <div className="appt-week-scroll">
        <div className="appt-week">
          {week.map((key) => {
            const rows = visibleCalendarRows
              .filter((a) => dayKeyInTz(a.starts_at, tz) === key)
              .sort((x, y) => x.starts_at.localeCompare(y.starts_at));
            return (
              <section key={key} className={"appt-week-day" + (key === todayKey ? " is-today" : "")}
                aria-label={dayLabel(key, lang, tz)}>
                <button type="button" className="appt-week-head"
                  onClick={() => { setAnchorDay(key); setView("day"); }}>
                  <strong>{key === todayKey ? t.today : dayLabel(key, lang, tz, "short")}</strong>
                  <span>{rows.length} {t.appointmentsCount}</span>
                </button>
                {rows.length === 0
                  ? <p className="appt-lane-empty">{t.emptyLane}</p>
                  : rows.map((a) => (
                    <button key={a.id} type="button"
                      className={"appt-week-block appt-block-" + displayStatus(a)}
                      onClick={() => setSelected(a)}>
                      <strong><span dir="ltr">{timeLabel(a.starts_at, lang, tz)}</span> · {a.customer_name}{groupBadge(a, lang)}</strong>
                      <span>{serviceName(a, lang)} · {specialistName(specialists, a.barber_id, lang) || t.unassigned}</span>
                      <span>{STATUS_LABELS[displayStatus(a)]?.[lang]} · <span dir="ltr">{bookingCode(a)}</span></span>
                    </button>
                  ))}
              </section>
            );
          })}
        </div>
        {visibleCalendarRows.length === 0 && <p className="appt-state-empty">{t.emptyWeek}</p>}
      </div>
    );
  }

  function renderCard(a: AppointmentRow) {
    return (
      <article key={a.id} className="owner-appointment appt-card">
        <div className="owner-appointment-title">
          <strong>{a.customer_name}{groupBadge(a, lang)}</strong>
          {statusChip(a)}
          <span className="appt-code" dir="ltr">{bookingCode(a)}</span>
        </div>
        <div className="owner-appointment-meta">
          <span className="owner-appointment-time">
            {dayLabel(dayKeyInTz(a.starts_at, tz), lang, tz, "short")} · {timeLabel(a.starts_at, lang, tz)}
          </span>
          <span>{serviceName(a, lang)}</span>
          <span>{specialistName(specialists, a.barber_id, lang) || t.unassigned}</span>
          <strong>{money(Number(a.price_sar_snapshot || 0), lang)}</strong>
        </div>
        <div className="owner-appointment-actions">
          <button type="button" className="owner-small-primary" onClick={() => setSelected(a)}>
            {t.details}
          </button>
          {a.status === "pending" && a.deposit_status === "awaiting" && !isExpiredPending(a) && (
            <>
              <span className="owner-badge status-pending">
                {t.depositAwaiting}{a.deposit_amount_sar ? ` · ${money(Number(a.deposit_amount_sar), lang)}` : ""}
                {a.deposit_deadline ? ` · ${timeLabel(a.deposit_deadline, lang, tz)}` : ""}
              </span>
              <button type="button" className="owner-small-primary"
                onClick={async () => {
                  try {
                    await adapter.decideDeposit(a.id, true);
                    handleChanged();
                  } catch (e: any) { setError(e?.message || t.loadError); }
                }}>{t.depositConfirm}</button>
              <button type="button" className="owner-small-danger"
                onClick={async () => {
                  try {
                    await adapter.decideDeposit(a.id, false);
                    handleChanged();
                  } catch (e: any) { setError(e?.message || t.loadError); }
                }}>{t.depositReject}</button>
            </>
          )}
          {a.status === "pending" && a.deposit_status !== "awaiting" && !isExpiredPending(a) && (
            <button type="button" className="owner-small-primary"
              onClick={async () => {
                try {
                  await adapter.transition(a.id, "confirmed");
                  handleChanged();
                } catch (e: any) { setError(e?.message || t.loadError); }
              }}>{t.confirm}</button>
          )}
        </div>
      </article>
    );
  }

  function renderList() {
    return (
      <>
        {listCurrent.length === 0 && !loading
          ? <p className="appt-state-empty">{t.emptyList}</p>
          : <div className="owner-appointments">{listCurrent.map(renderCard)}</div>}
        {listHasMore && (
          <button type="button" className="owner-small-primary appt-load-more"
            disabled={loadingMore}
            onClick={async () => {
              setLoadingMore(true);
              try {
                const res = await adapter.listPage(listQuery(listCursor));
                setListRows((prev) => [...prev, ...res.rows]);
                setListCursor(res.nextCursor);
                setListHasMore(res.hasMore);
              } catch (e: any) { setError(e?.message || t.loadError); }
              finally { setLoadingMore(false); }
            }}>
            {loadingMore ? t.loadingMore : t.loadMore}
          </button>
        )}

        <section className="appt-archive" aria-label={t.archive}>
          <div className="appt-archive-head">
            <h3>{t.archive}</h3>
            <button type="button" className="appt-text-button"
              aria-expanded={archiveOpen}
              onClick={() => {
                const next = !archiveOpen;
                setArchiveOpen(next);
                if (next && archiveRows.length === 0) void loadArchive(null, false);
              }}>
              {archiveOpen ? t.hideArchive : t.showArchive}
            </button>
          </div>
          <p className="appt-hint">{t.archiveHint}</p>
          {canArchive && !archiveConfirmOpen && (
            <button type="button" className="owner-small-primary" disabled={archiving}
              onClick={() => setArchiveConfirmOpen(true)}>
              {t.archiveFinished}
            </button>
          )}
          {canArchive && archiveConfirmOpen && (
            <div className="appt-panel" role="alertdialog" aria-label={t.archiveFinished}>
              <p>{t.archiveConfirm}</p>
              <div className="appt-action-grid">
                <button type="button" className="owner-primary" disabled={archiving}
                  onClick={() => void doArchiveFinished()}>
                  {t.archiveConfirmYes}
                </button>
                <button type="button" className="owner-small-primary" disabled={archiving}
                  onClick={() => setArchiveConfirmOpen(false)}>
                  {t.archiveCancel}
                </button>
              </div>
            </div>
          )}
          {archiveOpen && (
            <>
              {archiveRows.length === 0 && listArchivedInline.length === 0 && !loadingMore
                ? <p className="appt-state-empty">{t.emptyArchive}</p>
                : <div className="owner-appointments">
                    {[...listArchivedInline, ...archiveRows].map(renderCard)}
                  </div>}
              {archiveHasMore && (
                <button type="button" className="owner-small-primary appt-load-more"
                  disabled={loadingMore}
                  onClick={() => void loadArchive(archiveCursor, true)}>
                  {loadingMore ? t.loadingMore : t.loadMore}
                </button>
              )}
            </>
          )}
        </section>
      </>
    );
  }

  return (
    <div className="appt-workspace">
      <div className="appt-toolbar">
        <div className="appt-view-switch" role="group" aria-label={t.title}>
          {(["day", "week", "list"] as View[]).map((v) => (
            <button key={v} type="button" aria-pressed={view === v}
              className={view === v ? "owner-chip is-active" : "owner-chip"}
              onClick={() => setView(v)}>{t[v]}</button>
          ))}
        </div>
        <div className="appt-toolbar-actions">
          <button type="button" className="appt-text-button" onClick={reload}>{t.refresh}</button>
          {props.role !== "specialist" && (
            <button type="button" className="owner-primary" onClick={() => setCreateOpen(true)}>
              {t.newManual}
            </button>
          )}
        </div>
      </div>

      <div className="appt-alerts" aria-live="polite">
        {alerts.map((alert) => (
          <div key={alert.key} className={"appt-alert " + (alert.kind === "new" ? "appt-alert-new" : "appt-alert-cancelled")}
            role="status">
            <p>
              <strong>{alert.kind === "new" ? t.newRequest : t.cancelledAlert}:</strong>{" "}
              {alert.appointment.customer_name} · {serviceName(alert.appointment, lang)} ·{" "}
              {dayLabel(dayKeyInTz(alert.appointment.starts_at, tz), lang, tz, "short")}{" "}
              {timeLabel(alert.appointment.starts_at, lang, tz)}{" "}
              <span dir="ltr">({bookingCode(alert.appointment)})</span>
            </p>
            <div className="appt-alert-actions">
              <button type="button" className="owner-small-primary"
                onClick={() => setSelected(alert.appointment)}>{t.viewAppointment}</button>
              <button type="button" className="appt-text-button"
                onClick={() => setAlerts((prev) => prev.filter((x) => x.key !== alert.key))}>
                {t.dismiss}
              </button>
            </div>
          </div>
        ))}
      </div>

      {notice && <p className="owner-notice" role="status">{notice}</p>}

      {view !== "list" && (
        <div className="appt-date-nav">
          <button type="button" className="owner-small-primary"
            onClick={() => setAnchorDay(addDaysToKey(anchorDay, -step))}>{t.previous}</button>
          <strong className={anchorDay === todayKey || (view === "week" && week.includes(todayKey)) ? "is-today" : ""}>
            {anchorLabel}
            {view === "day" && anchorDay === todayKey ? ` · ${t.today}` : ""}
            {view === "day" && anchorDay === addDaysToKey(todayKey, 1) ? ` · ${t.tomorrow}` : ""}
          </strong>
          <button type="button" className="owner-small-primary"
            onClick={() => setAnchorDay(addDaysToKey(anchorDay, step))}>{t.next}</button>
          <button type="button" className="appt-text-button"
            onClick={() => setAnchorDay(todayKey)}>{t.goToday}</button>
          <label className="appt-date-jump">
            <span className="appt-sr-only">{t.from}</span>
            <input type="date" value={anchorDay}
              onChange={(e) => e.target.value && setAnchorDay(e.target.value)} />
          </label>
        </div>
      )}

      <div className="appt-filters">
        <input className="appt-search" value={searchInput} placeholder={t.search}
          aria-label={t.search} onChange={(e) => setSearchInput(e.target.value)} />
        <select value={specialistFilter} aria-label={t.allSpecialists}
          onChange={(e) => setSpecialistFilter(e.target.value)}>
          <option value="">{t.allSpecialists}</option>
          {specialists.map((s) => (
            <option key={s.id} value={s.id}>
              {lang === "ar" ? s.display_name : s.display_name_en || s.display_name}
            </option>
          ))}
        </select>
        {view === "list" && (
          <>
            <label className="appt-filter-date">{t.from}
              <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            </label>
            <label className="appt-filter-date">{t.to}
              <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            </label>
          </>
        )}
        {(search || specialistFilter || statusFilter !== "all" || dateFrom || dateTo) && (
          <button type="button" className="appt-text-button"
            onClick={() => {
              setSearchInput(""); setSearch(""); setSpecialistFilter("");
              setStatusFilter("all"); setDateFrom(""); setDateTo("");
            }}>{t.clearFilters}</button>
        )}
      </div>
      <div className="owner-chip-row appt-status-chips" role="group" aria-label={t.allStatuses}>
        {STATUS_FILTERS.map((f) => (
          <button key={f} type="button" aria-pressed={statusFilter === f}
            className={statusFilter === f ? "owner-chip is-active" : "owner-chip"}
            onClick={() => setStatusFilter(f)}>
            {f === "all" ? t.allStatuses : STATUS_LABELS[f]?.[lang] || f}
          </button>
        ))}
      </div>

      {truncated && view !== "list" && (
        <p className="appt-alert appt-alert-conflict" role="status">{t.truncated}</p>
      )}

      {loading ? (
        <div className="appt-state-loading" role="status">
          <span className="owner-spinner" aria-hidden="true" />
          <p>{t.loading}</p>
        </div>
      ) : error ? (
        <div className="appt-state-error" role="alert">
          <p>{error}</p>
          <button type="button" className="owner-small-primary" onClick={reload}>{t.retry}</button>
        </div>
      ) : view === "day" ? renderDayGrid()
        : view === "week" ? renderWeek()
        : renderList()}

      {selected && (
        <AppointmentDetailSheet
          role={props.role}
          db={db}
          salonId={salonId}
          salonName={props.salonName}
          appointment={selected}
          lang={lang} tz={tz} adapter={adapter}
          specialists={specialists} services={services} businessHours={businessHours}
          dayRows={dayRowsForSheet}
          canPay={props.canPay}
          paymentsAvailable={props.paymentsAvailable}
          paymentsLoading={props.paymentsLoading}
          isPaid={!!props.payments[selected.id]?.isPaid}
          onClose={() => setSelected(null)}
          onChanged={handleChanged}
        />
      )}
      {createOpen && (
        <CreateManualSheet
          initialDay={anchorDay < todayKey ? todayKey : anchorDay}
          lang={lang} tz={tz} adapter={adapter}
          specialists={specialists} services={services} businessHours={businessHours}
          dayRows={dayRowsForSheet}
          onClose={() => setCreateOpen(false)}
          onChanged={handleChanged}
        />
      )}
    </div>
  );
}
