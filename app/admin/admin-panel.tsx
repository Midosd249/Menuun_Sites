"use client";

// Batch 5 platform-admin panel (/admin), for Ahmed only.
//
// Access is strict and fail-closed: the panel first calls
// is_platform_admin(); only an explicit `true` unlocks any data fetch.
// A signed-in non-admin sees a clear refusal and no salon data is ever
// requested. If the RPC does not exist yet the panel says the admin
// backend is not activated — still without fetching anything. The real
// boundary is the backend: every admin_* RPC must re-check
// is_platform_admin server-side (assumed contract, see batch5-contract).
//
// Activation/renewal is manual after a bank transfer: plan + months +
// amount + transfer reference -> admin_activate_subscription -> a simple
// printable invoice (explicitly NOT a ZATCA e-invoice), built ONLY from
// the server response. Each activation intent carries a fresh
// idempotency uuid: retrying the same intent (double click, timeout)
// returns the original invoice instead of extending twice, while any
// edit to the payment fields starts a new intent. Transfer reference /
// amount / suspension reason are cleared when switching salons and
// after success so one salon's payment can never leak into another's.
// A correction section can shorten the period / void a payment with a
// mandatory audited reason (admin_correct_subscription).

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Ban, CheckCircle2, Languages, Printer, RefreshCw, Search, ShieldAlert } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  PLANS, RPC, isMissingRpc, planByKey, subscriptionState,
} from "../owner/batch5-contract.mjs";
import { subscriptionErrorMessage } from "@/lib/plans.mjs";
import styles from "./admin.module.css";

type Lang = "ar" | "en";
export type AdminSalonRow = {
  salon_id?: string; id?: string; slug: string;
  name_ar: string | null; name_en: string | null; owner_email?: string | null;
  is_published: boolean; created_at?: string | null;
  plan_key: string | null; status: string | null;
  trial_ends_at: string | null; current_period_end: string | null;
  services_count?: number | null; specialists_count?: number | null;
  active_services?: number | null; active_specialists?: number | null;
  effective_status?: string | null; ends_at?: string | null;
  pending_plan_key?: string | null; pending_from?: string | null;
};
type AdminPayment = {
  id: string; invoice_number: string; plan_key: string; months?: number | null;
  amount_sar: number; reference?: string | null; period_start?: string | null;
  period_end?: string | null; voided_at?: string | null; created_at?: string | null;
};
type AdminEvent = {
  id?: string; event_kind?: string; event_type?: string; kind?: string;
  created_at?: string | null;
  metadata?: { plan_key?: string; amount_sar?: number; reference?: string; reason?: string; invoice_number?: string } | null;
  plan_key?: string | null; amount_sar?: number | null;
  transfer_ref?: string | null; note?: string | null; reason?: string | null;
};
type Invoice = {
  salonName: string; slug: string; planKey: string; months: number;
  amountSar: number; transferRef: string | null; periodStart: string | null;
  periodEnd: string | null; invoiceNo: string; issuedAt: string;
};
type Gate = "checking" | "admin" | "denied" | "unavailable" | "signed-out";

const STATUS_LABEL: Record<string, { ar: string; en: string }> = {
  trial: { ar: "تجربة", en: "Trial" },
  active: { ar: "فعّال", en: "Active" },
  expired: { ar: "منتهٍ", en: "Expired" },
  suspended: { ar: "موقوف", en: "Suspended" },
  unknown: { ar: "بلا اشتراك", en: "No subscription" },
};

export default function AdminPanel() {
  const [lang, setLang] = useState<Lang>("ar");
  const ar = lang === "ar";
  const [gate, setGate] = useState<Gate>("checking");
  const [rows, setRows] = useState<AdminSalonRow[]>([]);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [events, setEvents] = useState<AdminEvent[] | null>(null);
  const [payments, setPayments] = useState<AdminPayment[] | null>(null);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [form, setForm] = useState({ planKey: "small", months: 1, amountSar: 119, transferRef: "", suspendReason: "", method: "bank_transfer", compReason: "", correctionReason: "", correctionEnd: "" });
  // One uuid per activation intent (see header). Regenerated on salon
  // switch, on any payment-field edit, and after success.
  const [activationKey, setActivationKey] = useState(() => crypto.randomUUID());
  const newIntent = () => setActivationKey(crypto.randomUUID());
  const expectedSar = (planByKey(form.planKey)?.priceSar || 0) * form.months;

  const db = useCallback((): SupabaseClient => createSupabaseBrowserClient(), []);
  const rowId = (r: AdminSalonRow) => String(r.salon_id || r.id || "");
  const selected = rows.find((r) => rowId(r) === selectedId) || null;
  const fmtDate = (iso?: string | null) => iso
    ? new Intl.DateTimeFormat(ar ? "ar-SA" : "en-GB", { dateStyle: "medium" }).format(new Date(iso)) : "—";

  const loadRows = useCallback(async (query: string) => {
    const { data, error: listError } = await db().rpc(RPC.adminListSalons, { p_search: query.trim() || null });
    if (listError) throw listError;
    const items = Array.isArray(data) ? data : (data as { items?: AdminSalonRow[] })?.items;
    setRows((items || []) as AdminSalonRow[]);
  }, [db]);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const client = db();
        const { data: { user } } = await client.auth.getUser();
        if (!live) return;
        if (!user) { setGate("signed-out"); return; }
        const { data, error: gateError } = await client.rpc(RPC.isPlatformAdmin);
        if (!live) return;
        if (gateError) { setGate(isMissingRpc(gateError) ? "unavailable" : "denied"); return; }
        if (data !== true) { setGate("denied"); return; }
        setGate("admin");
        await loadRows("");
      } catch {
        if (live) setError(ar ? "تعذر تحميل قائمة الصالونات." : "Could not load the salon list.");
      }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const funnel = useMemo(() => {
    const states = rows.map((r) => subscriptionState(r).status);
    return {
      total: rows.length,
      unpublished: rows.filter((r) => !r.is_published).length,
      incomplete: rows.filter((r) =>
        ((r.active_services ?? r.services_count) === 0) ||
        ((r.active_specialists ?? r.specialists_count) === 0)).length,
      incompleteKnown: rows.some((r) => r.active_services != null || r.services_count != null),
      trialExpired: rows.filter((r, i) => states[i] === "expired").length,
      active: states.filter((s) => s === "active").length,
    };
  }, [rows]);

  async function runAction(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try { await fn(); }
    catch (e) {
      const m = e instanceof Error ? e.message : "";
      const coded = subscriptionErrorMessage(m, ar ? "ar" : "en");
      setError(coded ? coded
        : /NOT_PLATFORM_ADMIN|42501|permission denied/i.test(m)
        ? (ar ? "رفض الخادم الإجراء: هذا الحساب ليس مشرف منصة." : "The server refused: this account is not a platform admin.")
        : isMissingRpc(e as { code?: string; message?: string })
          ? (ar ? "دالة المشرف هذه غير مفعّلة بعد في قاعدة البيانات." : "This admin function is not activated in the database yet.")
          : (ar ? "تعذر إتمام الإجراء. أعد المحاولة." : "Could not complete the action. Please retry."));
    } finally { setBusy(false); }
  }

  async function activate() {
    if (!selected) return;
    const free = form.amountSar === 0;
    if (!(form.months >= 1 && form.months <= 24) || !(form.amountSar >= 0)
        || Math.abs(form.amountSar * 100 - Math.round(form.amountSar * 100)) > 1e-9
        || (!free && !form.transferRef.trim())
        || (form.amountSar < expectedSar && !form.compReason.trim())) {
      setError(ar
        ? `تحقق: أشهر 1–24، مبلغ بلا كسور هللة زائدة، مرجع تحويل عند الدفع (اختياري عند التفعيل المجاني)، وسبب إعفاء/خصم صريح إن كان المبلغ أقل من المتوقع (${expectedSar} ر.س).`
        : `Check: months 1–24, an amount with at most 2 decimals, a transfer reference when paid (optional for a free activation), and an explicit comp/discount reason if below the expected ${expectedSar} SAR.`);
      return;
    }
    await runAction(async () => {
      const { data, error: actError } = await db().rpc(RPC.adminActivate, {
        p_salon_id: rowId(selected), p_plan_key: form.planKey, p_months: form.months,
        p_amount_sar: form.amountSar, p_payment_method: form.method,
        p_payment_reference: form.transferRef.trim() || null,
        p_idempotency_key: activationKey,
        p_comp_reason: form.compReason.trim() || null,
      });
      if (actError) throw actError;
      // The invoice is built from the SERVER's payment row only —
      // never from the form — so a replayed/duplicate submission
      // prints the original invoice, not a fabricated second one.
      const result = ((Array.isArray(data) ? data[0] : data) || {}) as {
        payment?: {
          invoice_number?: string; plan_key?: string; months?: number;
          amount_sar?: number; reference?: string | null;
          period_start?: string; period_end?: string; created_at?: string;
        };
        idempotent_replay?: boolean;
      };
      const pay = result.payment;
      if (!pay?.invoice_number || !pay.plan_key || pay.months == null || pay.amount_sar == null) {
        throw new Error("ACTIVATION_RESPONSE_INCOMPLETE");
      }
      setInvoice({
        salonName: selected.name_ar || selected.name_en || selected.slug, slug: selected.slug,
        planKey: pay.plan_key, months: pay.months, amountSar: Number(pay.amount_sar),
        transferRef: pay.reference ?? null,
        periodStart: pay.period_start || null, periodEnd: pay.period_end || null,
        invoiceNo: pay.invoice_number,
        issuedAt: pay.created_at || new Date().toISOString(),
      });
      setNotice(result.idempotent_replay
        ? (ar ? "هذه الدفعة مسجلة مسبقاً — أُعيدت الفاتورة الأصلية ولم يُمدد الاشتراك مرة أخرى." : "This payment was already recorded — the original invoice is shown and nothing was extended again.")
        : (ar ? "تم التفعيل/التمديد. الفاتورة جاهزة للطباعة أدناه." : "Activated/extended. The invoice below is ready to print."));
      // Clear the payment fields and start a fresh intent.
      setForm((f) => ({ ...f, transferRef: "", compReason: "", suspendReason: "", amountSar: expectedSar }));
      newIntent();
      await loadRows(search);
      await loadDetail(rowId(selected));
    });
  }

  async function suspend() {
    if (!selected) return;
    if (!form.suspendReason.trim()) {
      setError(ar ? "اكتب سبب الإيقاف أولاً — سيظهر في سجل الأحداث." : "Write the suspension reason first — it goes into the event log.");
      return;
    }
    await runAction(async () => {
      const { error: susError } = await db().rpc(RPC.adminSuspend, {
        p_salon_id: rowId(selected), p_reason: form.suspendReason.trim(),
      });
      if (susError) throw susError;
      setForm((f) => ({ ...f, suspendReason: "" }));
      setNotice(ar ? "أُوقف الاشتراك. صفحة الصالون تبقى ظاهرة والحجز متوقف." : "Subscription suspended. The page stays visible; booking is paused.");
      await loadRows(search);
    });
  }

  async function reactivate() {
    if (!selected) return;
    await runAction(async () => {
      const { error: reError } = await db().rpc(RPC.adminReactivate, { p_salon_id: rowId(selected) });
      if (reError) throw reError;
      setNotice(ar ? "أُعيد تفعيل الاشتراك." : "Subscription reactivated.");
      await loadRows(search);
    });
  }

  async function loadDetail(salonId: string) {
    const { data, error: detailError } = await db().rpc(RPC.adminGetSalon, { p_salon_id: salonId });
    if (detailError) throw detailError;
    const detail = (Array.isArray(data) ? data[0] : data) as {
      payments?: AdminPayment[]; events?: AdminEvent[];
    } | null;
    setPayments(detail?.payments || []);
    setEvents(detail?.events || []);
  }

  async function correct(voidPaymentId: string | null) {
    if (!selected) return;
    if (!form.correctionReason.trim()) {
      setError(ar ? "اكتب سبب التصحيح أولاً — يُحفظ في سجل التدقيق." : "Write the correction reason first — it is kept in the audit log.");
      return;
    }
    if (!voidPaymentId && !form.correctionEnd) {
      setError(ar ? "اختر تاريخ انتهاء جديداً أقصر، أو أبطل دفعة من القائمة." : "Pick a shorter new end date, or void a payment from the list.");
      return;
    }
    const ok = window.confirm(ar
      ? "تأكيد التصحيح؟ سيُقصّر اشتراك هذا الصالون ويُسجل السبب في سجل التدقيق."
      : "Confirm the correction? This salon's subscription will be shortened and the reason audited.");
    if (!ok) return;
    await runAction(async () => {
      const { error: corrError } = await db().rpc(RPC.adminCorrect, {
        p_salon_id: rowId(selected),
        p_reason: form.correctionReason.trim(),
        p_new_current_period_end: !voidPaymentId && form.correctionEnd
          ? new Date(form.correctionEnd).toISOString() : null,
        p_void_payment_id: voidPaymentId,
      });
      if (corrError) throw corrError;
      setForm((f) => ({ ...f, correctionReason: "", correctionEnd: "" }));
      setNotice(ar ? "تم التصحيح وسُجل في سجل التدقيق." : "Correction applied and audited.");
      await loadRows(search);
      await loadDetail(rowId(selected));
    });
  }

  if (gate !== "admin") {
    return (
      <main className={styles.page} dir={ar ? "rtl" : "ltr"} lang={lang}>
        <section className={`${styles.card} ${styles.denied}`} role={gate === "checking" ? "status" : "alert"}>
          <ShieldAlert size={36} aria-hidden="true" />
          <h1>{ar ? "لوحة مشرف المنصة" : "Platform admin"}</h1>
          <p className={styles.muted}>
            {gate === "checking" && (ar ? "جارٍ التحقق من الصلاحية…" : "Checking access…")}
            {gate === "denied" && (ar ? "هذا القسم لمشرف المنصة فقط، وحسابك الحالي لا يملك هذه الصلاحية. لم تُعرض أي بيانات صالونات." : "This area is for the platform admin only, and your account does not have that access. No salon data was shown.")}
            {gate === "unavailable" && (ar ? "لوحة المشرف غير مفعّلة بعد في قاعدة البيانات (دالة التحقق غير موجودة)، فلا تُعرض أي بيانات حتى تفعيلها." : "The admin panel is not activated in the database yet (verification function missing), so no data is shown until it is.")}
            {gate === "signed-out" && (ar ? "سجّل الدخول بحساب مشرف المنصة أولاً." : "Sign in with the platform admin account first.")}
          </p>
          {gate === "signed-out" && <Link className={styles.btn} href="/login/?next=%2Fadmin%2F">{ar ? "تسجيل الدخول" : "Sign in"}</Link>}
        </section>
      </main>
    );
  }

  return (
    <main className={styles.page} dir={ar ? "rtl" : "ltr"} lang={lang}>
      <div className={styles.noPrint}>
        <header className={styles.head}>
          <div>
            <h1>{ar ? "لوحة مشرف المنصة" : "Platform admin"}</h1>
            <p className={styles.muted} style={{ margin: "4px 0 0" }}>{ar ? "اشتراكات الصالونات: تفعيل يدوي بعد التحويل، تمديد، إيقاف، وسجل دفعات." : "Salon subscriptions: manual activation after transfer, extension, suspension, payment log."}</p>
          </div>
          <button type="button" className={styles.ghost} onClick={() => setLang(ar ? "en" : "ar")}>
            <Languages size={15} aria-hidden="true" /> {ar ? "English" : "العربية"}
          </button>
        </header>

        <section className={styles.funnel} aria-label={ar ? "قمع التفعيل" : "Activation funnel"}>
          <div className={styles.stat}><strong>{funnel.total}</strong><span>{ar ? "صالون مسجّل" : "Registered salons"}</span></div>
          <div className={styles.stat}><strong>{funnel.unpublished}</strong><span>{ar ? "سجّل ولم ينشر" : "Registered, not published"}</span></div>
          <div className={styles.stat}><strong>{funnel.incompleteKnown ? funnel.incomplete : "—"}</strong><span>{ar ? "لم يكمل (بلا خدمات/مختصين)" : "Incomplete (no services/specialists)"}</span></div>
          <div className={`${styles.stat} ${funnel.trialExpired ? styles.alert : ""}`}><strong>{funnel.trialExpired}</strong><span>{ar ? "تجربة/اشتراك منتهٍ" : "Expired trial/subscription"}</span></div>
          <div className={styles.stat}><strong>{funnel.active}</strong><span>{ar ? "اشتراك فعّال مدفوع" : "Paid active subscriptions"}</span></div>
        </section>

        {error && <p className={styles.error} role="alert">{error}</p>}
        {notice && <p className={styles.ok} role="status">{notice}</p>}

        <section className={styles.card}>
          <form className={styles.toolbar} onSubmit={(e) => { e.preventDefault(); void runAction(() => loadRows(search)); }}>
            <input value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder={ar ? "ابحث باسم الصالون أو رابطه أو بريد المالك…" : "Search salon name, slug or owner email…"}
              aria-label={ar ? "بحث" : "Search"} />
            <button type="submit" className={styles.btn} disabled={busy}><Search size={15} aria-hidden="true" /> {ar ? "بحث" : "Search"}</button>
            <button type="button" className={styles.ghost} disabled={busy} onClick={() => { void runAction(() => loadRows(search)); }}>
              <RefreshCw size={15} aria-hidden="true" /> {ar ? "تحديث" : "Refresh"}
            </button>
          </form>

          <div className={styles.tableWrap}>
            <table className={styles.grid}>
              <thead><tr>
                <th>{ar ? "الصالون" : "Salon"}</th><th>{ar ? "الخطة" : "Plan"}</th>
                <th>{ar ? "الحالة" : "Status"}</th><th>{ar ? "الانتهاء" : "Ends"}</th>
                <th>{ar ? "النشر" : "Published"}</th><th>{ar ? "إجراء" : "Action"}</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => {
                  const view = subscriptionState(r);
                  const plan = planByKey(r.plan_key);
                  return (
                    <tr key={rowId(r)} className={view.status === "expired" ? styles.expiredRow : ""}>
                      <td>
                        <strong>{ar ? r.name_ar || r.name_en || r.slug : r.name_en || r.name_ar || r.slug}</strong>
                        <div className={styles.muted} dir="ltr">/s/{r.slug}{r.owner_email ? ` · ${r.owner_email}` : ""}</div>
                      </td>
                      <td data-label={ar ? "الخطة" : "Plan"}>{plan ? (ar ? plan.nameAr : plan.nameEn) : "—"}
                        {r.pending_plan_key && <div className={styles.muted}>{ar ? `قادمة: ${planByKey(r.pending_plan_key)?.nameAr || r.pending_plan_key} من ${fmtDate(r.pending_from)}` : `Next: ${planByKey(r.pending_plan_key)?.nameEn || r.pending_plan_key} from ${fmtDate(r.pending_from)}`}</div>}
                      </td>
                      <td data-label={ar ? "الحالة" : "Status"}><span className={`${styles.badge} ${styles[view.status] || styles.none}`}>{STATUS_LABEL[view.status]?.[lang] || view.status}</span>
                        {view.daysLeft != null && view.daysLeft > 0 && <div className={styles.muted}>{ar ? `${view.daysLeft} يوماً متبقياً` : `${view.daysLeft} days left`}</div>}
                      </td>
                      <td data-label={ar ? "الانتهاء" : "Ends"}>{fmtDate(view.endsAt)}</td>
                      <td data-label={ar ? "النشر" : "Published"}>{r.is_published ? (ar ? "منشور" : "Published") : (ar ? "غير منشور" : "Not published")}</td>
                      <td className={styles.actionCell}>
                        <button type="button" className={`${styles.ghost} ${styles.manageBtn}`} aria-pressed={selectedId === rowId(r)}
                          onClick={() => {
                            setSelectedId(rowId(r)); setEvents(null); setPayments(null); setInvoice(null);
                            newIntent();
                            const p = planByKey(r.plan_key);
                            // Never carry one salon's payment into another's form.
                            setForm((f) => ({ ...f, planKey: r.plan_key || f.planKey, transferRef: "", compReason: "", suspendReason: "", correctionReason: "", correctionEnd: "", amountSar: p ? p.priceSar * f.months : f.amountSar }));
                            void runAction(() => loadDetail(rowId(r)));
                          }}>
                          {ar ? "إدارة" : "Manage"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {!rows.length && <tr><td colSpan={6} className={styles.muted}>{ar ? "لا صالونات مطابقة." : "No matching salons."}</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        {selected && (
          <section className={styles.card} aria-label={ar ? "إدارة الاشتراك" : "Manage subscription"}>
            <h2 style={{ marginTop: 0 }}>{ar ? "إدارة اشتراك" : "Manage subscription"}: {selected.name_ar || selected.name_en || selected.slug}</h2>
            <div className={styles.form}>
              <label className={styles.field}>{ar ? "الخطة" : "Plan"}
                <select value={form.planKey} onChange={(e) => {
                  newIntent();
                  const plan = planByKey(e.target.value);
                  setForm((f) => ({ ...f, planKey: e.target.value, amountSar: plan ? plan.priceSar * f.months : f.amountSar }));
                }}>
                  {PLANS.map((p) => <option key={p.key} value={p.key}>{ar ? p.nameAr : p.nameEn} — {p.priceSar} {ar ? "ر.س/شهر" : "SAR/mo"}</option>)}
                </select>
              </label>
              <label className={styles.field}>{ar ? "عدد الأشهر" : "Months"}
                <input type="number" min={1} max={24} value={form.months} onChange={(e) => {
                  newIntent();
                  const months = Number(e.target.value);
                  const plan = planByKey(form.planKey);
                  setForm((f) => ({ ...f, months, amountSar: plan ? plan.priceSar * months : f.amountSar }));
                }} />
              </label>
              <label className={styles.field}>{ar ? "المبلغ المستلم (ر.س، السعر النهائي)" : "Amount received (SAR, final price)"}
                <input type="number" min={0} step="0.01" value={form.amountSar} onChange={(e) => { newIntent(); setForm((f) => ({ ...f, amountSar: Number(e.target.value) })); }} />
                <span className={styles.muted}>{ar ? `المتوقع من الخادم: ${expectedSar} ر.س (${form.months} × سعر الخطة). الأقل يتطلب سبب إعفاء/خصم.` : `Server-expected: ${expectedSar} SAR (${form.months} × plan price). Less requires a comp/discount reason.`}</span>
              </label>
              <label className={styles.field}>{form.amountSar === 0 ? (ar ? "مرجع التحويل (اختياري عند التفعيل المجاني)" : "Transfer reference (optional for free activation)") : (ar ? "مرجع التحويل" : "Transfer reference")}
                <input value={form.transferRef} onChange={(e) => { newIntent(); setForm((f) => ({ ...f, transferRef: e.target.value })); }} placeholder={ar ? "رقم عملية التحويل" : "Bank transfer reference"} />
              </label>
              <label className={styles.field}>{ar ? "سبب الإعفاء/الخصم (إلزامي إن كان المبلغ أقل من المتوقع أو مجانياً)" : "Comp/discount reason (required if below expected or free)"}
                <input value={form.compReason} onChange={(e) => { newIntent(); setForm((f) => ({ ...f, compReason: e.target.value })); }} placeholder={ar ? "مثال: إعفاء إطلاق / خصم متفق عليه" : "e.g. launch comp / agreed discount"} />
              </label>
              <label className={styles.field}>{ar ? "طريقة الدفع" : "Payment method"}
                <select value={form.method} onChange={(e) => { newIntent(); setForm((f) => ({ ...f, method: e.target.value })); }}>
                  <option value="bank_transfer">{ar ? "تحويل بنكي" : "Bank transfer"}</option>
                  <option value="cash">{ar ? "نقداً" : "Cash"}</option>
                  <option value="other">{ar ? "أخرى" : "Other"}</option>
                </select>
              </label>
              <label className={styles.field}>{ar ? "سبب الإيقاف (عند الإيقاف فقط)" : "Suspension reason (only when suspending)"}
                <input value={form.suspendReason} onChange={(e) => setForm((f) => ({ ...f, suspendReason: e.target.value }))} />
                <span className={styles.muted}>{ar ? "تنبيه: سيظهر سبب الإيقاف لمالك الصالون في لوحته — اكتبه بصياغة مناسبة له." : "Note: the suspension reason is shown to the salon owner in their panel — word it accordingly."}</span>
              </label>
            </div>
            <div className={styles.actions} style={{ marginTop: 16 }}>
              <button type="button" className={styles.btn} disabled={busy} onClick={() => void activate()}>
                <CheckCircle2 size={15} aria-hidden="true" /> {ar ? "تفعيل / تمديد وتوليد فاتورة" : "Activate / extend & issue invoice"}
              </button>
              <button type="button" className={`${styles.ghost} ${styles.danger}`} disabled={busy} onClick={() => void suspend()}>
                <Ban size={15} aria-hidden="true" /> {ar ? "إيقاف بسبب" : "Suspend with reason"}
              </button>
              <button type="button" className={styles.ghost} disabled={busy} onClick={() => void reactivate()}>
                {ar ? "إعادة تفعيل" : "Reactivate"}
              </button>
              <button type="button" className={styles.ghost} disabled={busy} onClick={() => void runAction(() => loadDetail(rowId(selected)))}>
                {ar ? "تحديث سجل الدفعات والأحداث" : "Refresh payments & events"}
              </button>
            </div>
            <div style={{ marginTop: 20 }}>
              <h3 style={{ margin: "0 0 8px" }}>{ar ? "تصحيح (تراجع مدقق)" : "Correction (audited undo)"}</h3>
              <p className={styles.muted} style={{ marginTop: 0 }}>{ar ? "لإصلاح تفعيل خاطئ: قصّر تاريخ الانتهاء أو أبطل دفعة — السبب إلزامي ويُحفظ في سجل التدقيق، والفاتورة المبطلة تبقى مسجلة." : "To fix a mistaken activation: shorten the end date or void a payment — the reason is mandatory and audited; a voided invoice stays on record."}</p>
              <div className={styles.form}>
                <label className={styles.field}>{ar ? "سبب التصحيح" : "Correction reason"}
                  <input value={form.correctionReason} onChange={(e) => setForm((f) => ({ ...f, correctionReason: e.target.value }))} />
                </label>
                <label className={styles.field}>{ar ? "تاريخ انتهاء جديد (أقصر من الحالي)" : "New end date (shorter than current)"}
                  <input type="datetime-local" value={form.correctionEnd} onChange={(e) => setForm((f) => ({ ...f, correctionEnd: e.target.value }))} />
                </label>
              </div>
              <div className={styles.actions} style={{ marginTop: 12 }}>
                <button type="button" className={`${styles.ghost} ${styles.danger}`} disabled={busy} onClick={() => void correct(null)}>
                  {ar ? "تقصير الاشتراك إلى التاريخ المختار" : "Shorten to the chosen date"}
                </button>
              </div>
              {payments && (payments.length ? (
                <ul className={styles.events} style={{ listStyle: "none", padding: 0, marginTop: 14 }}>
                  {payments.map((pay) => (
                    <li key={pay.id}>
                      <strong dir="ltr">{pay.invoice_number}</strong>
                      <span>{pay.amount_sar}{" "}{ar ? "ر.س" : "SAR"}</span>
                      {pay.reference && <span dir="ltr">{pay.reference}</span>}
                      <span className={styles.muted}>{ar ? "حتى" : "until"} {fmtDate(pay.period_end)}</span>
                      {pay.voided_at
                        ? <span className={styles.muted}>{ar ? "مبطلة" : "Voided"}</span>
                        : <button type="button" className={`${styles.ghost} ${styles.danger}`} disabled={busy} onClick={() => void correct(pay.id)}>{ar ? "إبطال هذه الدفعة" : "Void this payment"}</button>}
                    </li>
                  ))}
                </ul>
              ) : <p className={styles.muted}>{ar ? "لا دفعات مسجلة لهذا الصالون بعد." : "No payments recorded for this salon yet."}</p>)}
            </div>
            {events && (
              events.length ? (
                <ul className={styles.events} style={{ listStyle: "none", padding: 0, marginTop: 16 }}>
                  {events.map((ev, i) => (
                    <li key={ev.id || i}>
                      <strong>{ev.event_kind || ev.event_type || ev.kind || "—"}</strong>
                      <span>{fmtDate(ev.created_at)}</span>
                      {(ev.metadata?.plan_key || ev.plan_key) && <span>{ar ? planByKey(ev.metadata?.plan_key || ev.plan_key)?.nameAr || ev.metadata?.plan_key || ev.plan_key : planByKey(ev.metadata?.plan_key || ev.plan_key)?.nameEn || ev.metadata?.plan_key || ev.plan_key}</span>}
                      {(ev.metadata?.amount_sar ?? ev.amount_sar) != null && <span>{ev.metadata?.amount_sar ?? ev.amount_sar}{" "}{ar ? "ر.س" : "SAR"}</span>}
                      {(ev.metadata?.reference || ev.transfer_ref) && <span dir="ltr">{ev.metadata?.reference || ev.transfer_ref}</span>}
                      {(ev.metadata?.reason || ev.note || ev.reason) && <span className={styles.muted}>{ev.metadata?.reason || ev.note || ev.reason}</span>}
                    </li>
                  ))}
                </ul>
              ) : <p className={styles.muted} style={{ marginTop: 16 }}>{ar ? "لا أحداث مسجلة لهذا الصالون بعد." : "No events recorded for this salon yet."}</p>
            )}
          </section>
        )}
      </div>

      {invoice && (
        <section className={styles.invoice} aria-label={ar ? "فاتورة" : "Invoice"}>
          <h2>Menuun — {ar ? "فاتورة اشتراك" : "Subscription invoice"}</h2>
          <p className={styles.muted} style={{ margin: 0 }}>
            {invoice.invoiceNo ? `${ar ? "رقم الفاتورة" : "Invoice no."}: ${invoice.invoiceNo} · ` : ""}
            {ar ? "تاريخ الإصدار" : "Issued"}: {fmtDate(invoice.issuedAt)}
          </p>
          <table><tbody>
            <tr><td>{ar ? "الصالون" : "Salon"}</td><td>{invoice.salonName} <span dir="ltr">(/s/{invoice.slug})</span></td></tr>
            <tr><td>{ar ? "الخطة" : "Plan"}</td><td>{ar ? planByKey(invoice.planKey)?.nameAr : planByKey(invoice.planKey)?.nameEn}</td></tr>
            <tr><td>{ar ? "المدة" : "Duration"}</td><td>{invoice.months}{" "}{ar ? (invoice.months === 1 ? "شهر" : "أشهر") : (invoice.months === 1 ? "month" : "months")}</td></tr>
            <tr><td>{ar ? "المبلغ (السعر النهائي، بلا إضافات)" : "Amount (final price, nothing added)"}</td><td>{invoice.amountSar}{" "}{ar ? "ر.س" : "SAR"}</td></tr>
            <tr><td>{ar ? "مرجع التحويل" : "Transfer reference"}</td><td dir="ltr">{invoice.transferRef || (ar ? "— (تفعيل مجاني/إعفاء)" : "— (free/comp activation)")}</td></tr>
            {invoice.periodStart && <tr><td>{ar ? "بداية الفترة المدفوعة" : "Paid period starts"}</td><td>{fmtDate(invoice.periodStart)}</td></tr>}
            <tr><td>{ar ? "ينتهي الاشتراك في" : "Subscription ends"}</td><td>{fmtDate(invoice.periodEnd)}</td></tr>
          </tbody></table>
          <p className={styles.muted}>{ar ? "إيصال/فاتورة بسيطة للاشتراك المدفوع بتحويل بنكي — ليست فاتورة إلكترونية معتمدة من هيئة الزكاة والضريبة والجمارك (ZATCA)." : "A simple receipt/invoice for a bank-transfer subscription — not a ZATCA-certified e-invoice."}</p>
          <div className={`${styles.actions} ${styles.noPrint}`}>
            <button type="button" className={styles.btn} onClick={() => window.print()}>
              <Printer size={15} aria-hidden="true" /> {ar ? "طباعة الفاتورة" : "Print invoice"}
            </button>
            <button type="button" className={styles.ghost} onClick={() => setInvoice(null)}>{ar ? "إغلاق" : "Close"}</button>
          </div>
        </section>
      )}
    </main>
  );
}
