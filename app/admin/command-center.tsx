"use client";

// Owner command center: metrics, attention list, customers by stage
// with WhatsApp outreach (Ahmed opens wa.me himself — nothing sends
// automatically), trial extension, freeze/delete, support inbox, and
// admin Push registration. All data via admin-only RPCs; the panel
// above it already verified is_platform_admin() before mounting this.

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bell, MessageCircle, Snowflake, Trash2, LifeBuoy, CalendarPlus, Check, Download, Globe, ExternalLink } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  STAGES, customerStage, stageLabel, stageNextAction, whatsappOutreach, salonHealth, customersCsv, attentionReason,
} from "@/lib/owner-admin.mjs";
import styles from "./admin.module.css";

type Customer = Record<string, any>;
type Overview = Record<string, any>;

export default function CommandCenter({ ar }: { ar: boolean }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [support, setSupport] = useState<Customer[]>([]);
  const [pages, setPages] = useState<Customer[]>([]);
  const [pagesFilter, setPagesFilter] = useState("published");
  const [stageFilter, setStageFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [noteDraft, setNoteDraft] = useState<Record<string, string>>({});
  const [alertStatus, setAlertStatus] = useState<{ push: boolean; email: boolean } | null>(null);

  const db = useCallback(() => createSupabaseBrowserClient(), []);

  const load = useCallback(async () => {
    const client = db();
    const [ov, cu, sup, pg] = await Promise.all([
      client.rpc("admin_overview"),
      client.rpc("admin_customers", { p_search: search.trim() || null }),
      client.rpc("admin_support_inbox"),
      client.rpc("admin_published_pages"),
    ]);
    if (ov.error) throw ov.error;
    setOverview(ov.data as Overview);
    setCustomers(Array.isArray(cu.data) ? cu.data : []);
    setSupport(Array.isArray(sup.data) ? sup.data : []);
    setPages(Array.isArray(pg.data) ? pg.data : []);
  }, [db, search]);

  useEffect(() => {
    load().catch(() => setErr(ar
      ? "غرفة القيادة غير مفعّلة بعد في قاعدة البيانات (الترحيل لم يُطبق)."
      : "Command center backend not activated yet (migration pending)."));
    // Poll for new-subscriber events while the panel is open + ping
    // the alert dispatcher so Push/email go out even if Ahmed is away.
    const t = setInterval(() => {
      fetch("/api/admin/dispatch", { method: "POST" }).catch(() => {});
      load().catch(() => {});
    }, 60000);
    fetch("/api/admin/dispatch", { method: "POST" }).catch(() => {});
    fetch("/api/admin/dispatch").then((r) => r.json())
      .then((d) => setAlertStatus({ push: !!d.push_configured, email: !!d.email_configured }))
      .catch(() => {});
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const withStage = useMemo<Customer[]>(() => customers.map((c) => ({
    ...c, stage: customerStage(c), health: salonHealth(c),
  })), [customers]);
  const visible = stageFilter === "all"
    ? withStage : withStage.filter((c) => c.stage === stageFilter);
  const attention: Customer[] = withStage
    .map((c) => ({ ...c, reason: attentionReason(c) }))
    .filter((c) => c.reason);

  async function act(fn: () => Promise<void>, ok: string) {
    if (busy) return;
    setBusy(true); setErr(""); setMsg("");
    try { await fn(); setMsg(ok); await load(); }
    catch (e) {
      setErr(e instanceof Error ? e.message : (ar ? "تعذر الإجراء" : "Action failed"));
    } finally { setBusy(false); }
  }
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const { error } = await db().rpc(name, args);
    if (error) throw error;
  };

  async function enableAdminPush() {
    await act(async () => {
      const vapid = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      if (!vapid || !("serviceWorker" in navigator) || !("PushManager" in window)) {
        throw new Error(ar ? "Push غير متاح على هذا الجهاز/المتصفح" : "Push unavailable here");
      }
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error(ar ? "لم يُمنح إذن الإشعارات" : "Notification permission denied");
      const reg = await navigator.serviceWorker.ready;
      const key = Uint8Array.from(atob(vapid.replace(/-/g, "+").replace(/_/g, "/")
        + "=".repeat((4 - vapid.length % 4) % 4)), (ch) => ch.charCodeAt(0));
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: key,
      });
      const json = sub.toJSON();
      await rpc("register_admin_push", {
        p_endpoint: json.endpoint, p_p256dh: json.keys?.p256dh,
        p_auth: json.keys?.auth, p_locale: ar ? "ar" : "en",
      });
    }, ar ? "فعّلت إشعارات المشترك الجديد على هذا الجهاز." : "New-subscriber Push enabled on this device.");
  }

  const stat = (v: unknown, label: string, alert = false) => (
    <div className={`${styles.stat} ${alert ? styles.alert : ""}`}>
      <strong>{v == null ? "—" : String(v)}</strong><span>{label}</span>
    </div>
  );

  return (
    <div>
      <section className={styles.funnel} aria-label={ar ? "مؤشرات المنصة" : "Platform metrics"}>
        {stat(overview?.new_accounts_today, ar ? "مشتركون جدد اليوم" : "New today")}
        {stat(overview?.new_accounts_week, ar ? "جدد هذا الأسبوع" : "New this week")}
        {stat(overview?.salons_published, ar ? `صالون منشور من ${overview?.salons_total ?? "—"}` : "Published salons")}
        {stat(overview?.trials_ending_3d, ar ? "تجارب تنتهي خلال 3 أيام" : "Trials ending ≤3d", (overview?.trials_ending_3d || 0) > 0)}
        {stat(overview?.paid_active, ar ? "اشتراك مدفوع فعّال" : "Paid active")}
        {stat(overview?.bookings_today, ar ? "حجوزات اليوم بالمنصة" : "Bookings today")}
        {stat(overview?.revenue_month_sar, ar ? "إيراد الشهر المسجل (ر.س)" : "Month revenue SAR")}
        {stat(overview?.support_open, ar ? "طلبات دعم مفتوحة" : "Open support", (overview?.support_open || 0) > 0)}
      </section>

      {err && <p className={styles.error} role="alert">{err}</p>}
      {msg && <p className={styles.ok} role="status">{msg}</p>}

      <section className={styles.card}>
        <div className={styles.actions} style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>
            <Bell size={18} aria-hidden="true" /> {ar ? "أحداث المنصة" : "Platform events"}
            {overview?.unread_events ? ` (${overview.unread_events} ${ar ? "جديد" : "new"})` : ""}
          </h2>
          <div className={styles.actions}>
            <button type="button" className={styles.ghost} disabled={busy}
              onClick={() => void enableAdminPush()}>
              {ar ? "فعّل Push المشترك الجديد على هذا الجهاز" : "Enable new-subscriber Push here"}
            </button>
            <button type="button" className={styles.ghost} disabled={busy}
              onClick={() => void act(() => rpc("admin_mark_events_read", {}),
                ar ? "عُلّمت الأحداث كمقروءة." : "Events marked read.")}>
              <Check size={15} aria-hidden="true" /> {ar ? "تعليم كمقروء" : "Mark read"}
            </button>
          </div>
        </div>
        <p className={styles.muted} style={{ marginTop: 10 }}>
          {ar ? "حالة التنبيهات:" : "Alert status:"}{" "}
          {ar ? `Push على ${(overview?.admin_push_devices ?? 0)} جهاز` : `Push on ${overview?.admin_push_devices ?? 0} device(s)`}
          {(overview?.admin_push_devices ?? 0) === 0 && (ar ? " — فعّله من جوالك بالزر أعلاه ليصلك المشترك الجديد فوراً" : " — enable it on your phone above")}
          {" · "}
          {alertStatus?.email
            ? (ar ? "بريد التنبيه مفعّل" : "email alerts on")
            : (ar ? "بريد التنبيه غير مفعّل بعد (RESEND_API_KEY في Vercel)" : "email alerts off (RESEND_API_KEY in Vercel)")}
        </p>
        <ul className={styles.events} style={{ listStyle: "none", padding: 0, marginTop: 12 }}>
          {(overview?.events || []).slice(0, 10).map((e: Customer) => (
            <li key={e.id}>
              <strong>{{
                account_created: ar ? "مشترك جديد سجّل" : "New account",
                salon_created: ar ? "صالون جديد أُنشئ" : "New salon",
                support_requested: ar ? "طلب دعم" : "Support requested",
                support_revoked: ar ? "أُلغي تصريح دعم" : "Support revoked",
                salon_frozen: ar ? "جُمّد صالون" : "Salon frozen",
                salon_deleted: ar ? "حُذف صالون" : "Salon deleted",
                trial_extended: ar ? "مُددت تجربة" : "Trial extended",
                trial_ending: ar ? "تجربة تنتهي قريباً" : "Trial ending soon",
                trial_expired: ar ? "انتهت تجربة" : "Trial expired",
              }[e.kind as string] || e.kind}</strong>
              <span>{e.payload?.salon_name || e.payload?.name || e.payload?.email || ""}</span>
              <span className={styles.muted}>
                {new Date(e.created_at).toLocaleString(ar ? "ar-SA" : "en-GB")}
              </span>
              {!e.read_at && <span className={styles.badge}>{ar ? "جديد" : "new"}</span>}
            </li>
          ))}
          {!(overview?.events || []).length && (
            <li className={styles.muted}>{ar ? "لا أحداث بعد." : "No events yet."}</li>)}
        </ul>
      </section>

      {support.length > 0 && (
        <section className={styles.card} aria-label={ar ? "صندوق الدعم" : "Support inbox"}>
          <h2 style={{ marginTop: 0 }}><LifeBuoy size={18} aria-hidden="true" /> {ar ? "طلبات دعم بتصريح مؤقت" : "Support requests"}</h2>
          <ul className={styles.events} style={{ listStyle: "none", padding: 0 }}>
            {support.map((g) => (
              <li key={g.id}>
                <strong>{g.salon_name}</strong>
                <span>{g.level === "edit" ? (ar ? "تعديل" : "edit") : (ar ? "مشاهدة" : "view")}</span>
                <span className={styles.muted}>
                  {ar ? "ينتهي" : "expires"} {new Date(g.expires_at).toLocaleString(ar ? "ar-SA" : "en-GB")}
                </span>
                {g.message && <span>{g.message}</span>}
                <button type="button" className={styles.btn} disabled={busy}
                  onClick={() => void act(async () => {
                    await rpc("support_enter", { p_grant_id: g.id });
                    window.open(`/owner?support=${g.salon_id}`, "_blank");
                  }, ar ? "دخلت بوضع الدعم — الشريط ظاهر في الاستوديو." : "Entered support mode.")}>
                  {ar ? "افتح الصالون بوضع الدعم" : "Open in support mode"}
                </button>
                <button type="button" className={`${styles.ghost} ${styles.danger}`} disabled={busy}
                  onClick={() => void act(() => rpc("revoke_support", { p_grant_id: g.id }),
                    ar ? "أُنهي التصريح." : "Grant ended.")}>
                  {ar ? "إنهاء التصريح" : "End grant"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}


      <section className={styles.card} aria-label={ar ? "الصفحات المنشورة للعملاء" : "Published customer pages"}>
        <div className={styles.actions} style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>
            <Globe size={18} aria-hidden="true" /> {ar ? "صفحات العملاء" : "Customer pages"}
            {" "}({pages.filter((x) => x.is_published).length} {ar ? "منشورة" : "published"} / {pages.length})
          </h2>
          <select value={pagesFilter} onChange={(e) => setPagesFilter(e.target.value)}
            aria-label={ar ? "مرشح النشر" : "Publish filter"}
            style={{ minHeight: 44, borderRadius: 9, border: "1px solid #dfe4da", padding: "0 10px", font: "inherit", fontSize: 13 }}>
            <option value="published">{ar ? "المنشورة فقط" : "Published only"}</option>
            <option value="all">{ar ? "كل الصفحات" : "All pages"}</option>
            <option value="unpublished">{ar ? "غير المنشورة" : "Unpublished"}</option>
          </select>
        </div>
        <div className={styles.tableWrap}>
          <table className={styles.grid}>
            <thead><tr>
              <th>{ar ? "الصفحة" : "Page"}</th>
              <th>{ar ? "الحالة والقالب" : "Status & template"}</th>
              <th>{ar ? "آخر تحديث" : "Last updated"}</th>
              <th>{ar ? "معاينة" : "Preview"}</th>
            </tr></thead>
            <tbody>
              {pages
                .filter((x) => pagesFilter === "all"
                  || (pagesFilter === "published" ? x.is_published : !x.is_published))
                .map((x) => (
                  <tr key={x.salon_id}>
                    <td>
                      <strong>{x.name_ar}</strong>
                      <div className={styles.muted} dir="ltr">salon.menuun.com/s/{x.slug}</div>
                      <div className={styles.muted}>
                        {[x.owner_name, x.owner_email, x.city].filter(Boolean).join(" · ")}
                      </div>
                    </td>
                    <td data-label={ar ? "الحالة" : "Status"}>
                      <span className={styles.badge}>
                        {x.is_published ? (ar ? "منشورة" : "Published") : (ar ? "غير منشورة" : "Unpublished")}
                      </span>
                      <div className={styles.muted}>
                        {ar ? "القالب" : "Template"}: {{
                          rose: ar ? "النصل" : "The Blade",
                          oasis: ar ? "لؤلؤة" : "Lulua",
                          atelier: ar ? "المسرح" : "The Stage",
                          majlis: ar ? "المجلس" : "The Majlis Edit",
                        }[x.template_key as string] || x.template_key || "—"}
                        {" · "}{x.services_count} {ar ? "خدمة" : "services"}
                        {" · "}{x.bookings_count} {ar ? "حجز" : "bookings"}
                      </div>
                    </td>
                    <td data-label={ar ? "آخر تحديث" : "Updated"}>
                      {x.updated_at ? new Date(x.updated_at).toLocaleString(ar ? "ar-SA" : "en-GB") : "—"}
                    </td>
                    <td>
                      <a className={styles.btn} href={`/s/${x.slug}`} target="_blank" rel="noreferrer">
                        <ExternalLink size={15} aria-hidden="true" /> {ar ? "فتح الصفحة" : "Open page"}
                      </a>
                    </td>
                  </tr>
                ))}
              {!pages.length && (
                <tr><td colSpan={4} className={styles.muted}>
                  {ar ? "لا صفحات بعد (أو ترحيل الإصلاح لم يُطبق)." : "No pages yet (or fix migration pending)."}
                </td></tr>)}
            </tbody>
          </table>
        </div>
      </section>

      <section className={styles.card} aria-label={ar ? "العملاء ومراحلهم" : "Customers by stage"}>
        <h2 style={{ marginTop: 0 }}>{ar ? "العملاء — أين كل عميل وفي أي مرحلة؟" : "Customers by stage"}</h2>
        {attention.length > 0 && (
          <div className={styles.warn}>
            <strong>{ar ? `يحتاج انتباهك (${attention.length}):` : `Needs attention (${attention.length}):`}</strong>
            <ul style={{ margin: "8px 0 0", paddingInlineStart: 18, lineHeight: 2 }}>
              {attention.slice(0, 8).map((c) => (
                <li key={c.user_id}>
                  {c.salon_name || c.name || c.email} — {stageLabel(c.stage, ar)}
                  {c.reason === "trial_ending" && c.trial_ends_at
                    ? ` (${ar ? "تنتهي" : "ends"} ${new Date(c.trial_ends_at).toLocaleDateString(ar ? "ar-SA" : "en-GB")})` : ""}
                  {" · "}{stageNextAction(c.stage, ar)}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className={styles.toolbar}>
          <input value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder={ar ? "ابحث بالبريد أو اسم الصالون…" : "Search email or salon…"}
            aria-label={ar ? "بحث العملاء" : "Search customers"} />
          <button type="button" className={styles.btn} disabled={busy}
            onClick={() => void act(load, ar ? "حُدّثت القائمة." : "Refreshed.")}>
            {ar ? "بحث/تحديث" : "Search"}
          </button>
          <button type="button" className={styles.ghost} disabled={!visible.length}
            onClick={() => {
              const blob = new Blob(["\ufeff" + customersCsv(visible, ar)],
                { type: "text/csv;charset=utf-8" });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = "menuun-customers.csv"; a.click();
              URL.revokeObjectURL(a.href);
            }}>
            <Download size={15} aria-hidden="true" /> {ar ? "تصدير العملاء CSV" : "Export customers CSV"}
          </button>
          <select value={stageFilter} onChange={(e) => setStageFilter(e.target.value)}
            aria-label={ar ? "مرشح المرحلة" : "Stage filter"}
            style={{ minHeight: 44, borderRadius: 9, border: "1px solid #dfe4da", padding: "0 10px", font: "inherit", fontSize: 13 }}>
            <option value="all">{ar ? "كل المراحل" : "All stages"} ({withStage.length})</option>
            {STAGES.map((s) => (
              <option key={s.key} value={s.key}>
                {ar ? s.ar : s.en} ({withStage.filter((c) => c.stage === s.key).length})
              </option>
            ))}
          </select>
        </div>

        <div className={styles.tableWrap}>
          <table className={styles.grid}>
            <thead><tr>
              <th>{ar ? "العميل" : "Customer"}</th>
              <th>{ar ? "المرحلة والتقييم" : "Stage"}</th>
              <th>{ar ? "الصحة" : "Health"}</th>
              <th>{ar ? "تواصل وإجراءات" : "Actions"}</th>
            </tr></thead>
            <tbody>
              {visible.map((c) => {
                const wa = whatsappOutreach({
                  phone: c.phone, name: c.name, salonName: c.salon_name,
                  stage: c.stage, ar,
                });
                return (
                  <tr key={c.user_id}>
                    <td>
                      <strong>{c.salon_name || c.name || c.email}</strong>
                      <div className={styles.muted} dir="ltr">{c.email}</div>
                      {c.slug && <div className={styles.muted} dir="ltr">/s/{c.slug}</div>}
                      {c.city && <div className={styles.muted}>{c.city}</div>}
                      {c.phone && <div className={styles.muted} dir="ltr">{c.phone}</div>}
                      {(c.salons_count ?? 1) > 1 && (
                        <div className={styles.muted}>{ar ? `لديه ${c.salons_count} صالونات (يُعرض الأول)` : `${c.salons_count} salons (first shown)`}</div>)}
                      <div className={styles.muted}>
                        {ar ? "سجّل" : "joined"} {new Date(c.created_at).toLocaleDateString(ar ? "ar-SA" : "en-GB")}
                        {c.last_contacted_at && ` · ${ar ? "آخر تواصل" : "contacted"} ${new Date(c.last_contacted_at).toLocaleDateString(ar ? "ar-SA" : "en-GB")} (${c.contact_count})`}
                      </div>
                    </td>
                    <td data-label={ar ? "المرحلة" : "Stage"}>
                      <span className={styles.badge}>{stageLabel(c.stage, ar)}</span>
                      <div className={styles.muted}>{stageNextAction(c.stage, ar)}</div>
                      {c.plan_key && (
                        <div className={styles.muted}>
                          {ar ? "الباقة" : "Plan"}: {c.plan_key}
                          {c.current_period_end ? ` · ${ar ? "حتى" : "until"} ${new Date(c.current_period_end).toLocaleDateString(ar ? "ar-SA" : "en-GB")}` : ""}
                        </div>)}
                      {c.trial_ends_at && c.stage !== "paid" && (
                        <div className={styles.muted}>
                          {ar ? "التجربة حتى" : "trial until"} {new Date(c.trial_ends_at).toLocaleDateString(ar ? "ar-SA" : "en-GB")}
                        </div>)}
                      {c.last_activity_at && (
                        <div className={styles.muted}>
                          {ar ? "آخر نشاط" : "Last activity"} {new Date(c.last_activity_at).toLocaleDateString(ar ? "ar-SA" : "en-GB")}
                          {c.last_sign_in_at ? ` · ${ar ? "آخر دخول" : "last sign-in"} ${new Date(c.last_sign_in_at).toLocaleDateString(ar ? "ar-SA" : "en-GB")}` : ""}
                        </div>)}
                      {c.frozen && c.frozen_reason && (
                        <div className={styles.muted}>{ar ? "سبب التجميد" : "Freeze reason"}: {c.frozen_reason}</div>)}
                      {c.support_active && (
                        <div className={styles.muted}>{ar ? "تصريح دعم فعّال الآن" : "Support permit active"}</div>)}
                    </td>
                    <td data-label={ar ? "الصحة" : "Health"}>
                      {c.salon_id ? (
                        <>
                          <span className={styles.badge}>
                            {{ alive: ar ? "حيّ وينمو" : "Alive",
                               needs_push: ar ? "يحتاج دفعة" : "Needs push",
                               stale: ar ? "راكد" : "Stale" }[c.health.level as string]}
                          </span>
                          <div className={styles.muted}>
                            {c.services_count} {ar ? "خدمة" : "services"} · {c.specialists_count} {ar ? "مختص" : "team"} · {c.bookings_count} {ar ? "حجز" : "bookings"}
                            <br />{ar ? "حجوزات 7/30 يوماً" : "Bookings 7/30d"}: {c.bookings_7d ?? 0}/{c.bookings_30d ?? "—"}
                            {c.reviews_count != null ? ` · ${c.reviews_count} ${ar ? "تقييم" : "reviews"}` : ""}
                            {c.is_published ? ` · ${ar ? "منشور" : "published"}` : ` · ${ar ? "غير منشور" : "unpublished"}`}
                          </div>
                        </>
                      ) : <span className={styles.muted}>—</span>}
                    </td>
                    <td>
                      <div className={styles.actions}>
                        {wa ? (
                          <a className={styles.btn} href={wa} target="_blank" rel="noreferrer"
                            onClick={() => { void rpc("admin_mark_contacted", {
                              p_user_id: c.user_id, p_channel: "whatsapp", p_note: null,
                            }).catch(() => {}); }}>
                            <MessageCircle size={15} aria-hidden="true" /> {ar ? "واتساب برسالة جاهزة" : "WhatsApp"}
                          </a>
                        ) : (
                          <span className={styles.muted}>{ar ? "لا جوال مسجل" : "No phone"}</span>
                        )}
                        <a className={styles.ghost} href={`mailto:${c.email}`}>
                          {ar ? "بريد" : "Email"}
                        </a>
                        {c.salon_id && (
                          <>
                            <button type="button" className={styles.ghost} disabled={busy}
                              onClick={() => void act(() => rpc("admin_extend_trial", {
                                p_salon_id: c.salon_id, p_days: 7, p_reason: null,
                              }), ar ? "مُددت التجربة 7 أيام." : "Trial extended 7 days.")}>
                              <CalendarPlus size={15} aria-hidden="true" /> {ar ? "تمديد تجربة 7 أيام" : "+7d trial"}
                            </button>
                            <button type="button" className={styles.ghost} disabled={busy}
                              onClick={() => void act(() => rpc("admin_extend_trial", {
                                p_salon_id: c.salon_id, p_days: 14, p_reason: null,
                              }), ar ? "مُددت التجربة 14 يوماً." : "Trial extended 14 days.")}>
                              {ar ? "تمديد 14 يوماً" : "+14d"}
                            </button>
                            {c.frozen ? (
                              <button type="button" className={styles.ghost} disabled={busy}
                                onClick={() => void act(() => rpc("admin_unfreeze_salon", {
                                  p_salon_id: c.salon_id,
                                }), ar ? "فُك التجميد." : "Unfrozen.")}>
                                {ar ? "فك التجميد" : "Unfreeze"}
                              </button>
                            ) : (
                              <button type="button" className={`${styles.ghost} ${styles.danger}`} disabled={busy}
                                onClick={() => {
                                  const reason = window.prompt(ar
                                    ? "سبب التجميد (يظهر للمالك):" : "Freeze reason (shown to owner):");
                                  if (!reason?.trim()) return;
                                  void act(() => rpc("admin_freeze_salon", {
                                    p_salon_id: c.salon_id, p_reason: reason.trim(),
                                  }), ar ? "جُمّد الصالون وتوقف الحجز." : "Salon frozen.");
                                }}>
                                <Snowflake size={15} aria-hidden="true" /> {ar ? "تجميد" : "Freeze"}
                              </button>
                            )}
                            <button type="button" className={`${styles.ghost} ${styles.danger}`} disabled={busy}
                              onClick={() => {
                                const typed = window.prompt(ar
                                  ? `حذف نهائي لا يتراجع. اكتب اسم الصالون حرفياً للتأكيد: ${c.salon_name}`
                                  : `Permanent delete. Type the salon name exactly: ${c.salon_name}`);
                                if (!typed) return;
                                void act(() => rpc("admin_delete_salon", {
                                  p_salon_id: c.salon_id, p_confirm_name: typed.trim(),
                                }), ar ? "حُذف الصالون نهائياً وسُجل في الأحداث." : "Salon deleted.");
                              }}>
                              <Trash2 size={15} aria-hidden="true" /> {ar ? "حذف" : "Delete"}
                            </button>
                          </>
                        )}
                      </div>
                      <div className={styles.actions} style={{ marginTop: 8 }}>
                        <input value={noteDraft[c.user_id] ?? c.note ?? ""}
                          onChange={(e) => setNoteDraft((d) => ({ ...d, [c.user_id]: e.target.value }))}
                          placeholder={ar ? "ملاحظتك الخاصة عن هذا العميل…" : "Your private note…"}
                          aria-label={ar ? "ملاحظة" : "Note"}
                          style={{ flex: 1, minWidth: 160, minHeight: 40, borderRadius: 8, border: "1px solid #dfe4da", padding: "0 10px", font: "inherit", fontSize: 12 }} />
                        <button type="button" className={styles.ghost} disabled={busy}
                          onClick={() => void act(() => rpc("admin_set_customer_note", {
                            p_user_id: c.user_id,
                            p_note: noteDraft[c.user_id] ?? c.note ?? "",
                          }), ar ? "حُفظت الملاحظة." : "Note saved.")}>
                          {ar ? "حفظ" : "Save"}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!visible.length && (
                <tr><td colSpan={4} className={styles.muted}>
                  {ar ? "لا عملاء في هذه المرحلة." : "No customers in this stage."}
                </td></tr>)}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
