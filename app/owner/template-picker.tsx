"use client";
import { useEffect, useState } from "react";
import { Check, ExternalLink, Lock, Palette, RefreshCw } from "lucide-react";
import { planIncludesPremiumTemplates, subscriptionErrorMessage } from "@/lib/plans.mjs";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { requestSalonRevalidate } from "@/lib/revalidate-salon-client";
import { useRouter } from "next/navigation";
import { useTemplateState } from "./template-state";
import { persistTemplate } from "./template-save.mjs";

const templates = [
  { id: "atelier", name: "المسرح — The Stage", label: "مجلة أزياء جريئة", description: "أبيض وأسود تحريري وطباعة عملاقة وشبكة مجلة — حضور لا يُنسى." },
  { id: "oasis", name: "لؤلؤة — Lulua", label: "للصالونات النسائية فقط", description: "لؤلؤ وشامبين وأقواس ناعمة وإحساس سبا فاخر — مصمم خصيصاً للنسائي." },
  { id: "rose", name: "النصل — The Blade", label: "رجالي حاد", description: "ورشة صناعية فاخرة: فحمي وفولاذ ونحاس محروق وخطوط قطرية." },
  { id: "majlis", name: "The Majlis Edit", label: "المجلس — بريميوم", description: "ضيافة سعودية هادئة: عاجي حجري وأخضر نخلي ونحاسي مطفي، قائمة وثائقية وطقس زيارة من ثلاث مراحل." },
] as const;
type TemplateKey = typeof templates[number]["id"];
const validTemplate = (value: string): value is TemplateKey => templates.some(template => template.id === value);
function friendlyError(error: unknown) {
  const planMessage = subscriptionErrorMessage(error as { message?: string } | null, "ar");
  if (planMessage) return { code: "TEMPLATE_PLAN_REQUIRED", message: planMessage + " / The Majlis Edit is a Growth-plan feature." };
  const e = error as { code?: string; status?: number; message?: string } | null;
  const code = e?.status === 401 || e?.status === 403 || e?.code === "42501" || e?.code === "TPL-403" ? "TPL-403"
    : e?.code === "PGRST116" ? "TPL-404" : "TPL-500";
  return { code, message: code === "TPL-403" ? "لا توجد صلاحية لحفظ القالب. / You don’t have permission to save this template."
    : code === "TPL-404" ? "لم يتم العثور على الصالون. حدّث الصفحة ثم أعد المحاولة. / Salon not found. Refresh and try again."
    : "تعذر حفظ القالب الآن. أعد المحاولة. / Could not save the template. Please retry." };
}

export default function TemplatePicker({ salonId, slug, selected, onSaved }: { salonId: string; slug: string; selected: string; onSaved: (value: TemplateKey) => void }) {
  const { setTemplateKey } = useTemplateState();
  const router = useRouter();
  const confirmed = validTemplate(selected) ? selected : "atelier";
  const [choice, setChoice] = useState<TemplateKey>(confirmed);
  const [failedChoice, setFailedChoice] = useState<TemplateKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [noticeKind, setNoticeKind] = useState<"ok" | "error">("ok");
  // Plan gate mirror (DB trigger enforces): undefined = still loading,
  // null = subscription unknown (let the save attempt speak), otherwise
  // the effective plan + effective status. Growth alone is not enough:
  // an expired/suspended Growth subscription must lock exactly like the
  // trigger does (trial/active only). Preview stays open to everyone.
  const [subscription, setSubscription] = useState<
    { planKey: string; effectiveStatus: string | null } | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const db = createSupabaseBrowserClient();
        const { data, error } = await db.rpc("get_salon_subscription", { p_salon_id: salonId });
        if (!live) return;
        const row = Array.isArray(data) ? data[0] : data;
        setSubscription(!error && row && typeof row.plan_key === "string"
          ? { planKey: row.plan_key,
              effectiveStatus: typeof row.effective_status === "string" ? row.effective_status : null }
          : null);
      } catch { if (live) setSubscription(null); }
    })();
    return () => { live = false; };
  }, [salonId]);
  const planKey = subscription?.planKey;
  const majlisSaveLocked = confirmed !== "majlis"
    && subscription !== undefined && subscription !== null
    && !(planIncludesPremiumTemplates(planKey)
      && (subscription.effectiveStatus === "trial" || subscription.effectiveStatus === "active"));
  const majlisLocked = choice === "majlis" && majlisSaveLocked;
  useEffect(() => {
    const value = validTemplate(selected) ? selected : "atelier";
    setChoice(value); setFailedChoice(null); setTemplateKey(value);
  }, [salonId, selected, setTemplateKey]);

  async function save(target: TemplateKey = choice) {
    if (busy) return;
    const previous = confirmed;
    setBusy(true); setNotice(""); setNoticeKind("ok"); setChoice(target); setTemplateKey(target);
    try {
      const db = createSupabaseBrowserClient();
      const data = await persistTemplate(db, salonId, target);
      setChoice(target); setFailedChoice(null); setTemplateKey(target);
      requestSalonRevalidate({ slug });
      onSaved(target);
      setNoticeKind("ok");
      setNotice("تم حفظ القالب بنجاح. / Template saved.");
      router.refresh();
    } catch (error) {
      console.error("[template-picker] save failed", { salonId, slug, target, error });
      const friendly = friendlyError(error);
      setChoice(previous); setTemplateKey(previous); setFailedChoice(target);
      setNoticeKind("error");
      setNotice(`${friendly.message} (${friendly.code})`);
    } finally { setBusy(false); }
  }

  return <section className="owner-panel">
    <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:12}}><Palette size={19}/><h2 style={{margin:0}}>تصميم صفحة الصالون</h2></div>
    <p style={{fontSize:12,color:"#697469",lineHeight:1.9,marginTop:0}}>اختر أحد القوالب الأربعة المتنافسة. اختيار القالب لا يغيّر خدماتك أو مواعيدك. «لؤلؤة» مخصص للصالونات النسائية، و«المجلس» البريميوم يُحفظ لباقة «نمو» ومعاينته مفتوحة للجميع.</p>
    <div className="menuun-template-grid">{templates.map(template=><button type="button" key={template.id} onClick={()=>setChoice(template.id)} aria-pressed={choice===template.id} className={"menuun-template-card menuun-template-"+template.id+(choice===template.id?" is-selected":"")}>
      <span className="menuun-template-preview" aria-hidden="true"><i/><i/><i/></span><strong>{template.name}</strong><small>{template.label}</small><span className="menuun-template-description">{template.description}</span>{template.id==="majlis"&&<span className="menuun-template-plan"><Lock size={12}/> بريميوم — باقة نمو</span>}{choice===template.id&&<span className="menuun-template-check"><Check size={14}/> محدد</span>}<a className="menuun-template-preview-link" href={"/s/"+encodeURIComponent(slug)+"?template="+encodeURIComponent(template.id)} target="_blank" rel="noreferrer"><ExternalLink size={12}/> معاينة القالب</a>
    </button>)}</div>
    <div style={{display:"flex",alignItems:"center",gap:12,marginTop:14,flexWrap:"wrap"}}>
      <button type="button" className="owner-primary" disabled={busy || majlisLocked} onClick={()=>save()}>{busy?"جارٍ الحفظ…":"حفظ القالب"}</button>
      {majlisLocked&&<span role="status" style={{fontSize:12,color:"#7C4F28",lineHeight:1.9}}>«المجلس» قالب بريميوم لباقة «نمو» (189 ر.س/شهر). عاينه على بياناتك الآن، ورقِّ باقتك من قسم الاشتراك لحفظه. / Preview is open; saving needs Growth.</span>}
      {failedChoice && <button type="button" className="owner-small-primary" disabled={busy || (failedChoice === "majlis" && majlisSaveLocked)} onClick={()=>save(failedChoice)}><RefreshCw size={14}/> إعادة المحاولة / Retry</button>}
      {notice&&<span role={noticeKind === "error" ? "alert" : "status"} style={{fontSize:12,color:noticeKind === "error" ? "#9b2c2c" : "#36533d"}}>{notice}</span>}
    </div>
  </section>;
}
