"use client";
// Batch 8 growth tab, wired to the real backend contract
// (backend-contract.md): loyalty, verified reviews, reports/CSV,
// commissions, owner backup export and the internal error log.
// Real data only. Session packages are intentionally
// absent until their backend exists (after batch 6 refunds).
import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import styles from "./batch8.module.css";
import { SectionHead, Stars, StateBlock, downloadCsv, fmtDate, fmtNum, fmtPct, fmtSar } from "./shared";
import type { Lang } from "./types";
import { appointmentsToCsv, compareSummaries, reportSummaryToCsv } from "@/lib/reports.mjs";
import { studioErrorMessage } from "@/lib/studio-errors.mjs";
import { phoneDigits } from "@/lib/phone-digits.mjs";
import { requestSalonRevalidate } from "@/lib/revalidate-salon-client";

type AnyRow = Record<string, any>;
export type GrowthAppointment = {
  id: string; customer_name: string; customer_phone?: string | null;
  starts_at: string; status: string;
  service_name_ar_snapshot?: string | null; service_name_en_snapshot?: string | null;
};
type Props = {
  lang: Lang; role: string; initialSection?: string | null;
  db: SupabaseClient | null; salonId: string;
  barbers: { id: string; display_name: string; display_name_en?: string | null }[];
  services: { id: string; name_ar: string; name_en?: string | null }[];
  appointments: GrowthAppointment[];
};

const SECTIONS = [
  { id: "loyalty", ar: "الولاء", en: "Loyalty", roles: ["owner", "manager", "receptionist"] },
  { id: "reviews", ar: "التقييمات", en: "Reviews", roles: ["owner", "manager", "receptionist", "specialist"] },
  { id: "reports", ar: "التقارير", en: "Reports", roles: ["owner", "manager", "receptionist", "specialist"] },
  { id: "commissions", ar: "العمولات", en: "Commissions", roles: ["owner", "manager", "specialist"] },
] as const;
type Section = (typeof SECTIONS)[number]["id"];

function isoDaysAgo(days: number) {
  const d = new Date(); d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}
const todayIso = () => new Date().toISOString().slice(0, 10);

export default function Batch8Studio(props: Props) {
  const { lang, role } = props;
  const ar = lang === "ar";
  const allowed = SECTIONS.filter((s) => (s.roles as readonly string[]).includes(role));
  const [section, setSection] = useState<Section>(
    allowed.some((s) => s.id === props.initialSection)
      ? (props.initialSection as Section) : (allowed[0]?.id || "loyalty"));
  if (!allowed.length) return null;
  return (
    <div className={styles.root} dir={ar ? "rtl" : "ltr"} lang={lang}>
      <div className={styles.chips} role="group" aria-label={ar ? "أقسام النمو" : "Growth sections"}>
        {allowed.map((s) => (
          <button key={s.id} type="button" className={styles.chip} aria-pressed={section === s.id}
            onClick={() => setSection(s.id)}>{ar ? s.ar : s.en}</button>
        ))}
      </div>
      {section === "loyalty" && <Loyalty {...props} />}
      {section === "reviews" && <Reviews {...props} />}
      {section === "reports" && <Reports {...props} />}
      {section === "commissions" && <Commissions {...props} />}
    </div>
  );
}

function useRpc(props: Props) {
  const { db, lang } = props;
  return useCallback(async (name: string, params: AnyRow) => {
    if (!db) throw new Error(lang === "ar" ? "الاتصال غير جاهز بعد." : "Connection is not ready yet.");
    const { data, error } = await db.rpc(name, params);
    if (error) throw new Error(studioErrorMessage(error, lang));
    return data as AnyRow;
  }, [db, lang]);
}
function useAct() {
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const act = useCallback(async (fn: () => Promise<string>) => {
    setBusy(true); setNotice("");
    try { setNotice(await fn()); }
    catch (e: any) { setNotice(e.message); }
    finally { setBusy(false); }
  }, []);
  return { notice, setNotice, busy, act };
}
function Notice({ text }: { text: string }) {
  if (!text) return null;
  return <div className={styles.notice} role="status">{text}</div>;
}

/* ---------------- Loyalty ---------------- */
function Loyalty(props: Props) {
  const { lang, role, salonId } = props;
  const ar = lang === "ar";
  const rpc = useRpc(props);
  const { notice, setNotice, busy, act } = useAct();
  const canEdit = role === "owner" || role === "manager";
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [settings, setSettings] = useState<AnyRow | null>(null);
  const [form, setForm] = useState<AnyRow>({});
  const [search, setSearch] = useState("");
  const [clients, setClients] = useState<AnyRow[]>([]);
  const [client, setClient] = useState<AnyRow | null>(null);
  const [loyalty, setLoyalty] = useState<AnyRow | null>(null);
  const [redeemPoints, setRedeemPoints] = useState("");
  // Idempotency keys: one per redeem/adjust intent, kept across a
  // failed retry so the server can deduplicate instead of deducting
  // twice; cleared on success or when the amount changes.
  const [redeemKey, setRedeemKey] = useState<string | null>(null);
  const [adjustKey, setAdjustKey] = useState<string | null>(null);
  const [adjustDelta, setAdjustDelta] = useState("");
  const [adjustReason, setAdjustReason] = useState("");

  const load = useCallback(async () => {
    setState("loading");
    try {
      const s = await rpc("get_loyalty_settings", { p_salon_id: salonId });
      setSettings(s); setForm(s); setState("ready");
    } catch (e: any) { setNotice(e.message); setState("error"); }
  }, [rpc, salonId, setNotice]);
  useEffect(() => { void load(); }, [load]);

  if (state === "loading") return <StateBlock state="loading" lang={lang} />;
  if (state === "error") return <><Notice text={notice} /><StateBlock state="error" lang={lang} onRetry={load} /></>;
  const num = (key: string, label: string, step = "1") => (
    <div className={styles.field}><label>{label}</label>
      <input className={styles.input} type="number" min="0" step={step} disabled={!canEdit}
        value={form[key] ?? ""} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></div>
  );
  const refreshClient = async () => {
    if (client) setLoyalty(await rpc("get_client_loyalty", { p_salon_id: salonId, p_client_id: client.id }));
  };
  return (
    <div>
      <SectionHead eyebrow={ar ? "الولاء" : "LOYALTY"}
        title={ar ? "نقاط تكافئ العودة" : "Points that reward coming back"}
        lead={ar
          ? "النقاط مجاملة من صالونك وليست مالاً: تُكسب تلقائياً عند إكمال الموعد فقط، والاستبدال بقرارك أنت، ولا يتغيّر أي سعر تلقائياً."
          : "Points are a courtesy from your salon, not money: earned automatically only when an appointment completes, redeemed only by your decision, and no price ever changes automatically."} />
      <Notice text={notice} />
      <section className={styles.card}>
        <div className={styles.switchRow}>
          <div><strong>{ar ? "برنامج الولاء" : "Loyalty program"}</strong>
            <div className={styles.muted}>{settings?.enabled
              ? (ar ? "مفعّل — تُكسب النقاط عند إكمال المواعيد." : "On — points are earned on completed appointments.")
              : (ar ? "متوقف — لا كسب جديد، والأرصدة محفوظة." : "Off — no new earning; balances are kept.")}</div></div>
          <button type="button" role="switch" aria-checked={Boolean(form.enabled)} disabled={!canEdit}
            className={styles.switch} aria-label={ar ? "تفعيل الولاء" : "Enable loyalty"}
            onClick={() => setForm({ ...form, enabled: !form.enabled })} />
        </div>
        <div className={styles.formGrid}>
          {num("points_per_visit", ar ? "نقاط لكل زيارة مكتملة" : "Points per completed visit")}
          {num("points_per_sar", ar ? "نقاط لكل ريال من قيمة الموعد" : "Points per SAR of appointment value", "0.1")}
          {num("redemption_min_points", ar ? "الحد الأدنى للاستبدال (نقاط)" : "Redemption minimum (points)")}
          {num("expiry_days", ar ? "انتهاء النقاط بعد (يوم، فارغ = بلا انتهاء)" : "Points expire after (days, empty = never)")}
          <div className={styles.field}><label>{ar ? "اسم المكافأة (عربي)" : "Reward label (Arabic)"}</label>
            <input className={styles.input} disabled={!canEdit} value={form.reward_label_ar ?? ""}
              placeholder={ar ? "مثال: تهذيب لحية مجاني" : "e.g. Free beard trim"}
              onChange={(e) => setForm({ ...form, reward_label_ar: e.target.value })} /></div>
          <div className={styles.field}><label>{ar ? "اسم المكافأة (إنجليزي)" : "Reward label (English)"}</label>
            <input className={styles.input} disabled={!canEdit} value={form.reward_label_en ?? ""}
              onChange={(e) => setForm({ ...form, reward_label_en: e.target.value })} /></div>
        </div>
        {canEdit && <button type="button" className={styles.btn} disabled={busy} onClick={() => act(async () => {
          const s = await rpc("upsert_loyalty_settings", {
            p_salon_id: salonId, p_enabled: Boolean(form.enabled),
            p_points_per_visit: Number(form.points_per_visit) || 0,
            p_points_per_sar: Number(form.points_per_sar) || 0,
            p_redemption_min_points: Number(form.redemption_min_points) || 1,
            p_expiry_days: form.expiry_days === "" || form.expiry_days == null ? null : Number(form.expiry_days),
            p_reward_label_ar: form.reward_label_ar || null,
            p_reward_label_en: form.reward_label_en || null,
          });
          setSettings(s); setForm(s);
          return ar ? "حُفظت إعدادات الولاء." : "Loyalty settings saved.";
        })}>{ar ? "حفظ الإعدادات" : "Save settings"}</button>}
      </section>

      <section className={styles.card}>
        <h3>{ar ? "رصيد عميل" : "Client balance"}</h3>
        <div className={styles.row}>
          <input className={styles.input} value={search} placeholder={ar ? "ابحث بالاسم أو الجوال…" : "Search by name or phone…"}
            onChange={(e) => setSearch(e.target.value)} aria-label={ar ? "بحث عميل" : "Search client"} />
          <button type="button" className={styles.btn} disabled={busy} onClick={() => act(async () => {
            const rows = await rpc("list_clients", {
              p_salon_id: salonId, p_search: search.trim() || null,
              p_include_archived: false, p_limit: 20, p_cursor_name: null, p_cursor_id: null,
            }) as unknown as AnyRow;
            setClients(Array.isArray(rows) ? rows : rows?.clients || []);
            return "";
          })}>{ar ? "بحث" : "Search"}</button>
        </div>
        {clients.map((c) => (
          <div key={c.id} className={styles.spread}>
            <span>{c.display_name}{c.phone_normalized ? ` · ${String(c.phone_normalized).slice(-4)}` : ""}</span>
            <button type="button" className={styles.btnGhost} onClick={() => act(async () => {
              setClient(c);
              setLoyalty(await rpc("get_client_loyalty", { p_salon_id: salonId, p_client_id: c.id }));
              return "";
            })}>{ar ? "عرض الرصيد" : "View balance"}</button>
          </div>
        ))}
        {client && loyalty && (
          <div>
            <div className={styles.kpis}>
              {([["balance", ar ? "الرصيد" : "Balance"],
                 ["lifetime_earned", ar ? "كسب إجمالاً" : "Lifetime earned"],
                 ["lifetime_redeemed", ar ? "استبدل إجمالاً" : "Lifetime redeemed"],
                 ["expiring_within_30_days", ar ? `ينتهي خلال ${fmtNum(30, lang)} يوماً` : "Expiring in 30 days"]] as const).map(([k, label]) => (
                <div className={styles.kpi} key={k}><span className={styles.kpiLabel}>{label}</span>
                  <strong className={styles.kpiValue}>{fmtNum(loyalty[k] ?? 0, lang)}</strong></div>
              ))}
            </div>
            {canEdit && (
              <div className={styles.row}>
                <input className={styles.input} type="number" min="1" value={redeemPoints}
                  placeholder={ar ? "نقاط الاستبدال" : "Points to redeem"} aria-label={ar ? "نقاط الاستبدال" : "Points to redeem"}
                  onChange={(e) => { setRedeemPoints(e.target.value); setRedeemKey(null); }} />
                <button type="button" className={styles.btn} disabled={busy} onClick={() => act(async () => {
                  const key = redeemKey || crypto.randomUUID();
                  setRedeemKey(key);
                  const r = await rpc("redeem_loyalty_points", {
                    p_salon_id: salonId, p_client_id: client.id,
                    p_points: Number(redeemPoints), p_note: null,
                    p_idempotency_key: key });
                  setRedeemKey(null);
                  await refreshClient();
                  return ar ? `تم الاستبدال. الرصيد الآن ${fmtNum(Number(r.balance || 0), lang)}.` : `Redeemed. Balance is now ${fmtNum(Number(r.balance || 0), lang)}.`;
                })}>{ar ? "استبدال" : "Redeem"}</button>
              </div>
            )}
            {role === "owner" && (
              <div className={styles.row}>
                <input className={styles.input} type="number" value={adjustDelta}
                  placeholder={ar ? "تعديل يدوي (+/-)" : "Manual adjust (+/-)"} aria-label={ar ? "تعديل يدوي" : "Manual adjust"}
                  onChange={(e) => { setAdjustDelta(e.target.value); setAdjustKey(null); }} />
                <input className={styles.input} value={adjustReason}
                  placeholder={ar ? "سبب التعديل (إلزامي)" : "Reason (required)"} aria-label={ar ? "سبب التعديل" : "Adjust reason"}
                  onChange={(e) => setAdjustReason(e.target.value)} />
                <button type="button" className={styles.btnGhost} disabled={busy} onClick={() => act(async () => {
                  const key = adjustKey || crypto.randomUUID();
                  setAdjustKey(key);
                  await rpc("adjust_loyalty_points", {
                    p_salon_id: salonId, p_client_id: client.id,
                    p_delta: Number(adjustDelta), p_reason: adjustReason,
                    p_idempotency_key: key });
                  setAdjustKey(null);
                  await refreshClient();
                  return ar ? "سُجّل التعديل في دفتر الحركات." : "Adjustment recorded in the ledger.";
                })}>{ar ? "تعديل" : "Adjust"}</button>
              </div>
            )}
            <div className={styles.tableWrap}><table className={styles.table}>
              <thead><tr><th>{ar ? "الحركة" : "Movement"}</th><th>{ar ? "النقاط" : "Points"}</th><th>{ar ? "التاريخ" : "Date"}</th></tr></thead>
              <tbody>{(loyalty.transactions || []).map((t: AnyRow) => (
                <tr key={t.id}>
                  <td data-label={ar ? "الحركة" : "Movement"}>{{ earn: ar ? "كسب" : "Earned", redeem: ar ? "استبدال" : "Redeemed", expire: ar ? "انتهاء" : "Expired", adjust: ar ? "تعديل يدوي" : "Manual adjust" }[t.kind as string] || t.kind}</td>
                  <td data-label={ar ? "النقاط" : "Points"} className={styles.num}>{fmtNum(Number(t.points || 0), lang)}</td>
                  <td data-label={ar ? "التاريخ" : "Date"}>{fmtDate(t.created_at, lang)}</td></tr>))}
              </tbody></table></div>
          </div>
        )}
      </section>
    </div>
  );
}

/* ---------------- Reviews ---------------- */
function Reviews(props: Props) {
  const { lang, role, salonId, appointments } = props;
  const ar = lang === "ar";
  const rpc = useRpc(props);
  const { notice, setNotice, busy, act } = useAct();
  const canModerate = role === "owner" || role === "manager";
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [data, setData] = useState<AnyRow | null>(null);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [hideReasons, setHideReasons] = useState<Record<string, string>>({});
  const [issued, setIssued] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setState("loading");
    try {
      setData(await rpc("list_salon_reviews", { p_salon_id: salonId, p_status: null, p_limit: 50, p_offset: 0 }));
      setState("ready");
    } catch (e: any) { setNotice(e.message); setState("error"); }
  }, [rpc, salonId, setNotice]);
  useEffect(() => { void load(); }, [load]);

  if (state === "loading") return <StateBlock state="loading" lang={lang} />;
  if (state === "error") return <><Notice text={notice} /><StateBlock state="error" lang={lang} onRetry={load} /></>;
  const reviews: AnyRow[] = data?.reviews || [];
  const completed = appointments.filter((a) => a.status === "completed").slice(0, 20);
  return (
    <div>
      <SectionHead eyebrow={ar ? "التقييمات الموثقة" : "VERIFIED REVIEWS"}
        title={ar ? "تقييمات من زيارات مكتملة فقط" : "Reviews from completed visits only"}
        lead={ar
          ? `رابط آمن أحادي الاستخدام لكل موعد مكتمل، ترسله أنت يدوياً. لا يظهر متوسط علني قبل ${fmtNum(3, lang)} تقييمات ظاهرة، والإخفاء بسبب موثق وعدد المخفية معلن — لا حذف أبداً.`
          : "One secure single-use link per completed appointment, sent by you manually. No public average before 3 visible reviews; hiding needs a documented reason and the hidden count is public — never deleted."} />
      <Notice text={notice} />
      <div className={styles.kpis}>
        <div className={styles.kpi}><span className={styles.kpiLabel}>{ar ? "ظاهرة" : "Visible"}</span>
          <strong className={styles.kpiValue}>{fmtNum(data?.visible_count ?? 0, lang)}</strong></div>
        <div className={styles.kpi}><span className={styles.kpiLabel}>{ar ? "مخفية (عددها معلن)" : "Hidden (count is public)"}</span>
          <strong className={styles.kpiValue}>{fmtNum(data?.hidden_count ?? 0, lang)}</strong></div>
      </div>

      {role !== "specialist" && (
        <section className={styles.card}>
          <h3>{ar ? "إصدار رابط تقييم لموعد مكتمل" : "Issue a review link for a completed appointment"}</h3>
          {completed.length === 0 && <p className={styles.muted}>
            {ar ? "لا مواعيد مكتملة في النافذة الحالية." : "No completed appointments in the current window."}</p>}
          {completed.map((a) => (
            <div key={a.id} className={styles.spread}>
              <span>{a.customer_name} · {(ar ? a.service_name_ar_snapshot : a.service_name_en_snapshot || a.service_name_ar_snapshot) || "—"} · {fmtDate(a.starts_at, lang)}</span>
              {issued[a.id] ? (
                <span className={styles.row}>
                  <input className={styles.input} readOnly value={issued[a.id]} aria-label={ar ? "رابط التقييم" : "Review link"} />
                  <button type="button" className={styles.btnGhost}
                    onClick={() => navigator.clipboard?.writeText(issued[a.id])}>{ar ? "نسخ" : "Copy"}</button>
                  {a.customer_phone && (
                    <a className={styles.btnGhost} target="_blank" rel="noopener noreferrer"
                      href={`https://wa.me/${phoneDigits(a.customer_phone).replace(/^0/, "966")}?text=${encodeURIComponent(
                        (ar ? "يسعدنا تقييمك لزيارتك: " : "We would love your review of your visit: ") + issued[a.id])}`}>
                      {ar ? "واتساب" : "WhatsApp"}</a>)}
                </span>
              ) : (
                <button type="button" className={styles.btnGhost} disabled={busy} onClick={() => act(async () => {
                  const r = await rpc("issue_review_link", { p_salon_id: salonId, p_appointment_id: a.id });
                  setIssued((prev) => ({ ...prev, [a.id]: `${window.location.origin}/review/${r.review_token}` }));
                  return ar ? "أُصدر الرابط — يظهر مرة واحدة هنا، أرسله لعميلك الآن. إعادة الإصدار تُلغي السابق."
                    : "Link issued — shown once here; send it to your client now. Re-issuing cancels the previous one.";
                })}>{ar ? "إصدار رابط" : "Issue link"}</button>
              )}
            </div>
          ))}
        </section>
      )}

      {reviews.length === 0 && <StateBlock state="empty" lang={lang}
        emptyTitle={ar ? "لا تقييمات بعد" : "No reviews yet"}
        emptyText={ar ? "أصدر رابطاً بعد أول موعد مكتمل." : "Issue a link after the first completed appointment."} />}
      {reviews.map((r) => (
        <article key={r.id} className={`${styles.reviewCard} ${r.status === "hidden" ? styles.hiddenCard : ""}`}>
          <div className={styles.spread}>
            <Stars rating={r.rating} lang={lang} />
            <span className={styles.badge}>{r.status === "hidden" ? (ar ? "مخفي" : "Hidden") : (ar ? "ظاهر" : "Visible")}</span>
          </div>
          <p>{r.comment || (ar ? "بدون تعليق" : "No comment")}</p>
          <p className={styles.muted}>{r.display_name || r.customer_name || (ar ? "عميل موثق" : "Verified client")}
            {r.service_name_ar ? ` · ${r.service_name_ar}` : ""}{r.barber_name ? ` · ${r.barber_name}` : ""}
            {` · ${fmtDate(r.created_at, lang)}`}</p>
          {r.hidden_reason && <p className={styles.muted}>{ar ? "سبب الإخفاء: " : "Hide reason: "}{r.hidden_reason}</p>}
          {r.owner_reply && <div className={styles.replyBox}><strong>{ar ? "رد الصالون" : "Salon reply"}</strong><p>{r.owner_reply}</p></div>}
          {canModerate && (
            <div>
              <div className={styles.row}>
                <input className={styles.input} value={replies[r.id] ?? ""}
                  placeholder={ar ? "ردّك على التقييم…" : "Your reply…"} aria-label={ar ? "الرد على التقييم" : "Reply to review"}
                  onChange={(e) => setReplies({ ...replies, [r.id]: e.target.value })} />
                <button type="button" className={styles.btn} disabled={busy} onClick={() => act(async () => {
                  await rpc("reply_to_review", { p_salon_id: salonId, p_review_id: r.id, p_reply: replies[r.id] || "" });
                  requestSalonRevalidate({ salonId });
                  await load(); return ar ? "نُشر ردك تحت التقييم." : "Your reply is published under the review.";
                })}>{ar ? "نشر الرد" : "Publish reply"}</button>
              </div>
              {r.status === "visible" ? (
                <div className={styles.row}>
                  <input className={styles.input} value={hideReasons[r.id] ?? ""}
                    placeholder={ar ? "سبب الإخفاء الموثق (إلزامي)" : "Documented hide reason (required)"}
                    aria-label={ar ? "سبب الإخفاء" : "Hide reason"}
                    onChange={(e) => setHideReasons({ ...hideReasons, [r.id]: e.target.value })} />
                  <button type="button" className={styles.btnDanger} disabled={busy} onClick={() => act(async () => {
                    await rpc("set_review_visibility", { p_salon_id: salonId, p_review_id: r.id, p_hidden: true, p_reason: hideReasons[r.id] || "" });
                    requestSalonRevalidate({ salonId });
                    await load(); return ar ? "أُخفي التقييم بسبب موثق؛ عدده يبقى معلناً." : "Review hidden with a documented reason; its count stays public.";
                  })}>{ar ? "إخفاء" : "Hide"}</button>
                </div>
              ) : (
                <button type="button" className={styles.btnGhost} disabled={busy} onClick={() => act(async () => {
                  await rpc("set_review_visibility", { p_salon_id: salonId, p_review_id: r.id, p_hidden: false, p_reason: null });
                  requestSalonRevalidate({ salonId });
                  await load(); return ar ? "أُعيد إظهار التقييم." : "Review is visible again.";
                })}>{ar ? "إعادة إظهار" : "Unhide"}</button>
              )}
            </div>
          )}
        </article>
      ))}
    </div>
  );
}

/* ---------------- Reports + backup + error log ---------------- */
function Reports(props: Props) {
  const { lang, role, salonId } = props;
  const ar = lang === "ar";
  const rpc = useRpc(props);
  const { notice, setNotice, busy, act } = useAct();
  const [from, setFrom] = useState(isoDaysAgo(29));
  const [to, setTo] = useState(todayIso());
  const [report, setReport] = useState<AnyRow | null>(null);
  const [errors, setErrors] = useState<AnyRow[] | null>(null);

  const load = useCallback(async () => {
    setReport(await rpc("get_salon_report", { p_salon_id: salonId, p_from: from, p_to: to }));
  }, [rpc, salonId, from, to]);
  useEffect(() => { load().catch((e) => setNotice(e.message)); }, [load, setNotice]);

  const s = report?.summary || {};
  const cmp: AnyRow = report ? compareSummaries(report.summary, report.previous_summary) : {};
  const kpi = (key: string, label: string, money = false) => {
    const v = s[key];
    const d = cmp[key]?.delta_pct;
    return (
      <div className={styles.kpi} key={key}><span className={styles.kpiLabel}>{label}</span>
        <strong className={styles.kpiValue}>{v == null ? "—" : money ? fmtSar(Number(v), lang) : fmtNum(Number(v), lang)}</strong>
        {d != null && <span className={`${styles.delta} ${d === 0 ? styles.deltaFlat : (d > 0) !== (key === "cancelled" || key === "no_show") ? styles.deltaGood : styles.deltaBad}`}>{d > 0 ? "▲" : d < 0 ? "▼" : "•"} {fmtPct(Math.abs(d), lang)} {ar ? "عن الفترة السابقة" : "vs previous"}</span>}
      </div>
    );
  };
  return (
    <div>
      <SectionHead eyebrow={ar ? "التقارير" : "REPORTS"}
        title={ar ? "أرقام صالونك بفترة ومقارنة" : "Your salon numbers, with comparison"}
        lead={ar
          ? "العدّ بتاريخ الموعد في منطقة صالونك الزمنية، والإيراد بتاريخ التحصيل الفعلي. الإيراد للمالك والمدير فقط، والمختص يرى مواعيده فقط."
          : "Counts use the appointment date in your salon timezone; revenue uses the actual collection date. Revenue is owner/manager only; specialists see only their appointments."} />
      <Notice text={notice} />
      <div className={styles.row}>
        {[7, 30, 90].map((d) => (
          <button key={d} type="button" className={styles.chip}
            onClick={() => { setFrom(isoDaysAgo(d - 1)); setTo(todayIso()); }}>
            {ar ? `آخر ${fmtNum(d, lang)} يوماً` : `Last ${d} days`}</button>
        ))}
        <span className={styles.dateField}><label htmlFor="b8-from">{ar ? "من تاريخ" : "From"}</label>
          <input id="b8-from" className={styles.input} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></span>
        <span className={styles.dateField}><label htmlFor="b8-to">{ar ? "إلى تاريخ" : "To"}</label>
          <input id="b8-to" className={styles.input} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></span>
        <button type="button" className={styles.btn} disabled={busy}
          onClick={() => act(async () => { await load(); return ""; })}>{ar ? "تحديث" : "Refresh"}</button>
      </div>
      {report && (
        <>
          <div className={styles.kpis}>
            {kpi("appointments_total", ar ? "إجمالي المواعيد" : "Total appointments")}
            {kpi("completed", ar ? "مكتمل" : "Completed")}
            {kpi("cancelled", ar ? "ملغي" : "Cancelled")}
            {kpi("no_show", ar ? "عدم حضور" : "No-show")}
            {report.revenue_visible && kpi("revenue_collected_sar", ar ? "إيراد محصّل" : "Collected revenue", true)}
            {kpi("new_clients", ar ? "عملاء جدد" : "New clients")}
            {kpi("returning_clients", ar ? "عملاء عائدون" : "Returning clients")}
          </div>
          <div className={styles.gridWide}>
            <section className={styles.card}><h3>{ar ? "حسب المختص" : "By specialist"}</h3>
              <div className={styles.tableWrap}><table className={styles.table}>
                <thead><tr><th>{ar ? "المختص" : "Specialist"}</th><th>{ar ? "مكتمل" : "Completed"}</th>
                  {report.revenue_visible && <th>{ar ? "محصّل" : "Collected"}</th>}</tr></thead>
                <tbody>{(report.by_barber || []).map((b: AnyRow) => (
                  <tr key={b.barber_id}><td data-label={ar ? "المختص" : "Specialist"}>{b.barber_name}</td>
                    <td data-label={ar ? "مكتمل" : "Completed"} className={styles.num}>{fmtNum(Number(b.completed || 0), lang)}</td>
                    {report.revenue_visible && <td data-label={ar ? "محصّل" : "Collected"} className={styles.num}>{fmtSar(Number(b.revenue_collected_sar || 0), lang)}</td>}</tr>))}
                </tbody></table></div></section>
            <section className={styles.card}><h3>{ar ? "حسب الخدمة" : "By service"}</h3>
              <div className={styles.tableWrap}><table className={styles.table}>
                <thead><tr><th>{ar ? "الخدمة" : "Service"}</th><th>{ar ? "محجوز" : "Booked"}</th><th>{ar ? "مكتمل" : "Completed"}</th></tr></thead>
                <tbody>{(report.by_service || []).map((v: AnyRow, i: number) => (
                  <tr key={v.service_id || i}><td data-label={ar ? "الخدمة" : "Service"}>{ar ? v.service_name_ar : v.service_name_en || v.service_name_ar}</td>
                    <td data-label={ar ? "محجوز" : "Booked"} className={styles.num}>{fmtNum(Number(v.booked || 0), lang)}</td>
                    <td data-label={ar ? "مكتمل" : "Completed"} className={styles.num}>{fmtNum(Number(v.completed || 0), lang)}</td></tr>))}
                </tbody></table></div></section>
          </div>
          <div className={styles.row}>
            <button type="button" className={styles.btn} disabled={busy} onClick={() => act(async () => {
              const result = await rpc("export_appointments_rows", { p_salon_id: salonId, p_from: from, p_to: to });
              downloadCsv(`appointments-${from}-${to}.csv`, appointmentsToCsv(result));
              return result.truncated
                ? (ar ? `نُزّل CSV — تنبيه: تجاوزت الصفوف ${fmtNum(5000, lang)} فاقتُطع الملف؛ ضيّق الفترة.` : "CSV downloaded — warning: over 5000 rows, file truncated; narrow the period.")
                : (ar ? "نُزّل ملف المواعيد CSV." : "Appointments CSV downloaded.");
            })}>{ar ? "تصدير المواعيد CSV" : "Export appointments CSV"}</button>
            <button type="button" className={styles.btnGhost}
              onClick={() => downloadCsv(`report-${from}-${to}.csv`, reportSummaryToCsv(report))}>
              {ar ? "تصدير ملخص التقرير CSV" : "Export report summary CSV"}</button>
            {role === "owner" && (
              <button type="button" className={styles.btnGhost} disabled={busy} onClick={() => act(async () => {
                const backup = await rpc("export_salon_data", { p_salon_id: salonId });
                const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url; a.download = `menuun-salon-backup-${todayIso()}.json`; a.click();
                URL.revokeObjectURL(url);
                const wasTruncated = backup?.truncated
                  && Object.values(backup.truncated).some(Boolean);
                return wasTruncated
                  ? (ar ? "نُزّلت النسخة الاحتياطية لكنها مقتطعة عند حد الصفوف — تواصل مع الدعم لتصدير أكبر. احفظها في مكان آمن."
                        : "Backup downloaded but truncated at the row limit — contact support for a larger export. Keep it somewhere safe.")
                  : ar ? "نُزّلت نسختك الاحتياطية الكاملة (JSON بلا أسرار أو توكنات). احفظها في مكان آمن — فيها بيانات عملائك."
                  : "Your full backup downloaded (JSON, no secrets or tokens). Keep it somewhere safe — it contains client data.";
              })}>{ar ? "تنزيل نسخة احتياطية كاملة" : "Download full backup"}</button>
            )}
          </div>
        </>
      )}
      {(role === "owner" || role === "manager") && (
        <section className={styles.card}>
          <div className={styles.spread}><h3>{ar ? "سجل أخطاء داخلي" : "Internal error log"}</h3>
            <button type="button" className={styles.btnGhost} disabled={busy} onClick={() => act(async () => {
              const r = await rpc("list_app_errors", { p_salon_id: salonId, p_limit: 50 });
              setErrors(r.errors || []);
              return "";
            })}>{ar ? "عرض آخر الأخطاء" : "Show recent errors"}</button></div>
          <p className={styles.muted}>{ar
            ? `أخطاء تقنية مسجلة بلا أسرار أو أرقام جوال، تُحفظ ${fmtNum(90, lang)} يوماً. إن تكرر خطأ أرسل رمزه للدعم.`
            : "Technical errors logged without secrets or phone numbers, kept 90 days. If one repeats, send its code to support."}</p>
          {errors && (errors.length === 0
            ? <p>{ar ? "لا أخطاء مسجلة — جيد." : "No logged errors — good."}</p>
            : <div className={styles.tableWrap}><table className={styles.table}>
                <thead><tr><th>{ar ? "الوقت" : "Time"}</th><th>{ar ? "المصدر" : "Source"}</th><th>{ar ? "الرمز" : "Code"}</th><th>{ar ? "الرسالة" : "Message"}</th></tr></thead>
                <tbody>{errors.map((e) => (
                  <tr key={e.id}><td data-label={ar ? "الوقت" : "Time"}>{fmtDate(e.created_at, lang)}</td>
                    <td data-label={ar ? "المصدر" : "Source"}>{e.source}</td>
                    <td data-label={ar ? "الرمز" : "Code"}>{e.code || "—"}</td>
                    <td data-label={ar ? "الرسالة" : "Message"}>{e.message}</td></tr>))}
                </tbody></table></div>)}
        </section>
      )}
    </div>
  );
}

/* ---------------- Commissions ---------------- */
function Commissions(props: Props) {
  const { lang, role, salonId, barbers, services } = props;
  const ar = lang === "ar";
  const rpc = useRpc(props);
  const { notice, setNotice, busy, act } = useAct();
  const canEdit = role === "owner" || role === "manager";
  const [from, setFrom] = useState(isoDaysAgo(29));
  const [to, setTo] = useState(todayIso());
  const [rules, setRules] = useState<AnyRow[]>([]);
  const [report, setReport] = useState<AnyRow | null>(null);
  const [ruleForm, setRuleForm] = useState({ barber_id: "", service_id: "", kind: "percent", value: "" });
  const [voidReasons, setVoidReasons] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const [r, rep] = await Promise.all([
      rpc("list_commission_rules", { p_salon_id: salonId }),
      rpc("get_commission_report", { p_salon_id: salonId, p_from: from, p_to: to, p_barber_id: null }),
    ]);
    setRules(r.rules || []); setReport(rep);
  }, [rpc, salonId, from, to]);
  useEffect(() => { load().catch((e) => setNotice(e.message)); }, [load, setNotice]);

  const entries: AnyRow[] = report?.entries || [];
  const accrued = entries.filter((e) => e.status === "accrued");
  return (
    <div>
      <SectionHead eyebrow={ar ? "العمولات" : "COMMISSIONS"}
        title={ar ? "عمولة على المحصّل فعلياً فقط" : "Commission on collected money only"}
        lead={ar
          ? "تُستحق العمولة على موعد مكتمل ومحصّل، موزعة على بنوده بنسبة السعر. تصحيح الدفع يعيد الاحتساب، والمدفوع لا يُمس. المختص يرى كشفه وحده."
          : "Commission accrues only on completed and collected appointments, split across items by price. Payment corrections recalculate; paid entries are never touched. Specialists see only their own statement."} />
      <Notice text={notice} />
      <div className={styles.row}>
        <span className={styles.dateField}><label htmlFor="b8-from">{ar ? "من تاريخ" : "From"}</label>
          <input id="b8-from" className={styles.input} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></span>
        <span className={styles.dateField}><label htmlFor="b8-to">{ar ? "إلى تاريخ" : "To"}</label>
          <input id="b8-to" className={styles.input} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></span>
        <button type="button" className={styles.btn} disabled={busy}
          onClick={() => act(async () => { await load(); return ""; })}>{ar ? "تحديث" : "Refresh"}</button>
      </div>
      <div className={styles.kpis}>
        {(report?.by_barber || []).map((b: AnyRow) => (
          <div className={styles.kpi} key={b.barber_id}>
            <span className={styles.kpiLabel}>{b.barber_name}</span>
            <strong className={styles.kpiValue}>{fmtSar(Number(b.outstanding_sar || 0), lang)}</strong>
            <span className={styles.muted}>{ar ? `مستحق · مدفوع ${fmtSar(Number(b.paid_sar || 0), lang)}`
              : `outstanding · paid ${fmtSar(Number(b.paid_sar || 0), lang)}`}</span>
          </div>
        ))}
      </div>

      <section className={styles.card}>
        <h3>{ar ? "قواعد العمولة" : "Commission rules"}</h3>
        <p className={styles.muted}>{ar
          ? "الأولوية: مختص+خدمة، ثم مختص، ثم خدمة، ثم افتراضي الصالون."
          : "Priority: specialist+service, then specialist, then service, then salon default."}</p>
        {rules.length === 0 && <p>{ar ? "لا قواعد بعد — لا عمولات تُحتسب حتى تضيف قاعدة." : "No rules yet — no commission accrues until you add one."}</p>}
        {rules.map((r) => (
          <div key={r.id} className={styles.spread}>
            <span>{r.barber_name || (ar ? "كل المختصين" : "All specialists")}
              {r.service_name_ar ? ` · ${ar ? r.service_name_ar : r.service_name_en || r.service_name_ar}` : ` · ${ar ? "كل الخدمات" : "All services"}`}
              {` · ${r.kind === "percent" ? fmtPct(Number(r.value), lang) : fmtSar(Number(r.value), lang)}`}</span>
            {canEdit && <button type="button" className={styles.btnGhost} disabled={busy} onClick={() => act(async () => {
              await rpc("deactivate_commission_rule", { p_salon_id: salonId, p_rule_id: r.id });
              await load(); return ar ? "عُطّلت القاعدة؛ المستحق السابق كما هو." : "Rule deactivated; past accruals are unchanged.";
            })}>{ar ? "تعطيل" : "Deactivate"}</button>}
          </div>
        ))}
        {canEdit && (
          <div className={styles.formGrid}>
            <div className={styles.field}><label>{ar ? "المختص" : "Specialist"}</label>
              <select className={styles.input} value={ruleForm.barber_id}
                onChange={(e) => setRuleForm({ ...ruleForm, barber_id: e.target.value })}>
                <option value="">{ar ? "الكل (افتراضي)" : "All (default)"}</option>
                {barbers.map((b) => <option key={b.id} value={b.id}>{ar ? b.display_name : b.display_name_en || b.display_name}</option>)}
              </select></div>
            <div className={styles.field}><label>{ar ? "الخدمة" : "Service"}</label>
              <select className={styles.input} value={ruleForm.service_id}
                onChange={(e) => setRuleForm({ ...ruleForm, service_id: e.target.value })}>
                <option value="">{ar ? "كل الخدمات" : "All services"}</option>
                {services.map((s) => <option key={s.id} value={s.id}>{ar ? s.name_ar : s.name_en || s.name_ar}</option>)}
              </select></div>
            <div className={styles.field}><label>{ar ? "النوع" : "Kind"}</label>
              <select className={styles.input} value={ruleForm.kind}
                onChange={(e) => setRuleForm({ ...ruleForm, kind: e.target.value })}>
                <option value="percent">{ar ? "نسبة %" : "Percent %"}</option>
                <option value="fixed">{ar ? "مبلغ ثابت ر.س" : "Fixed SAR"}</option>
              </select></div>
            <div className={styles.field}><label>{ar ? "القيمة" : "Value"}</label>
              <input className={styles.input} type="number" min="0" step="0.5" value={ruleForm.value}
                onChange={(e) => setRuleForm({ ...ruleForm, value: e.target.value })} /></div>
            <button type="button" className={styles.btn} disabled={busy} onClick={() => act(async () => {
              await rpc("upsert_commission_rule", {
                p_salon_id: salonId,
                p_barber_id: ruleForm.barber_id || null,
                p_service_id: ruleForm.service_id || null,
                p_kind: ruleForm.kind, p_value: Number(ruleForm.value) });
              await load();
              return ar ? "حُفظت القاعدة (تستبدل قاعدة النطاق نفسه)." : "Rule saved (replaces the same-scope rule).";
            })}>{ar ? "حفظ القاعدة" : "Save rule"}</button>
          </div>
        )}
      </section>

      <section className={styles.card}>
        <div className={styles.spread}><h3>{ar ? "بنود العمولة" : "Commission entries"}</h3>
          {canEdit && accrued.length > 0 && (
            <button type="button" className={styles.btn} disabled={busy} onClick={() => act(async () => {
              // Irreversible (paid entries cannot be voided): confirm
              // with the exact count/total being marked.
              const total = accrued.reduce((sum, e) => sum + Number(e.amount_sar || 0), 0);
              const question = ar
                ? `تعليم ${fmtNum(accrued.length, lang)} بنداً مدفوعاً بإجمالي ${fmtSar(total, lang)}؟ لا يمكن التراجع عن التعليم كمدفوع.`
                : `Mark ${accrued.length} entries paid, total ${fmtSar(total, lang)}? This cannot be undone.`;
              if (!window.confirm(question)) return "";
              const r = await rpc("mark_commissions_paid", {
                p_salon_id: salonId, p_entry_ids: accrued.map((e) => e.id) });
              await load();
              return ar ? `عُلّم ${fmtNum(Number(r.paid_entries || 0), lang)} بنداً مدفوعاً بإجمالي ${fmtSar(Number(r.paid_total_sar || 0), lang)}.`
                : `${r.paid_entries} entries marked paid, total ${fmtSar(Number(r.paid_total_sar || 0), lang)}.`;
            })}>{ar ? "تعليم كل المستحق مدفوعاً" : "Mark all outstanding paid"}</button>)}
        </div>
        {entries.length === 0 && <p className={styles.muted}>
          {ar ? "لا بنود في هذه الفترة." : "No entries in this period."}</p>}
        <div className={styles.tableWrap}><table className={styles.table}>
          <thead><tr><th>{ar ? "المختص" : "Specialist"}</th><th>{ar ? "الخدمة" : "Service"}</th>
            <th>{ar ? "المبلغ" : "Amount"}</th><th>{ar ? "الحالة" : "Status"}</th><th /></tr></thead>
          <tbody>{entries.map((e) => (
            <tr key={e.id}><td data-label={ar ? "المختص" : "Specialist"}>{e.barber_name || "—"}</td>
              <td data-label={ar ? "الخدمة" : "Service"}>{(ar ? e.service_name_ar : e.service_name_en || e.service_name_ar) || "—"}</td>
              <td data-label={ar ? "المبلغ" : "Amount"} className={styles.num}>{fmtSar(Number(e.amount_sar || 0), lang)}</td>
              <td data-label={ar ? "الحالة" : "Status"}>{e.status === "accrued" ? (ar ? "مستحق" : "Accrued") : e.status === "paid" ? (ar ? "مدفوع" : "Paid") : e.status}</td>
              <td>{canEdit && e.status === "accrued" && (
                <span className={styles.row}>
                  <input className={styles.input} value={voidReasons[e.id] ?? ""}
                    placeholder={ar ? "سبب الإلغاء" : "Void reason"} aria-label={ar ? "سبب إلغاء البند" : "Void reason"}
                    onChange={(ev) => setVoidReasons({ ...voidReasons, [e.id]: ev.target.value })} />
                  <button type="button" className={styles.btnGhost} disabled={busy} onClick={() => act(async () => {
                    await rpc("void_commission_entry", { p_salon_id: salonId, p_entry_id: e.id, p_reason: voidReasons[e.id] || "" });
                    await load(); return ar ? "أُلغي البند بسبب موثق." : "Entry voided with a documented reason.";
                  })}>{ar ? "إلغاء" : "Void"}</button>
                </span>)}</td></tr>))}
          </tbody></table></div>
      </section>
    </div>
  );
}
