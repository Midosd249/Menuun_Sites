"use client";

import { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CheckCircle2, CircleAlert, Eye, EyeOff } from "lucide-react";
import { evaluatePublishReadiness } from "@/lib/publish-readiness.mjs";
import { requestSalonRevalidateVerified } from "@/lib/revalidate-salon-client";
import { PUBLISH_NOTICES, localizeNotice, publishErrorNotice, type BilingualNotice } from "@/lib/publish-notice.mjs";

type SalonLike = {
  id: string; slug: string; name_ar: string | null; is_published: boolean;
  is_active?: boolean; role?: string;
  phone: string | null; whatsapp: string | null; address_ar: string | null;
  city: string | null; logo_url: string | null;
};

const BLOCKER_LABELS: Record<string, { ar: string; en: string }> = {
  inactive: { ar: "الصالون مفعّل (غير موقوف)", en: "The salon is active (not suspended)" },
  name: { ar: "اسم الصالون بالعربية", en: "Arabic salon name" },
  slug: { ar: "رابط مختصر صالح وغير محجوز", en: "A valid, non-reserved slug" },
  service: { ar: "خدمة نشطة واحدة على الأقل (من تبويب الخدمات)", en: "At least one active service (Services tab)" },
  team: { ar: "عضو فريق نشط واحد على الأقل (من تبويب الفريق)", en: "At least one active team member (Team tab)" },
  hours: { ar: "ساعات عمل ليوم واحد على الأقل (من الإعدادات)", en: "Opening hours for at least one day (Settings)" },
};
const WARNING_LABELS: Record<string, { ar: string; en: string }> = {
  contact: { ar: "رقم هاتف أو واتساب للتواصل", en: "A phone or WhatsApp number" },
  location: { ar: "العنوان أو المدينة", en: "Address or city" },
  logo: { ar: "شعار الصالون", en: "Salon logo" },
};

export default function PublishPanel({
  db, salon, services, team, hours, lang, onChanged,
}: {
  db: SupabaseClient;
  salon: SalonLike;
  services: Array<{ is_active: boolean }>;
  team: Array<{ is_active: boolean }>;
  hours: Array<{ is_closed: boolean; opens_at: string | null; closes_at: string | null }>;
  lang: "ar" | "en";
  onChanged: (published: boolean) => void;
}) {
  const english = lang === "en";
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<BilingualNotice | null>(null);
  // Never leak consent/notice/busy state into another salon's panel.
  const salonIdRef = useRef(salon.id);
  useEffect(() => {
    if (salonIdRef.current !== salon.id) {
      salonIdRef.current = salon.id;
      setConsent(false);
      setBusy(false);
      setNotice(null);
    }
  }, [salon.id]);
  const readiness = evaluatePublishReadiness({ salon, services, team, hours });
  const published = salon.is_published;

  async function publish() {
    if (!readiness.canPublish || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      // Fail closed before the batch-1 migration: never fall back to the
      // old one-argument RPC, which has no readiness or consent gate.
      const { error } = await db.rpc("publish_salon_site", {
        p_salon_id: salon.id,
        p_media_consent: consent,
      });
      if (error) throw error;
      // Wait for the cache invalidation to be confirmed before
      // claiming success: a cached 404 would otherwise keep the
      // freshly published page invisible.
      const busted = await requestSalonRevalidateVerified({ slug: salon.slug });
      onChanged(true);
      setNotice(busted ? PUBLISH_NOTICES.published : PUBLISH_NOTICES.publishedCacheWarning);
    } catch (error) {
      setNotice(publishErrorNotice((error as { message?: string })?.message || ""));
    } finally {
      setBusy(false);
    }
  }

  async function unpublish() {
    if (busy) return;
    const question = english
      ? "Unpublish the salon page? Visitors will no longer see it, and photo links will stop working."
      : "إلغاء نشر صفحة الصالون؟ لن يراها الزوار بعد الآن، وستتوقف روابط الصور عن العمل.";
    if (!window.confirm(question)) return;
    setBusy(true);
    setNotice(null);
    try {
      const { error } = await db.rpc("unpublish_salon_site", { p_salon_id: salon.id });
      if (error) throw error;
      // Unpublish must take effect for visitors immediately: await
      // the invalidation and verify it before showing success. If it
      // cannot be confirmed, say so honestly — the cached page may
      // stay visible until it expires (up to 5 minutes).
      const busted = await requestSalonRevalidateVerified({ slug: salon.slug });
      onChanged(false);
      setNotice(busted ? PUBLISH_NOTICES.unpublished : PUBLISH_NOTICES.unpublishedCacheWarning);
    } catch (error) {
      setNotice(publishErrorNotice((error as { message?: string })?.message || ""));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="owner-panel" aria-label={english ? "Publishing" : "النشر"}>
      <h2>{english ? "Publish your salon page" : "نشر صفحة الصالون"}</h2>
      <p role="status" style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700 }}>
        {published ? <Eye size={18} aria-hidden="true" /> : <EyeOff size={18} aria-hidden="true" />}
        {published
          ? (english ? "Published — visitors can see your page and request appointments." : "منشورة — الزوار يرون صفحتك ويمكنهم طلب موعد.")
          : (english ? "Not published — only you can see this salon." : "غير منشورة — أنت فقط من يرى هذا الصالون.")}
      </p>

      {!published && (
        <>
          <h3 style={{ fontSize: 14, margin: "16px 0 8px" }}>
            {english ? "Readiness checklist" : "قائمة الجاهزية"}
          </h3>
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 8 }}>
            {Object.entries(BLOCKER_LABELS).map(([key, label]) => {
              const done = !readiness.blockers.includes(key);
              return (
                <li key={key} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
                  {done
                    ? <CheckCircle2 size={16} aria-hidden="true" color="#2e6b34" />
                    : <CircleAlert size={16} aria-hidden="true" color="#9a4a12" />}
                  <span>{english ? label.en : label.ar}{done ? "" : (english ? " — required" : " — مطلوب")}</span>
                </li>
              );
            })}
            {readiness.warnings.map((key) => (
              <li key={key} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: "#5f6459" }}>
                <CircleAlert size={16} aria-hidden="true" />
                <span>{english ? WARNING_LABELS[key].en : WARNING_LABELS[key].ar}{english ? " — recommended" : " — يُنصح به"}</span>
              </li>
            ))}
          </ul>

          <label style={{ display: "flex", gap: 10, alignItems: "flex-start", margin: "18px 0", fontSize: 13, lineHeight: 1.9 }}>
            <input
              type="checkbox"
              checked={consent}
              disabled={salon.role !== undefined && salon.role !== "owner"}
              onChange={(event) => setConsent(event.target.checked)}
              style={{ marginTop: 5 }}
            />
            <span>
              {salon.role !== undefined && salon.role !== "owner"
                ? (english
                  ? "Photo/video publishing consent can only be granted by the salon owner. If the owner has already consented, you can publish; otherwise ask the owner first."
                  : "موافقة نشر الصور والفيديو يمنحها مالك الصالون فقط. إن كان المالك قد وافق سابقاً يمكنك النشر، وإلا اطلب منه الموافقة أولاً.")
                : (english
                  ? "I confirm I have the right to publish the photos and videos uploaded for this salon, including consent from anyone shown in them."
                  : "أؤكد أن لدي حق نشر الصور والفيديوهات المرفوعة لهذا الصالون، بما فيها موافقة الأشخاص الظاهرين فيها.")}
            </span>
          </label>

          <button
            type="button"
            className="owner-primary"
            disabled={busy || !readiness.canPublish || (!consent && (salon.role === undefined || salon.role === "owner"))}
            onClick={publish}
          >
            {busy
              ? (english ? "Publishing…" : "جارٍ النشر…")
              : (english ? "Publish the page" : "نشر الصفحة")}
          </button>
          {!readiness.canPublish && (
            <p style={{ fontSize: 12, color: "#5f6459", marginTop: 10 }}>
              {english
                ? "Complete the required items above, then publish — no need to contact anyone."
                : "أكمل البنود المطلوبة أعلاه ثم انشر بنفسك — دون الحاجة للتواصل مع أحد."}
            </p>
          )}
        </>
      )}

      {published && (
        <button type="button" className="owner-small-danger" disabled={busy} onClick={unpublish}>
          {busy
            ? (english ? "Unpublishing…" : "جارٍ إلغاء النشر…")
            : (english ? "Unpublish the page" : "إلغاء نشر الصفحة")}
        </button>
      )}

      {notice && <p role="status" className="owner-notice" style={{ marginTop: 14 }}>{localizeNotice(notice, lang)}</p>}
    </section>
  );
}
