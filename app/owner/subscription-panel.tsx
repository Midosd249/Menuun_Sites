"use client";

// Batch 5 subscription section (studio settings) + compact overview banner.
// Reads get_salon_subscription; if that RPC is not live yet the panel says
// so honestly and still shows the plan comparison, but never invents a
// current plan/status. Ordering is a WhatsApp handoff to the platform
// number (RPC platform_whatsapp first, then NEXT_PUBLIC_PLATFORM_WHATSAPP);
// with no number the button is replaced by an honest note. No electronic
// payment anywhere in this flow.

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CalendarClock, MessageCircle } from "lucide-react";
import {
  PLANS, RPC, TRIAL_DAYS, isMissingRpc, planByKey, subscriptionState, whatsappOrderUrl,
  type SubscriptionRow,
} from "./batch5-contract.mjs";
import styles from "./batch5.module.css";

type Lang = "ar" | "en";
type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; sub: SubscriptionRow }
  | { kind: "unavailable" }
  | { kind: "error" };

function useSubscription(db: SupabaseClient, salonId: string, initial?: SubscriptionRow | null) {
  const [state, setState] = useState<LoadState>(initial !== undefined
    ? (initial ? { kind: "ready", sub: initial } : { kind: "unavailable" })
    : { kind: "loading" });
  useEffect(() => {
    if (initial !== undefined) return;
    let live = true;
    void (async () => {
      const { data, error } = await db.rpc(RPC.getSubscription, { p_salon_id: salonId });
      if (!live) return;
      if (error) { setState(isMissingRpc(error) ? { kind: "unavailable" } : { kind: "error" }); return; }
      const row = Array.isArray(data) ? data[0] : data;
      setState(row ? { kind: "ready", sub: row as SubscriptionRow } : { kind: "unavailable" });
    })();
    return () => { live = false; };
  }, [db, salonId, initial]);
  return state;
}

const STATUS_LABEL: Record<string, { ar: string; en: string }> = {
  trial: { ar: "تجربة مجانية", en: "Free trial" },
  active: { ar: "اشتراك فعّال", en: "Active subscription" },
  expired: { ar: "منتهٍ", en: "Expired" },
  suspended: { ar: "موقوف", en: "Suspended" },
  unknown: { ar: "غير معروف", en: "Unknown" },
};

export function alertCopy(alert: string | null, daysLeft: number | null, status: string, lang: Lang): string | null {
  const ar = lang === "ar";
  if (status === "suspended") return ar
    ? "اشتراكك موقوف حالياً. صفحتك تبقى ظاهرة للزوار، لكن الحجز متوقف حتى إعادة التفعيل — تواصل معنا من زر واتساب أدناه."
    : "Your subscription is suspended. Your page stays visible, but booking is paused until reactivation — reach us via the WhatsApp button below.";
  if (status === "expired") return ar
    ? "انتهى اشتراكك أو تجربتك. صفحتك تبقى ظاهرة للزوار، لكن الحجز متوقف حتى التجديد — جدّد من زر واتساب أدناه وسيعود الحجز فور التفعيل."
    : "Your subscription or trial has ended. Your page stays visible, but booking is paused until you renew — renew via the WhatsApp button below and booking returns on activation.";
  if (alert === "day1") return ar ? "ينتهي اشتراكك غداً — جدّد اليوم حتى لا يتوقف الحجز." : "Your subscription ends tomorrow — renew today so booking doesn't pause.";
  if (alert === "day3") return ar ? `ينتهي اشتراكك خلال ${daysLeft} أيام — جدّد قريباً حتى لا يتوقف الحجز.` : `Your subscription ends in ${daysLeft} days — renew soon so booking doesn't pause.`;
  if (alert === "day7") return ar ? `ينتهي اشتراكك خلال ${daysLeft} أيام. يمكنك التجديد مبكراً من زر واتساب أدناه.` : `Your subscription ends in ${daysLeft} days. You can renew early via the WhatsApp button below.`;
  return null;
}

export default function SubscriptionPanel({ db, salonId, salonName, lang, initialSub }: {
  db: SupabaseClient; salonId: string; salonName: string; lang: Lang;
  initialSub?: SubscriptionRow | null;
}) {
  const ar = lang === "ar";
  const state = useSubscription(db, salonId, initialSub);
  const [wantedPlan, setWantedPlan] = useState<string>("small");
  const sub = state.kind === "ready" ? state.sub : null;
  const view = subscriptionState(sub);
  const currentPlan = planByKey(sub?.plan_key);
  const alert = sub ? alertCopy(view.alert, view.daysLeft, view.status, lang) : null;
  const whatsappNumber = sub?.platform_whatsapp || process.env.NEXT_PUBLIC_PLATFORM_WHATSAPP || "";
  const orderUrl = whatsappOrderUrl(whatsappNumber, { salonName, planKey: wantedPlan, lang });
  const wanted = planByKey(wantedPlan);
  const fmtDate = (iso: string) =>
    new Intl.DateTimeFormat(ar ? "ar-SA" : "en-GB", { dateStyle: "long" }).format(new Date(iso));

  useEffect(() => {
    if (sub?.plan_key) setWantedPlan(sub.plan_key);
  }, [sub?.plan_key]);

  return (
    <section className="owner-panel" aria-label={ar ? "الاشتراك" : "Subscription"}>
      <div className={styles.wrap}>
        <h2 style={{ margin: 0 }}>{ar ? "اشتراكك" : "Your subscription"}</h2>

        {state.kind === "loading" && <p className={styles.muted} role="status">{ar ? "جارٍ تحميل حالة الاشتراك…" : "Loading subscription status…"}</p>}
        {state.kind === "unavailable" && (
          <p className={styles.warn} role="status">
            {ar ? `حالة الاشتراك غير مفعّلة بعد في النظام، فلا نعرض خطة أو تاريخ انتهاء غير مؤكد. تجربتك المجانية ${TRIAL_DAYS} يوماً من إنشاء الصالون، والخطط أدناه هي الأسعار المعتمدة عند التفعيل.`
              : `Subscription status is not enabled in the system yet, so we won't show an unconfirmed plan or end date. Your free trial runs ${TRIAL_DAYS} days from salon creation, and the plans below are the approved prices on activation.`}
          </p>
        )}
        {state.kind === "error" && (
          <p className={styles.error} role="alert">{ar ? "تعذر تحميل حالة الاشتراك الآن. حدّث الصفحة وأعد المحاولة." : "Could not load your subscription status. Refresh and try again."}</p>
        )}

        {sub && (
          <>
            <div className={styles.statusHead}>
              <div style={{ display: "grid", gap: 6 }}>
                <span className={`${styles.badge} ${styles[view.status] || ""}`}>
                  {STATUS_LABEL[view.status]?.[lang] || view.status}
                  {currentPlan ? ` · ${ar ? currentPlan.nameAr : currentPlan.nameEn}` : ""}
                </span>
                {view.endsAt && (
                  <span className={styles.muted}>
                    <CalendarClock size={14} aria-hidden="true" />{" "}
                    {view.status === "trial" ? (ar ? "تنتهي التجربة في" : "Trial ends") : (ar ? "ينتهي الاشتراك في" : "Subscription ends")}{" "}
                    {fmtDate(view.endsAt)}
                  </span>
                )}
              </div>
              {view.daysLeft != null && view.daysLeft > 0 && (
                <div style={{ textAlign: "center" }}>
                  <div className={styles.countdown}>{view.daysLeft}</div>
                  <div className={styles.muted}>{ar ? (view.daysLeft === 1 ? "يوم متبقٍ" : "يوماً متبقياً") : (view.daysLeft === 1 ? "day left" : "days left")}</div>
                </div>
              )}
            </div>
            {alert && <p className={view.status === "expired" || view.status === "suspended" ? styles.error : styles.warn} role="alert">{alert}</p>}
            {view.status === "suspended" && sub.suspension_reason && (
              <p className={styles.muted}>{ar ? "سبب الإيقاف: " : "Suspension reason: "}{sub.suspension_reason}</p>
            )}
            {sub.pending_plan_key && sub.pending_from && (
              <p className={styles.muted} role="status">
                {ar
                  ? `خطتك القادمة «${planByKey(sub.pending_plan_key)?.nameAr || sub.pending_plan_key}» تبدأ في ${fmtDate(sub.pending_from)} — حتى ذلك التاريخ تبقى حدود خطتك الحالية كما هي.`
                  : `Your next plan (${planByKey(sub.pending_plan_key)?.nameEn || sub.pending_plan_key}) starts on ${fmtDate(sub.pending_from)} — your current plan's limits apply until then.`}
              </p>
            )}
          </>
        )}

        <div className={styles.plans} role="group" aria-label={ar ? "مقارنة الخطط" : "Plan comparison"}>
          {PLANS.map((plan) => (
            <article key={plan.key} className={`${styles.plan} ${sub?.plan_key === plan.key ? styles.current : wantedPlan === plan.key ? styles.selected : ""}`}>
              <h3>{ar ? plan.nameAr : plan.nameEn}</h3>
              <div className={styles.price}>{plan.priceSar}{" "}<small>{ar ? "ر.س / شهر، السعر النهائي" : "SAR / month, final price"}</small></div>
              <ul>
                <li>{ar ? <>حتى{" "}{plan.maxSpecialists}{" "}{plan.maxSpecialists === 1 ? "مختص" : "مختصين"}</> : <>Up to{" "}{plan.maxSpecialists}{" "}specialist{plan.maxSpecialists === 1 ? "" : "s"}</>}</li>
                <li>{plan.servicesUnlimited ? (ar ? "خدمات نشطة غير محدودة" : "Unlimited active services") : (ar ? <>حتى{" "}{plan.maxServices}{" "}خدمة نشطة</> : <>Up to{" "}{plan.maxServices}{" "}active services</>)}</li>
                <li>{ar ? "صفحة صالون وحجز إلكتروني" : "Salon page & online booking"}</li>
                <li>{ar ? "استوديو إدارة المواعيد والعملاء" : "Appointments & client studio"}</li>
              </ul>
              {sub?.plan_key === plan.key
                ? <span className={styles.badge}>{ar ? "خطتك الحالية" : "Your current plan"}</span>
                : (
                  <button type="button" className={styles.ghost} aria-pressed={wantedPlan === plan.key} onClick={() => setWantedPlan(plan.key)}>
                    {wantedPlan === plan.key ? (ar ? "✓ مختارة للطلب" : "✓ Selected to order") : (ar ? "اختيار هذه الخطة" : "Choose this plan")}
                  </button>
                )}
            </article>
          ))}
        </div>

        <div className={styles.actions}>
          {orderUrl ? (
            <a className={styles.btn} href={orderUrl} target="_blank" rel="noreferrer">
              <MessageCircle size={16} aria-hidden="true" />
              {wanted
                ? (view.status === "expired" || view.status === "suspended"
                  ? (ar ? <>تجديد خطة{" "}{wanted.nameAr}{" "}—{" "}{wanted.priceSar}{" "}ر.س/شهر عبر واتساب</> : <>Renew{" "}{wanted.nameEn}{" "}—{" "}{wanted.priceSar}{" "}SAR/month via WhatsApp</>)
                  : (ar ? <>طلب خطة{" "}{wanted.nameAr}{" "}—{" "}{wanted.priceSar}{" "}ر.س/شهر عبر واتساب</> : <>Order{" "}{wanted.nameEn}{" "}—{" "}{wanted.priceSar}{" "}SAR/month via WhatsApp</>))
                : (ar ? "طلب الاشتراك عبر واتساب" : "Order via WhatsApp")}
            </a>
          ) : (
            <p className={styles.warn} role="status" style={{ margin: 0 }}>
              {ar ? "رقم واتساب المنصة غير مضبوط بعد، فلا يمكن إرسال طلب الاشتراك من هنا حالياً. تواصل مع إدارة Menuun بالطريقة المعتادة وسنفعّل اشتراكك يدوياً."
                : "The platform WhatsApp number is not configured yet, so subscription orders can't be sent from here right now. Contact Menuun the usual way and we'll activate you manually."}
            </p>
          )}
          <span className={styles.hint}>{ar ? "الدفع بتحويل بنكي بعد التواصل، والتفعيل يدوي من إدارة المنصة — لا دفع إلكتروني داخل الموقع." : "Payment is by bank transfer after contacting us; activation is manual — no in-site electronic payment."}</span>
        </div>
      </div>
    </section>
  );
}

// Compact overview banner: only renders when something needs attention
// (expiring within 7 days, expired, or suspended). Silent otherwise,
// including when the backend RPC is not live yet.
export function SubscriptionBanner({ db, salonId, lang, onOpen }: {
  db: SupabaseClient; salonId: string; lang: Lang; onOpen: () => void;
}) {
  const state = useSubscription(db, salonId);
  if (state.kind !== "ready") return null;
  const view = subscriptionState(state.sub);
  const alert = alertCopy(view.alert, view.daysLeft, view.status, lang);
  if (!alert) return null;
  return (
    <div className={view.status === "expired" || view.status === "suspended" ? styles.error : styles.warn}
      role="alert" style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
      <span>{alert}</span>
      <button type="button" className={styles.ghost} onClick={onOpen}>{lang === "ar" ? "فتح قسم الاشتراك" : "Open subscription"}</button>
    </div>
  );
}
