"use client";

// Recent notifications (with booking sound) + collapsible performance/revenue.
//
// Batch-2 changes:
// - Revenue comes only from RPC get_salon_revenue_stats_v2 and is only
//   fetched when showRevenue is true (owner/manager). Before the migration
//   the RPC may not exist: figures are then hidden behind an honest
//   activation message instead of stale or invented numbers.
// - No payment columns are read directly from appointments any more
//   (payment columns left the select); collection figures come from the RPC.
// - Notification copy is rendered in the UI language only: known kinds go
//   through localizeNotification, unknown/legacy rows get generic localized
//   copy instead of stored text that may be in the other language.
// - Sound controls live with notifications, not with revenue.
// - Appointments left Realtime in the batch-2 migration, so there is no
//   appointments channel here: notifications Realtime (instant) plus a
//   15-second visible-tab poll (stats + new-booking sound fallback).

import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, ChevronDown, Volume2, VolumeX, Wallet } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { notificationInsertIsNewBooking } from "./notification-sound.mjs";
import { localizeNotification } from "./notification-localization.mjs";

type Notice = { id: string; title: string; body: string; created_at: string; read_at: string | null; kind?: string; appointment_id?: string | null; salon_id?: string; payload?: Record<string, unknown> };
type Job = { status: string; starts_at: string; price_sar_snapshot: number | null; barber_id: string | null };
type Stats = { total_revenue_sar: number; completed_jobs: number; awaiting_collection_count: number; awaiting_collection_sar: number; unassigned_completed_jobs: number; by_barber: { barber_id: string | null; barber_name: string; revenue_sar: number }[]; by_payment_method: { payment_method: string | null; revenue_sar: number }[]; booking_status: Record<string, number>; completion_rate_pct: number | null; cancellation_rate_pct: number | null; no_show_rate_pct: number | null; average_ticket_sar: number | null; top_services: { service_name: string; completed_jobs: number; expected_sar: number }[]; busiest_days: { weekday: number; bookings: number }[]; busiest_hours: { hour: number; bookings: number }[]; daily_trend: { date: string; bookings: number; expected_sar: number; collected_sar: number }[]; new_vs_returning: { new_customers: number; returning_customers: number }; expected_vs_collected: { expected_sar: number; collected_sar: number; awaiting_collection_sar: number }; previous_period: { from: string; to: string; expected_sar: number; collected_sar: number; expected_change_pct: number | null; collected_change_pct: number | null }; by_barber_detail: { barber_id: string | null; barber_name: string; completed_jobs: number; collected_sar: number; awaiting_collection_count: number; awaiting_collection_sar: number; utilization_pct: number | null }[]; unassigned_detail: { barber_id: null; barber_name: string; completed_jobs: number; collected_sar: number; awaiting_collection_count: number; awaiting_collection_sar: number; utilization_pct: null }; insights: { code: string; value: number }[] };
type Range = "today" | "next7" | "month" | "custom";

const tz = "Asia/Riyadh";
const dateInRiyadh = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const shift = (date: string, n: number) => { const d = new Date(date + "T12:00:00+03:00"); d.setUTCDate(d.getUTCDate() + n); return dateInRiyadh(d); };
function dates(r: Range, from: string, to: string) {
  const today = dateInRiyadh(new Date());
  if (r === "today") return { from: today, to: today };
  if (r === "next7") return { from: today, to: shift(today, 6) };
  if (r === "custom") return { from: from || today, to: to || from || today };
  const ym = today.slice(0, 7);
  return { from: ym + "-01", to: ym + "-" + String(new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0") };
}

function isMissingBackend(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === "PGRST202" || error.code === "42883" ||
    /does not exist|schema cache|Could not find the function/i.test(error.message || "");
}

export default function NotificationsStats({ salonId, lang, showRevenue = true, defaultOpenPerformance = false }: { salonId: string; lang: "ar" | "en"; showRevenue?: boolean; defaultOpenPerformance?: boolean }) {
  const [db] = useState(() => createSupabaseBrowserClient());
  const [items, setItems] = useState<Notice[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState("");
  const [revenueUnavailable, setRevenueUnavailable] = useState(false);
  const [range, setRange] = useState<Range>("month");
  const [from, setFrom] = useState(dateInRiyadh(new Date()).slice(0, 7) + "-01");
  const [to, setTo] = useState(dateInRiyadh(new Date()));
  const [enabled, setEnabled] = useState(false);
  const [volume, setVolume] = useState(.55);
  const [banner, setBanner] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [testResult, setTestResult] = useState("");
  const seen = useRef(new Set<string>()), audio = useRef<AudioContext | null>(null), first = useRef(true), startedAt=useRef(new Date().toISOString());
  const ar = lang === "ar", period = dates(range, from, to);

  const text = ar
    ? { today: "اليوم", next7: "الأيام السبعة القادمة", month: "هذا الشهر", custom: "مخصص", completed: "المواعيد المكتملة", awaiting: "مبالغ بانتظار التحصيل", collected: "الإيرادات المحصلة", performance: "الأداء والإيرادات", statuses: "حالات المواعيد حسب التاريخ المجدول", basis: "الحجوزات والمواعيد حسب تاريخ الموعد المجدول · التحصيل حسب تاريخ الدفع (توقيت الرياض)", unassigned: "غير معيّن", sound: "تفعيل صوت الحجز", help: "الصوت للطلبات الجديدة فقط أثناء بقاء مساحة المالك مفتوحة.", later: "لاحقًا", volume: "مستوى الصوت", blocked: "المتصفح منع الصوت. اضغط تفعيل الصوت مرة أخرى.", notifications: "إشعارات حديثة", empty: "لا إشعارات حديثة. طلبات الحجز الجديدة وتحديثات المواعيد ستظهر هنا فور وصولها.", read: "تمت القراءة", genericTitle: "إشعار", genericBody: "لديك إشعار جديد في الاستوديو.", revenueUnavailable: "أرقام الأداء والإيرادات غير مفعّلة بعد — فعّل الدفعة 2 (تحديث قاعدة البيانات) لعرضها هنا.", loadError: "تعذر تحميل الإشعارات.", statsError: "تعذر تحميل أرقام الأداء الآن." }
    : { today: "Today", next7: "Next 7 days", month: "This month", custom: "Custom", completed: "Completed jobs", awaiting: "Awaiting collection", collected: "Collected revenue", performance: "Performance & revenue", statuses: "Appointment status counts by scheduled date", basis: "Bookings and jobs by scheduled date · collections by payment date (Riyadh time)", unassigned: "Unassigned", sound: "Enable booking sound", help: "Sound plays only for new booking requests while the owner workspace stays open.", later: "Later", volume: "Volume", blocked: "The browser blocked audio. Press Enable sound again.", notifications: "Recent notifications", empty: "No recent notifications. New booking requests and appointment updates will appear here as they arrive.", read: "Mark read", genericTitle: "Notification", genericBody: "You have a new notification in the studio.", revenueUnavailable: "Performance and revenue figures are not enabled yet — activate batch 2 (database update) to see them here.", loadError: "Could not load notifications.", statsError: "Could not load performance figures right now." };
  const money = (v: number) => new Intl.NumberFormat(ar ? "ar-SA" : "en-SA", { style: "currency", currency: "SAR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v || 0);
  const pct = (v: number | null | undefined) => v == null ? "—" : new Intl.NumberFormat(ar ? "ar-SA" : "en-SA", { maximumFractionDigits: 1 }).format(v) + "%";
  const analyticsText = ar
    ? { completion: "نسبة الإكمال", cancellation: "نسبة الإلغاء", noShow: "نسبة عدم الحضور", averageTicket: "متوسط قيمة الموعد", topServices: "أكثر الخدمات طلبًا", busiestDays: "أكثر الأيام ازدحامًا", busiestHours: "أكثر الساعات ازدحامًا", trend: "الاتجاه اليومي", newCustomers: "عملاء جدد", returning: "عملاء عائدون", comparison: "مقارنة بالفترة السابقة", expected: "المتوقع", collectedLabel: "المحصّل", utilization: "الإشغال", bookings: "حجوزات", jobs: "أعمال مكتملة", insights: "ملاحظات", high_no_show_rate: "معدل عدم الحضور مرتفع", awaiting_collection: "توجد مبالغ بانتظار التحصيل", unassigned_completed_jobs: "توجد أعمال مكتملة دون تعيين", repeat_customers: "عملاء عائدون" }
    : { completion: "Completion rate", cancellation: "Cancellation rate", noShow: "No-show rate", averageTicket: "Average ticket", topServices: "Top services", busiestDays: "Busiest days", busiestHours: "Busiest hours", trend: "Daily trend", newCustomers: "New customers", returning: "Returning customers", comparison: "Previous equal period", expected: "Expected", collectedLabel: "Collected", utilization: "Utilization", bookings: "Bookings", jobs: "Completed jobs", insights: "Insights", high_no_show_rate: "No-show rate is elevated", awaiting_collection: "Payments are awaiting collection", unassigned_completed_jobs: "Completed jobs are unassigned", repeat_customers: "Returning customers detected" };
  const statusLabels: Record<string, { ar: string; en: string }> = { pending: { ar: "قيد الانتظار", en: "Pending" }, confirmed: { ar: "مؤكد", en: "Confirmed" }, completed: { ar: "مكتمل", en: "Completed" }, cancelled: { ar: "ملغي", en: "Cancelled" }, no_show: { ar: "لم يحضر", en: "No-show" }, reschedule_requested: { ar: "طلب تغيير الموعد", en: "Reschedule requested" } };

  // UI language only: localizeNotification falls back to stored title/body
  // for unknown kinds, which may be in the other language — replace that
  // fallback with generic localized copy.
  const localized = (item: Notice) => {
    const known = item.kind === "appointment_created" ||
      item.kind === "team_invitation_accepted" ||
      item.kind === "team_role_changed" ||
      item.kind === "slug_changed" ||
      (item.kind === "appointment_updated" && typeof item.payload?.status === "string" && item.payload.status in statusLabels);
    if (!known) return { title: text.genericTitle, body: text.genericBody };
    return localizeNotification(item, ar ? "ar" : "en");
  };

  const load = useCallback(async () => {
    const notificationsQuery = db.from("notifications")
      .select("id,title,body,created_at,read_at,kind,appointment_id,salon_id,payload")
      .eq("salon_id", salonId).order("created_at", { ascending: false }).limit(8);
    if (!showRevenue) {
      // Revenue/performance is owner/manager only: do not even fetch it for
      // other roles.
      const n = await notificationsQuery;
      if (n.error) { console.error("[owner-notifications]", n.error); setError(text.loadError); return; }
      setError("");
      setItems((n.data || []) as Notice[]);
      return;
    }
    const [n, s, a] = await Promise.all([
      notificationsQuery,
      db.rpc("get_salon_revenue_stats_v2", { p_salon_id: salonId, p_from: period.from, p_to: period.to }),
      db.from("appointments").select("status,starts_at,price_sar_snapshot,barber_id")
        .eq("salon_id", salonId)
        .gte("starts_at", period.from + "T00:00:00+03:00")
        .lt("starts_at", shift(period.to, 1) + "T00:00:00+03:00")
        .limit(2000),
    ]);
    if (n.error) { console.error("[owner-notifications]", n.error); setError(text.loadError); }
    else { setError(""); setItems((n.data || []) as Notice[]); }
    if (s.error) {
      if (isMissingBackend(s.error)) { setRevenueUnavailable(true); setStats(null); }
      else { console.error("[owner-stats]", s.error); setError(text.statsError); }
    } else {
      setRevenueUnavailable(false);
      setStats(s.data as Stats);
    }
    if (!a.error) setJobs((a.data || []) as Job[]);
  }, [db, salonId, period.from, period.to, showRevenue, text.loadError, text.statsError]);

  const chime = useCallback(async () => {
    if (!enabled) return;
    try {
      const C = window.AudioContext, ctx = audio.current || (audio.current = new C());
      if (ctx.state !== "running") await ctx.resume();
      const now = ctx.currentTime;
      [659.25, 880].forEach((hz, i) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = "sine"; o.frequency.value = hz; g.gain.setValueAtTime(.0001, now + i * .16); g.gain.exponentialRampToValueAtTime(Math.max(.001, volume * .12), now + i * .16 + .02); g.gain.exponentialRampToValueAtTime(.0001, now + i * .16 + .22); o.connect(g); g.connect(ctx.destination); o.start(now + i * .16); o.stop(now + i * .16 + .24); });
      setBlocked(false);
    } catch { setBlocked(true); }
  }, [enabled, volume]);
  const chimeRef = useRef(chime), enabledRef = useRef(enabled);
  useEffect(() => { chimeRef.current = chime; enabledRef.current = enabled; }, [chime, enabled]);
  useEffect(() => { try { setEnabled(localStorage.getItem("menuun-owner-sound") === "on"); setVolume(Number(localStorage.getItem("menuun-owner-volume") || ".55")); setBanner(localStorage.getItem("menuun-owner-sound-banner-dismissed") !== "yes"); } catch { /* storage unavailable */ } }, []);
  useEffect(() => {
    void load();
    // Notifications only: appointments are no longer in the Realtime
    // publication (batch-2 migration), so subscribing to them would never
    // fire. The poll below covers appointment/stat changes and is the
    // sound fallback if the notifications channel drops.
    const channel = db.channel("owner-stats-" + salonId)
      .on("postgres_changes", { event: "*", schema: "public", table:"notifications", filter: "salon_id=eq." + salonId }, p => { void load(); if (p.eventType === "INSERT" && notificationInsertIsNewBooking(p, salonId)) { const row = p.new as Notice; const key = "appointment:" + row.appointment_id; if (row.appointment_id && !seen.current.has(key)) { seen.current.add(key); void chimeRef.current(); } } })
      .subscribe();
    const refresh = () => { if (document.visibilityState === "visible") { if (audio.current?.state === "suspended" && enabledRef.current) void audio.current.resume().catch(() => setBlocked(true)); void load(); } };
    const fallback = window.setInterval(() => { if (document.visibilityState === "visible") { void load(); void db.from("appointments").select("id,salon_id,status,created_at").eq("salon_id", salonId).eq("status", "pending").gt("created_at",startedAt.current).order("created_at", { ascending: true }).limit(50).then(({ data, error }) => { if (error || !data) return; for (const row of data) { const key = "appointment:" + row.id; if (row.salon_id === salonId && row.status === "pending" && !seen.current.has(key)) { seen.current.add(key); void chimeRef.current(); } } }); } }, 15000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearInterval(fallback); void db.removeChannel(channel); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); audio.current?.close(); audio.current = null; };
  }, [db, salonId, load]);
  useEffect(() => { if (first.current) { first.current = false; return; } const count = items.filter(x => !x.read_at).length; document.title = (count ? "(" + count + ") " : "") + "Menuun · " + (ar ? "مساحة المالك" : "Owner workspace"); return () => { document.title = "Menuun"; }; }, [items, ar]);

  async function enableSound() {
    try {
      const C = window.AudioContext, ctx = audio.current || (audio.current = new C());
      await ctx.resume(); setEnabled(true); localStorage.setItem("menuun-owner-sound", "on"); setBlocked(false);
      const now = ctx.currentTime;
      [659.25, 880].forEach((hz, i) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = hz; g.gain.setValueAtTime(.0001, now + i * .16); g.gain.exponentialRampToValueAtTime(Math.max(.001, volume * .12), now + i * .16 + .02); g.gain.exponentialRampToValueAtTime(.0001, now + i * .16 + .22); o.connect(g); g.connect(ctx.destination); o.start(now + i * .16); o.stop(now + i * .16 + .24); });
    } catch { setBlocked(true); }
  }
  async function testSound() {
    setTestResult("");
    try {
      if (!enabled) { await enableSound(); setTestResult(ar ? "تم تفعيل الصوت وتشغيل الاختبار." : "Sound enabled and test tone played."); return; }
      await chime(); setTestResult(ar ? "تم إرسال نغمة الاختبار." : "Test tone requested.");
    } catch { setBlocked(true); setTestResult(ar ? "تعذر تشغيل الصوت في المتصفح." : "The browser could not play audio."); }
  }
  async function markRead(id: string) {
    const { error } = await db.from("notifications").update({ read_at: new Date().toISOString() }).eq("id", id);
    if (error) { setError(ar ? "تعذر تحديث الإشعار." : "Could not update notification."); return; }
    setItems(xs => xs.map(x => x.id === id ? { ...x, read_at: new Date().toISOString() } : x));
  }

  const completed = jobs.filter(x => x.status === "completed");
  const unassigned = completed.filter(x => !x.barber_id).length;
  const statusCounts = ["pending", "confirmed", "reschedule_requested", "completed", "cancelled", "no_show"]
    .map(status => ({ status, count: stats?.booking_status?.[status] ?? jobs.filter(x => x.status === status).length }));

  function exportCsv() {
    const rows = [["scheduled_at", "status", "price_sar_snapshot", "barber_id"], ...jobs.map(x => [x.starts_at, x.status, String(x.price_sar_snapshot ?? ""), x.barber_id || "Unassigned"])];
    const csv = rows.map(row => row.map(value => '"' + String(value).replaceAll('"', '""') + '"').join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url; link.download = "menuun-owner-stats-" + period.from + "-to-" + period.to + ".csv"; link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="owner-notifications-stats">
      <section className="owner-panel owner-notifications-panel" id="owner-focus-notifications" aria-label={text.notifications}>
        <div className="owner-section-head">
          <Bell size={18} aria-hidden="true" />
          <h2>{text.notifications}</h2>
          <span className="owner-sound-controls">
            <button type="button" className="owner-icon-button" aria-label={enabled ? (ar ? "كتم صوت الحجز" : "Disable sound") : text.sound} onClick={() => { if (enabled) { setEnabled(false); localStorage.setItem("menuun-owner-sound", "off"); } else void enableSound(); }}>
              {enabled ? <Volume2 size={17} aria-hidden="true" /> : <VolumeX size={17} aria-hidden="true" />}
            </button>
            <label className="owner-sound-volume">
              {text.volume}
              <input aria-label={text.volume} type="range" min="0" max="1" step=".05" value={volume} onChange={e => { const v = Number(e.target.value); setVolume(v); localStorage.setItem("menuun-owner-volume", String(v)); }} />
            </label>
            <button type="button" className="owner-small-primary" onClick={() => void testSound()}>{ar ? "اختبار الصوت" : "Test sound"}</button>
            <small role="status">{testResult || (blocked ? (ar ? "محظور من المتصفح" : "Blocked by browser") : enabled ? (ar ? "الصوت: يعمل" : "Sound: on") : (ar ? "الصوت: متوقف" : "Sound: off"))}</small>
          </span>
        </div>
        {banner && (
          <div className="owner-notice" role="status">
            <strong>{text.sound}</strong>
            <p>{text.help}</p>
            <button type="button" className="owner-small-primary" onClick={() => void enableSound()}>{text.sound}</button>
            <button type="button" className="owner-small-primary" onClick={() => { setBanner(false); localStorage.setItem("menuun-owner-sound-banner-dismissed", "yes"); }}>{text.later}</button>
            {blocked && <p>{text.blocked}</p>}
          </div>
        )}
        {items.length ? items.map(item => {
          const copyText = localized(item);
          return (
            <article key={item.id} className={item.read_at ? "owner-notification is-read" : "owner-notification"}>
              <strong>{copyText.title}</strong>
              <p>{copyText.body}</p>
              <small>{new Date(item.created_at).toLocaleString(ar ? "ar-SA" : "en-SA", { timeZone: tz })}</small>
              {!item.read_at && <button type="button" className="owner-small-primary" onClick={() => void markRead(item.id)}>{text.read}</button>}
            </article>
          );
        }) : <p className="owner-empty">{text.empty}</p>}
        {error && <p role="status" className="owner-notice">{error}</p>}
      </section>

      {showRevenue && (
        <details className="owner-panel owner-performance" id="owner-focus-revenue" open={defaultOpenPerformance || undefined}>
          <summary className="owner-performance-summary">
            <Wallet size={18} aria-hidden="true" />
            <span>{text.performance}</span>
            <ChevronDown size={16} aria-hidden="true" className="owner-performance-chevron" />
          </summary>
          {revenueUnavailable ? (
            <p className="owner-notice" role="status">{text.revenueUnavailable}</p>
          ) : (
            <div className="owner-performance-body">
              <div className="owner-range-chips" role="group" aria-label={text.performance}>
                {(["today", "next7", "month", "custom"] as Range[]).map(x => (
                  <button key={x} type="button" className={range === x ? "owner-chip is-active" : "owner-chip"} aria-pressed={range === x} onClick={() => setRange(x)}>{text[x]}</button>
                ))}
                <button type="button" className="owner-chip" onClick={exportCsv}>CSV</button>
              </div>
              {range === "custom" && (
                <div className="owner-range-custom">
                  <label>{ar ? "من" : "From"} <input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
                  <label>{ar ? "إلى" : "To"} <input type="date" min={from} value={to} onChange={e => setTo(e.target.value)} /></label>
                </div>
              )}
              <h3 className="owner-subhead">{text.collected}</h3>
              <p className="owner-revenue-total">{stats ? money(stats.total_revenue_sar) : "—"}</p>
              <small>{text.basis}</small>
              <h3 className="owner-subhead">{text.statuses}</h3>
              <div className="owner-status-counts">
                {statusCounts.map(x => <span key={x.status} className="owner-badge">{statusLabels[x.status]?.[ar ? "ar" : "en"] || x.status}: {x.count}</span>)}
              </div>
              <div className="owner-stat-grid owner-performance-stats">
                <div className="owner-stat"><p>{text.completed}</p><strong>{stats?.completed_jobs ?? completed.length}</strong></div>
                <div className="owner-stat"><p>{text.awaiting}</p><strong>{stats ? money(stats.awaiting_collection_sar) : "—"}</strong>{stats && <small>{stats.awaiting_collection_count}</small>}</div>
                <div className="owner-stat"><p>{text.unassigned}</p><strong>{stats?.unassigned_completed_jobs ?? unassigned}</strong></div>
              </div>
              {stats?.by_barber?.map(x => <p key={x.barber_id || "unassigned"}>{x.barber_name}: <strong>{money(x.revenue_sar)}</strong></p>)}
              {stats?.by_payment_method?.map((x, i) => <p key={x.payment_method || i}>{x.payment_method ? (lang === "ar" ? ({cash:"نقداً",card:"بطاقة",transfer:"تحويل"} as Record<string,string>)[x.payment_method] || x.payment_method : x.payment_method) : "—"}: <strong>{money(x.revenue_sar)}</strong></p>)}
              {stats && (
                <div className="owner-analytics">
                  <div className="owner-stat-grid owner-performance-stats">
                    {[{ label: analyticsText.completion, value: pct(stats.completion_rate_pct) }, { label: analyticsText.cancellation, value: pct(stats.cancellation_rate_pct) }, { label: analyticsText.noShow, value: pct(stats.no_show_rate_pct) }, { label: analyticsText.averageTicket, value: stats.average_ticket_sar == null ? "—" : money(stats.average_ticket_sar) }].map(x => (
                      <div className="owner-stat" key={x.label}><p>{x.label}</p><strong>{x.value}</strong></div>
                    ))}
                  </div>
                  <div><h3>{analyticsText.expected} / {analyticsText.collectedLabel}</h3><p>{analyticsText.expected}: <strong>{money(stats.expected_vs_collected.expected_sar)}</strong></p><p>{analyticsText.collectedLabel}: <strong>{money(stats.expected_vs_collected.collected_sar)}</strong></p><p>{text.awaiting}: <strong>{money(stats.expected_vs_collected.awaiting_collection_sar)}</strong></p></div>
                  <div><h3>{analyticsText.comparison} ({stats.previous_period.from} – {stats.previous_period.to})</h3><p>{analyticsText.expected}: {pct(stats.previous_period.expected_change_pct)}</p><p>{analyticsText.collectedLabel}: {pct(stats.previous_period.collected_change_pct)}</p></div>
                  <div><h3>{analyticsText.newCustomers} / {analyticsText.returning}</h3><p>{analyticsText.newCustomers}: {stats.new_vs_returning.new_customers} · {analyticsText.returning}: {stats.new_vs_returning.returning_customers}</p></div>
                  <div><h3>{analyticsText.topServices}</h3>{stats.top_services.length ? stats.top_services.map(x => <p key={x.service_name}>{x.service_name}: {x.completed_jobs} · {money(x.expected_sar)}</p>) : <p>{text.empty}</p>}</div>
                  <div><h3>{analyticsText.busiestDays}</h3>{stats.busiest_days.length ? stats.busiest_days.map(x => <p key={x.weekday}>{(ar ? ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"])[x.weekday]}: {x.bookings}</p>) : <p>{text.empty}</p>}</div>
                  <div><h3>{analyticsText.busiestHours}</h3>{stats.busiest_hours.length ? stats.busiest_hours.map(x => <p key={x.hour}>{String(x.hour).padStart(2, "0")}:00 · {x.bookings}</p>) : <p>{text.empty}</p>}</div>
                  <div><h3>{analyticsText.trend}</h3>{stats.daily_trend.length ? (() => { const max = Math.max(1, ...stats.daily_trend.map(x => x.bookings)); return stats.daily_trend.map(x => (<div key={x.date} className="owner-trend-row"><small>{x.date}</small><div className="owner-trend-bar" aria-label={analyticsText.bookings + ": " + x.bookings}><div style={{ width: (x.bookings / max * 100) + "%" }} /></div><small>{x.bookings}</small></div>)); })() : <p>{text.empty}</p>}</div>
                  <div><h3>{analyticsText.jobs} — {analyticsText.utilization}</h3><div className="owner-table-scroll"><table className="owner-analytics-table"><thead><tr><th>{ar ? "الفريق" : "Staff"}</th><th>{analyticsText.jobs}</th><th>{analyticsText.collectedLabel}</th><th>{text.awaiting}</th><th>{analyticsText.utilization}</th></tr></thead><tbody>{[...stats.by_barber_detail, stats.unassigned_detail].map(x => (<tr key={x.barber_id || "unassigned"}><td data-label={ar ? "الفريق" : "Staff"}>{x.barber_name}</td><td data-label={analyticsText.jobs}>{x.completed_jobs}</td><td data-label={analyticsText.collectedLabel}>{money(x.collected_sar)}</td><td data-label={text.awaiting}>{money(x.awaiting_collection_sar)}</td><td data-label={analyticsText.utilization}>{pct(x.utilization_pct)}</td></tr>))}</tbody></table></div></div>
                  {stats.insights.length > 0 && <div><h3>{analyticsText.insights}</h3>{stats.insights.map((x, i) => <p key={x.code + "-" + i}>{analyticsText[x.code as keyof typeof analyticsText] || x.code}: {x.value}</p>)}</div>}
                </div>
              )}
            </div>
          )}
        </details>
      )}
    </div>
  );
}
