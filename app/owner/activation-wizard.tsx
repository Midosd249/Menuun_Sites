"use client";

// Batch 5 activation wizard: shown in the studio when the account has no
// salon yet (replaces the old bare create form, same backend entry point
// create_salon_with_owner — nothing about that RPC changes). Steps:
// type -> name/slug -> starter services -> hours -> template & launch.
// The draft is kept in localStorage under a key bound to the signed-in
// user (a shared device never restores another account's draft), with a
// 7-day expiry. The media-publishing consent is never persisted and is
// always restored unticked; creation re-validates every step.
// Salon "type" has no column yet: it only drives starter services and the
// suggested template, and is not persisted (documented for coordinator).
// Trial: the backend is expected to open a 14-day trial on creation; after
// creating we read get_salon_subscription and show the real end date, or
// the expected date with an honest note if that RPC is not live yet.

import { useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Check, ChevronLeft, ChevronRight, Plus, Rocket, Trash2 } from "lucide-react";
import { isReservedSlug, MAX_SALONS_PER_ACCOUNT } from "@/lib/reserved-slugs.mjs";
import { isValidRequiredPhone, normalizePhone } from "@/lib/auth/email-confirm.mjs";
import {
  LEGACY_DRAFT_KEY, RPC, TRIAL_DAYS, draftStorageKey, parseStoredDraft,
  serializeDraft, slugSuggestion, starterServices, subscriptionState, trialEndDate,
} from "./batch5-contract.mjs";
import styles from "./batch5.module.css";

type Lang = "ar" | "en";
type SalonType = "men" | "women" | "both";
type DraftService = { name_ar: string; name_en: string; price_sar: number; duration_minutes: number; include: boolean };
type Draft = {
  step: number; type: SalonType; nameAr: string; nameEn: string; slug: string;
  services: DraftService[]; opens: string; closes: string; closedDays: number[];
  template: string; publish: boolean; consent: boolean; specialist: string; phone: string;
};

const TEMPLATES = [
  { id: "rose", name: "النصل — The Blade", ar: "النصل للرجال — ورشة فحمية بنحاس محروق", en: "The Blade for men — charcoal workshop, burnt copper" },
  { id: "oasis", name: "لؤلؤة — Lulua", ar: "لؤلؤة للنسائي فقط — لؤلؤ وشامبين وأقواس", en: "Lulua, women only — pearl, champagne, arches" },
  { id: "atelier", name: "المسرح — The Stage", ar: "المسرح — مجلة أزياء وطباعة عملاقة", en: "The Stage — fashion magazine, giant type" },
  // Premium, Growth-plan only: a new salon starts on the small-plan
  // trial, so Majlis is shown locked here (preview + save live in the
  // studio appearance settings after upgrading).
  { id: "majlis", name: "The Majlis Edit", ar: "المجلس — بريميوم لباقة نمو، يُعاين ويُحفظ من الاستوديو بعد الترقية", en: "The Majlis Edit — premium, Growth plan; preview and save it in the studio after upgrading", locked: true },
];
const WEEKDAYS = {
  ar: ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"],
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
};

function defaultDraft(): Draft {
  return {
    step: 0, type: "men", nameAr: "", nameEn: "", slug: "",
    services: starterServices("men").map((s) => ({ ...s, include: true })),
    opens: "10:00", closes: "22:00", closedDays: [5],
    template: "rose", publish: true, consent: false, specialist: "", phone: "",
  };
}

export default function ActivationWizard({ db, lang, onCreated, initialDraft }: {
  db: SupabaseClient; lang: Lang; onCreated: () => void; initialDraft?: Partial<Draft>;
}) {
  const ar = lang === "ar";
  const [draft, setDraft] = useState<Draft>(() => ({ ...defaultDraft(), ...initialDraft, consent: false }));
  const [draftKey, setDraftKey] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<null | { slug: string; published: boolean; trialEndsAt: string | null; trialConfirmed: boolean; warnings: string[] }>(null);
  const [restored, setRestored] = useState(false);
  const touchedRef = useRef(false);

  useEffect(() => {
    if (initialDraft) return;
    let live = true;
    void (async () => {
      try {
        // The pre-user-bound draft could belong to anyone on this
        // device; never restore it.
        localStorage.removeItem(LEGACY_DRAFT_KEY);
        const { data: { user } } = await db.auth.getUser();
        const accountPhone = String(user?.user_metadata?.phone ?? "");
        if (accountPhone && !touchedRef.current) setDraft((d) => d.phone ? d : { ...d, phone: accountPhone });
        const key = draftStorageKey(user?.id);
        if (!live || !key) return;
        const restoredDraft = parseStoredDraft(localStorage.getItem(key));
        if (restoredDraft && !touchedRef.current) {
          const base = defaultDraft();
          const merged = { ...base, ...(restoredDraft as Partial<Draft>), consent: false };
          // Shape guards: a hand-edited payload must not crash the wizard.
          merged.step = Math.min(4, Math.max(0, Number(merged.step) || 0));
          if (!Array.isArray(merged.services)) merged.services = base.services;
          if (!Array.isArray(merged.closedDays)) merged.closedDays = base.closedDays;
          setDraft(merged);
          setRestored(true);
        } else {
          localStorage.removeItem(key); // expired or malformed
        }
        setDraftKey(key);
      } catch { /* draft is best-effort */ }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (done || initialDraft || !draftKey) return;
    try { localStorage.setItem(draftKey, serializeDraft(draft)); } catch { /* ignore */ }
  }, [draft, done, initialDraft, draftKey]);

  const set = (patch: Partial<Draft>) => {
    touchedRef.current = true;
    setDraft((d) => ({ ...d, ...patch }));
  };
  const steps = ar
    ? ["نوع الصالون", "الاسم والرابط", "خدمات البداية", "ساعات العمل", "القالب والإطلاق"]
    : ["Salon type", "Name & link", "Starter services", "Opening hours", "Template & launch"];
  const expectedTrialEnd = useMemo(() => trialEndDate(), []);
  const fmtDate = (d: Date | string) =>
    new Intl.DateTimeFormat(ar ? "ar-SA" : "en-GB", { dateStyle: "long" }).format(new Date(d));

  function chooseType(type: SalonType) {
    set({
      type,
      services: starterServices(type).map((s) => ({ ...s, include: true })),
      template: type === "women" ? "oasis" : "rose",
    });
  }

  function validateStep(step: number): string {
    if (step === 0 && !["men", "women", "both"].includes(draft.type))
      return ar ? "اختر نوع الصالون." : "Choose the salon type.";
    if (step === 1) {
      if (draft.nameAr.trim().length < 2) return ar ? "اكتب اسم الصالون بالعربية (حرفان على الأقل)." : "Enter the Arabic salon name (at least 2 characters).";
      if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(draft.slug)) return ar ? "الرابط المختصر أحرف إنجليزية صغيرة وأرقام وشرطات فقط." : "The slug may only use lowercase letters, numbers and hyphens.";
      if (isReservedSlug(draft.slug)) return ar ? "هذا الرابط محجوز للمنصة، اختر رابطاً آخر." : "That slug is reserved by the platform. Choose another.";
      if (!isValidRequiredPhone(draft.phone)) return ar ? "رقم الجوال مطلوب للتواصل معك. أدخله بصيغة صحيحة مثل 05xxxxxxxx أو +9665xxxxxxxx." : "A mobile number is required so we can contact you. Use 05xxxxxxxx or +9665xxxxxxxx.";
    }
    if (step === 2) {
      const included = draft.services.filter((s) => s.include);
      if (!included.length) return ar ? "اختر خدمة واحدة على الأقل لتبدأ بها — يمكنك تعديلها لاحقاً." : "Pick at least one starter service — you can edit it later.";
      if (included.some((s) => s.name_ar.trim().length < 2 || !(s.price_sar >= 0) || s.duration_minutes < 5 || s.duration_minutes > 480))
        return ar ? "تحقق من أسماء الخدمات وأسعارها ومددها (5–480 دقيقة)." : "Check service names, prices and durations (5–480 minutes).";
    }
    if (step === 3) {
      if (draft.closedDays.length >= 7) return ar ? "اختر يوم عمل واحداً على الأقل." : "Keep at least one open day.";
      if (!draft.opens || !draft.closes || draft.closes <= draft.opens)
        return ar ? "وقت الإغلاق يجب أن يكون بعد وقت الفتح." : "Closing time must be after opening time.";
    }
    if (step === 4 && !TEMPLATES.some((t) => t.id === draft.template && !("locked" in t && t.locked)))
      return ar ? "اختر قالباً لصفحتك. قالب «المجلس» البريميوم يُحفظ بعد الترقية لباقة نمو." : "Choose a template for your page. The Majlis Edit premium template saves after upgrading to Growth.";
    if (step === 4 && draft.publish) {
      if (draft.specialist.trim().length < 2)
        return ar ? "للنشر الفوري أضف اسم أول مختص/مختصة (يمكن أن يكون اسمك)، أو ألغِ النشر الآن وانشر لاحقاً من الاستوديو."
          : "To publish now, add the first specialist's name (it can be yours), or untick publishing and publish later from the studio.";
      if (!draft.consent)
        return ar ? "وافق على بند نشر الصور والفيديو للنشر الآن، أو ألغِ النشر وانشر لاحقاً."
          : "Accept the photo/video publishing consent to publish now, or untick publishing and publish later.";
    }
    return "";
  }

  function next() {
    const problem = validateStep(draft.step);
    setError(problem);
    if (!problem) set({ step: Math.min(4, draft.step + 1) });
  }

  async function create() {
    // A restored draft may hold values that no longer validate (or a
    // consent that was deliberately not restored): re-check ALL steps
    // and jump to the first failing one instead of creating blind.
    for (let step = 0; step <= 4; step += 1) {
      const problem = validateStep(step);
      if (problem) { setError(problem); set({ step }); return; }
    }
    setError("");
    if (busy) return;
    setBusy(true);
    const warnings: string[] = [];
    try {
      const { data: salonId, error: createError } = await db.rpc("create_salon_with_owner", {
        p_slug: draft.slug, p_name_ar: draft.nameAr.trim(), p_name_en: draft.nameEn.trim(),
      });
      if (createError) {
        const m = createError.message || "";
        throw Error(/RESERVED_SALON_SLUG/.test(m)
          ? (ar ? "هذا الرابط محجوز للمنصة، اختر رابطاً آخر." : "That slug is reserved by the platform.")
          : /SALON_LIMIT_REACHED/.test(m)
            ? (ar ? `وصلت إلى حد ${MAX_SALONS_PER_ACCOUNT} صالونات لهذا الحساب.` : `You reached the limit of ${MAX_SALONS_PER_ACCOUNT} salons for this account.`)
            : /duplicate|unique/i.test(m)
              ? (ar ? "هذا الرابط مستخدم بالفعل، اختر رابطاً آخر من خطوة الاسم والرابط." : "That slug is already taken — pick another in the Name & link step.")
              : (ar ? "تعذر إنشاء الصالون الآن. مسودتك محفوظة، أعد المحاولة." : "Could not create the salon. Your draft is saved — please retry."));
      }
      const id = String(salonId);
      // Everything below is best-effort setup on the salon that now exists:
      // a partial failure warns honestly instead of pretending or rolling back.
      const phone = normalizePhone(draft.phone);
      await db.auth.updateUser({ data: { phone } }).catch(() => {});
      const tpl = await db.from("salons").update({ template_key: draft.template, whatsapp: phone, phone }).eq("id", id).select("id").maybeSingle();
      if (tpl.error || !tpl.data) warnings.push(ar ? "تعذر حفظ القالب المختار — اختره من إعدادات المظهر." : "The chosen template could not be saved — pick it in Appearance settings.");
      const svc = await db.from("services").insert(
        draft.services.filter((s) => s.include).map((s, i) => ({
          salon_id: id, name_ar: s.name_ar.trim(), name_en: s.name_en.trim() || null,
          price_sar: s.price_sar, duration_minutes: s.duration_minutes, sort_order: i,
        })),
      );
      if (svc.error) warnings.push(ar ? "تعذر إضافة خدمات البداية — أضفها من تبويب الخدمات." : "Starter services could not be added — add them from the Services tab.");
      const hours = await db.from("business_hours").upsert(
        Array.from({ length: 7 }, (_, weekday) => draft.closedDays.includes(weekday)
          ? { salon_id: id, weekday, opens_at: null, closes_at: null, is_closed: true }
          : { salon_id: id, weekday, opens_at: draft.opens, closes_at: draft.closes, is_closed: false }),
        { onConflict: "salon_id,weekday" },
      );
      if (hours.error) warnings.push(ar ? "تعذر حفظ ساعات العمل — اضبطها من الإعدادات." : "Opening hours could not be saved — set them in Settings.");
      let published = false;
      if (draft.specialist.trim().length >= 2) {
        const member = await db.from("barbers").insert({ salon_id: id, display_name: draft.specialist.trim(), sort_order: 0 });
        if (member.error) warnings.push(ar ? "تعذر إضافة المختص الأول — أضفه من تبويب الفريق." : "The first specialist could not be added — add them from the Team tab.");
      }
      if (draft.publish) {
        const pub = await db.rpc("publish_salon_site", { p_salon_id: id, p_media_consent: draft.consent });
        if (pub.error) warnings.push(ar ? "أُنشئ الصالون لكن تعذر النشر الآن — انشره بنفسك من قسم الرابط والنشر." : "The salon was created but could not be published yet — publish it yourself from Slug & publish.");
        else published = true;
      }
      let trialEndsAt: string | null = null;
      let trialConfirmed = false;
      const sub = await db.rpc(RPC.getSubscription, { p_salon_id: id });
      if (!sub.error && sub.data) {
        const row = Array.isArray(sub.data) ? sub.data[0] : sub.data;
        const state = subscriptionState(row);
        if (state.endsAt) { trialEndsAt = state.endsAt; trialConfirmed = true; }
      }
      try { if (draftKey) localStorage.removeItem(draftKey); } catch { /* ignore */ }
      setDone({ slug: draft.slug, published, trialEndsAt, trialConfirmed, warnings });
    } catch (e) {
      setError(e instanceof Error ? e.message : (ar ? "تعذر إنشاء الصالون الآن." : "Could not create the salon."));
    } finally { setBusy(false); }
  }

  if (done) {
    return (
      <section className="owner-panel">
        <div className={styles.wrap}>
          <h2 style={{ margin: 0 }}>{ar ? "صالونك جاهز 🎉" : "Your salon is ready 🎉"}</h2>
          <p className={styles.ok} role="status">
            {done.published
              ? (ar ? `صفحتك منشورة الآن على /s/${done.slug} ويمكن للعملاء طلب موعد.` : `Your page is live at /s/${done.slug} and customers can request appointments.`)
              : (ar ? `أُنشئ صالونك على /s/${done.slug} وهو غير منشور بعد — انشره متى شئت من قسم الرابط والنشر.` : `Your salon was created at /s/${done.slug} and is not published yet — publish it anytime from Slug & publish.`)}
          </p>
          <p className={styles.muted}>
            {done.trialConfirmed && done.trialEndsAt
              ? (ar ? `بدأت تجربتك المجانية (${TRIAL_DAYS} يوماً) وتنتهي في ${fmtDate(done.trialEndsAt)}.` : `Your free ${TRIAL_DAYS}-day trial has started and ends on ${fmtDate(done.trialEndsAt)}.`)
              : (ar ? `تجربتك المجانية ${TRIAL_DAYS} يوماً من اليوم (حتى ${fmtDate(expectedTrialEnd)} تقريباً) — وستظهر حالتها الدقيقة في قسم الاشتراك فور تفعيلها.` : `Your free trial runs ${TRIAL_DAYS} days from today (until about ${fmtDate(expectedTrialEnd)}) — its exact status will appear in the Subscription section once activated.`)}
          </p>
          {done.warnings.map((w) => <p key={w} className={styles.warn} role="status">{w}</p>)}
          <div className={styles.actions}>
            <button type="button" className={styles.btn} onClick={onCreated}>{ar ? "الدخول إلى الاستوديو" : "Enter the studio"}</button>
            {done.published && <a className={styles.ghost} href={`/s/${done.slug}`} target="_blank" rel="noreferrer">{ar ? "عرض الصفحة" : "View page"}</a>}
          </div>
        </div>
      </section>
    );
  }

  const typeOptions: Array<{ id: SalonType; title: string; desc: string }> = ar
    ? [
        { id: "men", title: "صالون رجالي", desc: "حلاقة وعناية للرجال، وقالب Forge مقترح." },
        { id: "women", title: "صالون نسائي", desc: "شعر وجمال للنساء، وقالب Oasis مقترح." },
        { id: "both", title: "رجالي ونسائي", desc: "خدمات للجميع في مكان واحد." },
      ]
    : [
        { id: "men", title: "Men's salon", desc: "Barbering and men's grooming; Forge template suggested." },
        { id: "women", title: "Women's salon", desc: "Hair and beauty for women; Oasis template suggested." },
        { id: "both", title: "Men & women", desc: "Services for everyone in one place." },
      ];

  return (
    <section className="owner-panel" aria-label={ar ? "إنشاء صالونك" : "Create your salon"}>
      <div className={styles.wrap}>
        <div>
          <h2 style={{ margin: "0 0 6px" }}>{ar ? "أنشئ صالونك في دقائق" : "Create your salon in minutes"}</h2>
          <p className={styles.muted} style={{ margin: 0 }}>
            {ar ? `تجربة مجانية ${TRIAL_DAYS} يوماً تبدأ عند الإنشاء وتنتهي في ${fmtDate(expectedTrialEnd)} — بلا بطاقة دفع.`
              : `A free ${TRIAL_DAYS}-day trial starts on creation and ends ${fmtDate(expectedTrialEnd)} — no payment card.`}
            {restored ? (ar ? " استعدنا مسودتك المحفوظة." : " We restored your saved draft.") : ""}
          </p>
        </div>

        <div className={styles.progress}>
          <div className={styles.progressBar} role="progressbar" aria-valuenow={draft.step + 1} aria-valuemin={1} aria-valuemax={5}>
            <div className={styles.progressFill} style={{ width: `${((draft.step + 1) / 5) * 100}%` }} />
          </div>
          <div className={styles.steps}>
            {steps.map((s, i) => i === draft.step ? <b key={s}>{i + 1}.{" "}{s}</b> : <span key={s}>{i + 1}.{" "}{s}</span>)}
          </div>
        </div>

        {error && <p className={styles.error} role="alert">{error}</p>}

        {draft.step === 0 && (
          <div className={styles.choiceGrid} role="group" aria-label={steps[0]}>
            {typeOptions.map((o) => (
              <button key={o.id} type="button" className={styles.choice} aria-pressed={draft.type === o.id} onClick={() => chooseType(o.id)}>
                <strong>{o.title}</strong><small>{o.desc}</small>
                {draft.type === o.id && <span className={styles.badge}><Check size={13} aria-hidden="true" /> {ar ? "محدد" : "Selected"}</span>}
              </button>
            ))}
          </div>
        )}

        {draft.step === 1 && (
          <div className={styles.grid2}>
            <label className={styles.field}>{ar ? "اسم الصالون بالعربية *" : "Salon name (Arabic) *"}
              <input value={draft.nameAr} maxLength={120} onChange={(e) => set({ nameAr: e.target.value })} placeholder={ar ? "مثال: صالون النخبة" : "e.g. صالون النخبة"} />
            </label>
            <label className={styles.field}>{ar ? "الاسم بالإنجليزية (اختياري)" : "Name in English (optional)"}
              <input value={draft.nameEn} maxLength={120} dir="ltr" onChange={(e) => {
                const nameEn = e.target.value;
                set({ nameEn, slug: draft.slug && draft.slug !== slugSuggestion(draft.nameEn) ? draft.slug : slugSuggestion(nameEn) });
              }} placeholder="Elite Salon" />
            </label>
            <label className={styles.field}>{ar ? "رقم جوالك للتواصل *" : "Your mobile for contact *"}
              <input type="tel" autoComplete="tel" inputMode="tel" required dir="ltr" value={draft.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="05xxxxxxxx" />
              <span className={styles.hint}>{ar ? "مطلوب حتى نستطيع التواصل معك عند التفعيل والدعم." : "Required so we can contact you for activation and support."}</span>
            </label>
            <label className={styles.field}>{ar ? "رابط صفحتك *" : "Your page link *"}
              <input value={draft.slug} dir="ltr" pattern="[a-z0-9][a-z0-9-]{0,62}" onChange={(e) => set({ slug: e.target.value.trim().toLowerCase() })} placeholder="elite-salon" />
              <span className={styles.hint} dir="ltr">salon.menuun.com/s/{draft.slug || "…"}</span>
            </label>
          </div>
        )}

        {draft.step === 2 && (
          <div className={styles.wrap}>
            <p className={styles.muted} style={{ margin: 0 }}>{ar ? "خدمات مقترحة لنوع صالونك — عدّل الأسعار والمدد أو احذف وأضف، وستظهر في صفحتك فوراً." : "Suggested services for your salon type — edit prices and durations, remove or add; they appear on your page right away."}</p>
            {draft.services.map((s, i) => (
              <div key={i} className={styles.serviceRow}>
                <input type="checkbox" checked={s.include} aria-label={ar ? "تضمين الخدمة" : "Include service"}
                  onChange={(e) => set({ services: draft.services.map((x, j) => j === i ? { ...x, include: e.target.checked } : x) })} />
                <label className={`${styles.field} ${styles.wide}`}>{ar ? "الخدمة" : "Service"}
                  <input value={s.name_ar} maxLength={120} onChange={(e) => set({ services: draft.services.map((x, j) => j === i ? { ...x, name_ar: e.target.value } : x) })} />
                </label>
                <label className={`${styles.field} ${styles.enField}`}>{ar ? "بالإنجليزية" : "In English"}
                  <input value={s.name_en} maxLength={120} dir="ltr" onChange={(e) => set({ services: draft.services.map((x, j) => j === i ? { ...x, name_en: e.target.value } : x) })} />
                </label>
                <label className={styles.field}>{ar ? "السعر (ر.س)" : "Price (SAR)"}
                  <input type="number" min={0} value={s.price_sar} onChange={(e) => set({ services: draft.services.map((x, j) => j === i ? { ...x, price_sar: Number(e.target.value) } : x) })} />
                </label>
                <label className={styles.field}>{ar ? "المدة (دقيقة)" : "Minutes"}
                  <input type="number" min={5} max={480} value={s.duration_minutes} onChange={(e) => set({ services: draft.services.map((x, j) => j === i ? { ...x, duration_minutes: Number(e.target.value) } : x) })} />
                </label>
                <button type="button" className={styles.ghost} aria-label={ar ? "حذف الخدمة" : "Remove service"}
                  onClick={() => set({ services: draft.services.filter((_, j) => j !== i) })}><Trash2 size={15} aria-hidden="true" /></button>
              </div>
            ))}
            <div className={styles.actions}>
              <button type="button" className={styles.ghost} onClick={() => set({ services: [...draft.services, { name_ar: "", name_en: "", price_sar: 50, duration_minutes: 30, include: true }] })}>
                <Plus size={15} aria-hidden="true" /> {ar ? "إضافة خدمة" : "Add a service"}
              </button>
            </div>
          </div>
        )}

        {draft.step === 3 && (
          <div className={styles.wrap}>
            <div className={styles.grid2}>
              <label className={styles.field}>{ar ? "يفتح" : "Opens"}
                <input type="time" value={draft.opens} onChange={(e) => set({ opens: e.target.value })} />
              </label>
              <label className={styles.field}>{ar ? "يغلق" : "Closes"}
                <input type="time" value={draft.closes} onChange={(e) => set({ closes: e.target.value })} />
              </label>
            </div>
            <div>
              <p className={styles.muted}>{ar ? "أيام الإغلاق (اضغط للتبديل):" : "Closed days (tap to toggle):"}</p>
              <div className={styles.days}>
                {WEEKDAYS[lang].map((day, weekday) => (
                  <button key={day} type="button" className={styles.day} aria-pressed={draft.closedDays.includes(weekday)}
                    onClick={() => set({ closedDays: draft.closedDays.includes(weekday) ? draft.closedDays.filter((d) => d !== weekday) : [...draft.closedDays, weekday] })}>
                    {day}
                  </button>
                ))}
              </div>
              <p className={styles.hint}>{ar ? "يمكنك ضبط ساعات كل يوم على حدة لاحقاً من الإعدادات." : "You can fine-tune each day later in Settings."}</p>
            </div>
          </div>
        )}

        {draft.step === 4 && (
          <div className={styles.wrap}>
            <div className={styles.choiceGrid} role="group" aria-label={ar ? "القالب" : "Template"}>
              {TEMPLATES.map((t) => (
                <button key={t.id} type="button" className={styles.choice} aria-pressed={draft.template === t.id} disabled={"locked" in t && t.locked} onClick={() => set({ template: t.id })}>
                  <strong>{t.name}</strong><small>{ar ? t.ar : t.en}</small>
                  {"locked" in t && t.locked && <span className={styles.badge}>{ar ? "بريميوم — باقة نمو" : "Premium — Growth"}</span>}
                  {draft.template === t.id && <span className={styles.badge}><Check size={13} aria-hidden="true" /> {ar ? "محدد" : "Selected"}</span>}
                </button>
              ))}
            </div>
            <label className={styles.field}>{ar ? "اسم أول مختص/مختصة (مطلوب للنشر الفوري)" : "First specialist's name (needed to publish now)"}
              <input value={draft.specialist} maxLength={120} onChange={(e) => set({ specialist: e.target.value })} placeholder={ar ? "يمكن أن يكون اسمك" : "It can be your name"} />
            </label>
            <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 13, lineHeight: 1.9 }}>
              <input type="checkbox" checked={draft.publish} onChange={(e) => set({ publish: e.target.checked })} style={{ marginTop: 5 }} />
              <span>{ar ? "انشر صفحتي فوراً بعد الإنشاء ليتمكن العملاء من طلب موعد." : "Publish my page right after creation so customers can request appointments."}</span>
            </label>
            {draft.publish && (
              <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 13, lineHeight: 1.9 }}>
                <input type="checkbox" checked={draft.consent} onChange={(e) => set({ consent: e.target.checked })} style={{ marginTop: 5 }} />
                <span>{ar ? "أؤكد أن لدي حق نشر الصور والفيديوهات التي سأرفعها لهذا الصالون، بما فيها موافقة الأشخاص الظاهرين فيها." : "I confirm I have the right to publish photos and videos I upload for this salon, including consent from anyone shown."}</span>
              </label>
            )}
            <p className={styles.ok}>
              {ar ? `عند الإنشاء تبدأ تجربتك المجانية ${TRIAL_DAYS} يوماً وتنتهي في ${fmtDate(expectedTrialEnd)}. لا دفع الآن.`
                : `On creation your free ${TRIAL_DAYS}-day trial starts and ends ${fmtDate(expectedTrialEnd)}. No payment now.`}
            </p>
          </div>
        )}

        <div className={styles.actions}>
          {draft.step > 0 && (
            <button type="button" className={styles.ghost} disabled={busy} onClick={() => { setError(""); set({ step: draft.step - 1 }); }}>
              {ar ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronLeft size={16} aria-hidden="true" />} {ar ? "السابق" : "Back"}
            </button>
          )}
          {draft.step < 4 ? (
            <button type="button" className={styles.btn} onClick={next}>
              {ar ? "التالي" : "Next"} {ar ? <ChevronLeft size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
            </button>
          ) : (
            <button type="button" className={styles.btn} disabled={busy} onClick={() => void create()}>
              <Rocket size={16} aria-hidden="true" /> {busy ? (ar ? "جارٍ إنشاء صالونك…" : "Creating your salon…") : (ar ? "إنشاء الصالون وبدء التجربة" : "Create salon & start trial")}
            </button>
          )}
          <span className={styles.hint}>{ar ? "مسودتك تُحفظ تلقائياً على هذا الجهاز." : "Your draft saves automatically on this device."}</span>
        </div>
      </div>
    </section>
  );
}
