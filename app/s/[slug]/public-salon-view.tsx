"use client";

// Public salon view (client): bilingual data arrives once from the
// server, so switching language is instant state — no document reload,
// no refetch — while the URL (?lang=), cookie, document lang/dir and
// server-rendered first paint (SEO / no-JS) stay correct. Choosing a
// service likewise selects it in place instead of navigating.

import { useCallback, useEffect, useState, type CSSProperties, type MouseEvent } from "react";
import styles from "./public-salon.module.css";
import "./blade.css";
import "./pearl.css";
import "./stage.css";
import dynamic from "next/dynamic";

// Booking form (with the Supabase client) is below the fold: split
// it out of First Load JS. SSR stays on so the form is in the HTML
// (SEO/no-JS) and the skeleton keeps the #booking anchor stable
// while the chunk arrives.
const PublicBookingForm = dynamic(() => import("./booking-form"), {
  // Realistic-height skeleton (heading + form silhouette, see
  // .bookingSkeleton): the section below never jumps when the form
  // chunk lands, and #booking scroll/focus targets stay put.
  loading: () => (
    <section className={styles.bookingSection + " " + styles.bookingSkeleton} id="booking" role="status"
      aria-label="جارٍ تحميل الحجز / Loading booking">
      <div aria-hidden="true" className={styles.bookingSkeletonInner}>
        <span className={styles.skelBlock} style={{ height: 18, width: "18%" }} />
        <span className={styles.skelBlock} style={{ height: 52, width: "62%" }} />
        <span className={styles.skelBlock} style={{ height: 48, width: "46%" }} />
        <div className={styles.skelGrid}>
          <span className={styles.skelBlock} style={{ height: 72 }} />
          <span className={styles.skelBlock} style={{ height: 72 }} />
          <span className={styles.skelBlock} style={{ height: 72 }} />
        </div>
        <span className={styles.skelBlock} style={{ height: 54 }} />
        <div className={styles.skelGrid}>
          <span className={styles.skelBlock} style={{ height: 58 }} />
          <span className={styles.skelBlock} style={{ height: 58 }} />
          <span className={styles.skelBlock} style={{ height: 58 }} />
        </div>
        <div className={styles.skelGrid}>
          <span className={styles.skelBlock} style={{ height: 72 }} />
          <span className={styles.skelBlock} style={{ height: 72 }} />
          <span className={styles.skelBlock} style={{ height: 72 }} />
        </div>
        <span className={styles.skelBlock} style={{ height: 110 }} />
        <span className={styles.skelBlock} style={{ height: 50, width: "34%" }} />
      </div>
    </section>
  ),
});
const preloadBookingForm = () => { void import("./booking-form").catch(() => {}); };

// QR share (uqr) and the AI assistant are not first-paint critical:
// split them out of the salon First Load JS. The QR placeholder
// keeps the header button's footprint; the AI launcher is fixed
// position, so a null placeholder shifts nothing.
// The QR button itself is rendered by this view (exact text/width in
// both languages, zero placeholder shift); only the panel with the
// QR generator (uqr) is split out and loads on first open.
const SalonQrPanel = dynamic(() => import("./qr-share"), {
  ssr: false,
  loading: () => (
    <div className={styles.qrPanel} role="status" aria-label="جارٍ التحميل / Loading"
      style={{ minHeight: 340 }} />
  ),
});
const preloadQrPanel = () => { void import("./qr-share").catch(() => {}); };
// AI launcher placeholder replicates the real fixed launcher's
// geometry, colours and label, so nothing flashes or shifts when
// the chunk arrives.
function AiLauncherPlaceholder() {
  const english = typeof document !== "undefined" &&
    document.documentElement.lang === "en";
  return (
    <div aria-hidden="true" className="menuun-ai-ph">
      <style>{"@keyframes menuun-ai-ph{0%,100%{opacity:.92}50%{opacity:1}}" +
        ".menuun-ai-ph{position:fixed;z-index:40;inset-inline-end:clamp(14px,3vw,28px);bottom:clamp(14px,3vw,28px);display:flex;align-items:center;justify-content:center;gap:10px;min-width:56px;height:56px;padding:0 18px;border:1px solid #ffffff45;border-radius:999px;background:#1b382e;color:#fff;box-shadow:0 10px 35px #0004;font-size:13px;font-weight:600;animation:menuun-ai-ph 1.4s ease-in-out infinite}" +
        "@media(max-width:640px){.menuun-ai-ph{bottom:96px;inset-inline-end:14px}}" +
        "@media(max-width:420px){.menuun-ai-ph{height:52px;min-width:52px}}" +
        "@media(prefers-reduced-motion:reduce){.menuun-ai-ph{animation:none}}"}</style>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
      <span>{english ? "Ask us" : "اسألنا"}</span>
    </div>
  );
}
const SalonAiAssistant = dynamic(() => import("./ai-assistant"), {
  ssr: false,
  loading: AiLauncherPlaceholder,
});
import MobileBookingBar from "./mobile-booking-bar";
import { fmtPublicClock, fmtPublicIndex, fmtPublicMoney, fmtPublicNum } from "@/lib/public-numbers.mjs";
import SalonImage from "./salon-image";
import { PublicReviews } from "@/app/owner/batch8/reviews";
import { emptyStateMessage } from "@/lib/public-salon-cta.mjs";
import {
  LEGAL_LINKS, SUPPORT_HOURS, SUPPORT_WHATSAPP_DISPLAY,
  supportMessage, supportWhatsAppUrl,
} from "@/lib/support.mjs";

const weekdays = ["الأحد","الإثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"];
const money = (value:number,currency:string,english:boolean) => fmtPublicMoney(value,currency,english ? "en" : "ar");
const time = (value:string|null,english:boolean) => value ? fmtPublicClock(value,english ? "en" : "ar") : "—";

export type PublicSalonData = any;

export default function PublicSalonView({ data }: { data: PublicSalonData }) {
  const {
    salon, displayServices, displayPackages, displayBarbers, hours,
    portfolio, featuredIds, policy, bookingOpen, reviews, deposit,
    activeTemplate, previewTemplate, initialEnglish, initialServiceId,
    displaySalonNameAr, displaySalonNameEn, displayTaglineAr,
    displayTaglineEn, displayDescriptionAr, displayDescriptionEn,
    displayPhone, wa, ctas, location, mapHref, socialLinksAr,
    socialLinksEn, logoUrl, hero, heroAltAr, heroAltEn, heroVideoUrl,
    heroVideoAltAr, heroVideoAltEn, locationPhotoUrl, locationAltAr,
    locationAltEn, bookingServices, barbers, publicOrigin, services, isDemo,
  } = data;
  const [english, setEnglish] = useState<boolean>(initialEnglish);
  const [qrOpen, setQrOpen] = useState(false);
  const [selectedServiceId, setSelectedServiceId] = useState<string>(
    initialServiceId && bookingServices.some((s:any)=>s.id===initialServiceId)
      ? initialServiceId : (bookingServices[0]?.id || ""));

  const syncLocale = useCallback((en:boolean) => {
    document.documentElement.lang = en ? "en" : "ar";
    document.documentElement.dir = en ? "ltr" : "rtl";
    document.cookie = `menuun-locale=${en?"en":"ar"}; Path=/; Max-Age=31536000; SameSite=Lax`;
    const url = new URL(window.location.href);
    if (en) url.searchParams.set("lang","en"); else url.searchParams.delete("lang");
    window.history.replaceState(window.history.state, "", url);
  }, []);
  useEffect(()=>{ syncLocale(english); },[english, syncLocale]);
  const toggleLanguage = () => setEnglish(v=>!v);

  const bookingHref = (serviceId?:string) => {
    const params = new URLSearchParams();
    if (previewTemplate) params.set("template", previewTemplate);
    if (english) params.set("lang", "en");
    if (serviceId) params.set("service", serviceId);
    return (params.size ? "?"+params.toString() : "")+"#booking";
  };
  const chooseService = (e:MouseEvent, serviceId:string) => {
    // In-place selection: no navigation, no server round-trip. The href
    // remains for no-JS / open-in-new-tab.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    preloadBookingForm();
    setSelectedServiceId(serviceId);
    const url = new URL(window.location.href);
    url.searchParams.set("service", serviceId);
    url.hash = "booking";
    window.history.replaceState(window.history.state, "", url);
    const target = document.getElementById("booking");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    // Focus must survive the booking chunk still loading: retry
    // until #booking-service exists (up to ~4s) instead of firing
    // once into the skeleton and losing focus to <body>. Abort if
    // the visitor has already moved focus somewhere else on purpose.
    const anchor = e.currentTarget as HTMLElement;
    let attempts = 0;
    const tryFocus = () => {
      const field = document.getElementById("booking-service");
      if (field) { field.focus({ preventScroll:true }); return; }
      const active = document.activeElement;
      if (active && active !== document.body && active !== anchor) return;
      if (++attempts <= 40) window.setTimeout(tryFocus, 100);
    };
    window.setTimeout(tryFocus, reduced ? 50 : 450);
  };
  const waHref = (message:string) => "https://wa.me/"+wa+"?text="+encodeURIComponent(message);
  const socialLinks = english ? socialLinksEn : socialLinksAr;
  const shownHours = hours.length ? hours.map((h:any)=>({...h,
    display_day:(english?["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"]:weekdays)[h.weekday] || "",
    display_hours:h.is_closed?(english?"Closed":"مغلق"):(fmtPublicClock(h.opens_at,english ? "en" : "ar")+"–"+fmtPublicClock(h.closes_at,english ? "en" : "ar"))})) : hours;

  return <><main className={styles.site+" "+(activeTemplate==="oasis"?styles.templateOasis:activeTemplate==="rose"?styles.templateRose:activeTemplate==="majlis"?styles.templateMajlis:styles.templateAtelier)} style={{"--salon-ink":activeTemplate==="atelier"?salon.primary_color:undefined,"--salon-accent":activeTemplate==="atelier"?salon.accent_color:undefined} as CSSProperties} dir={english ? "ltr" : "rtl"} lang={english ? "en" : "ar"}>
    {isDemo && <div className={styles.demoBadge} role="note">{english ? "Demo salon — illustrative photos, not a real business" : "صالون تجريبي — صور توضيحية، وليس نشاطاً حقيقياً"}</div>}
    <div className={styles.topline}><span>{english ? "A considered grooming experience" : "تجربة صالونك، بتفاصيله"}</span><span>{english ? displaySalonNameEn + " · A salon experience by Menuun" : displaySalonNameAr + " · تجربة صالون عبر Menuun"}</span></div>
    {activeTemplate==="majlis" && <section className={styles.majlisMasthead} aria-label={english?displaySalonNameEn:displaySalonNameAr}>
      <div className={styles.majlisMastheadGlow} aria-hidden="true" />
      {logoUrl && <div className={styles.majlisLogoPlate}><img src={logoUrl} alt={english?displaySalonNameEn:displaySalonNameAr} width={1600} height={600} loading="eager" fetchPriority="high" decoding="async" /></div>}
      <div className={styles.majlisMastheadCopy}>
        <p>{english?"THE MAJLIS EDIT · BY MENUUN":"المجلس · تجربة صالون عبر Menuun"}</p>
        <strong className={(english?displaySalonNameEn:displaySalonNameAr).length>24?styles.majlisNameLong:undefined}>{english?displaySalonNameEn:displaySalonNameAr}</strong>
        <small>{(english?(data.locationEn||location):location) || (english?"Book your visit":"احجز زيارتك")}</small>
        {ctas.bookTarget && <a className={styles.majlisMastheadCta} href={ctas.bookTarget==="booking"?"#booking":waHref(english?"Hello, I would like to book an appointment":"مرحبًا، أرغب في حجز موعد")}>{english?"Book an appointment":"احجز موعدك"} ↙</a>}
      </div>
      <div className={styles.majlisMarquee} aria-hidden="true"><span>{(english?displaySalonNameEn:displaySalonNameAr)+" ✳ "+(english?"BOOK · SHINE · RETURN": "احجز · تألق · عد إلينا")+" ✳ "}</span><span>{(english?displaySalonNameEn:displaySalonNameAr)+" ✳ "+(english?"BOOK · SHINE · RETURN":"احجز · تألق · عد إلينا")+" ✳ "}</span></div>
    </section>}
    {activeTemplate!=="majlis" && <section className={styles.masthead} aria-label={english?displaySalonNameEn:displaySalonNameAr}>
      <div className={styles.mastheadPlate}>{logoUrl ? <img src={logoUrl} alt={english?displaySalonNameEn:displaySalonNameAr} width={1600} height={600} loading="eager" fetchPriority="high" decoding="async" /> : <span aria-hidden="true">{(english?displaySalonNameEn:displaySalonNameAr).trim().charAt(0)}</span>}</div>
      <div className={styles.mastheadCopy}>
        <p>{english?"A SALON EXPERIENCE BY MENUUN":"تجربة صالون عبر Menuun"}</p>
        <strong className={(english?displaySalonNameEn:displaySalonNameAr).length>24?styles.mastheadNameLong:undefined}>{english?displaySalonNameEn:displaySalonNameAr}</strong>
        <small>{(english?(data.locationEn||location):location) || (english?"Book your visit":"احجز زيارتك")}</small>
        {ctas.bookTarget && <a className={styles.mastheadCta} href={ctas.bookTarget==="booking"?"#booking":waHref(english?"Hello, I would like to book an appointment":"مرحبًا، أرغب في حجز موعد")}>{english?"Book an appointment":"احجز موعدك"} ↙</a>}
      </div>
      <div className={styles.mastheadMarquee} aria-hidden="true"><span>{(english?displaySalonNameEn:displaySalonNameAr)+" ✳ "+(english?"BOOK · SHINE · RETURN":"احجز · تألق · عد إلينا")+" ✳ "}</span><span>{(english?displaySalonNameEn:displaySalonNameAr)+" ✳ "+(english?"BOOK · SHINE · RETURN":"احجز · تألق · عد إلينا")+" ✳ "}</span></div>
    </section>}
    <header className={styles.header}>
      <a className={styles.brand} href="#home" aria-label={displaySalonNameAr}>{logoUrl ? <span className={styles.brandLogo}><img src={logoUrl} alt={english ? displaySalonNameEn : displaySalonNameAr} width={320} height={120} loading="eager" decoding="async" /></span> : <span className={styles.brandMark}>✳</span>}<span><strong>{english ? (displaySalonNameEn) : displaySalonNameAr}</strong><small>{displaySalonNameEn || "SALON EXPERIENCE"}</small></span></a>
      <nav aria-label={english ? "Main navigation" : "التنقل الرئيسي"}><a href="#services">{english ? "Services" : "الخدمات"}</a><a href="#booking">{english ? "Booking" : "الحجز"}</a>{portfolio.length>0 && <a href="#work">{english ? "Our work" : "أعمالنا"}</a>}<a href="#hours">{english ? "Visit us" : "معلومات الزيارة"}</a></nav><button type="button" className={styles.languageToggle} onClick={toggleLanguage} lang={english?"ar":"en"} aria-label={english?"Switch to Arabic":"التبديل إلى الإنجليزية"}>{english ? "العربية" : "English"}</button>
      <div className={styles.shareWrap}>
        <button type="button" className={styles.shareButton} aria-expanded={qrOpen} aria-controls="salon-qr-panel"
          onMouseEnter={preloadQrPanel} onFocus={preloadQrPanel}
          onClick={() => setQrOpen(value => !value)}>{english ? "Share this page ↗" : "مشاركة الصفحة ↗"}</button>
        {qrOpen && <SalonQrPanel slug={salon.slug} salonName={english ? displaySalonNameEn : displaySalonNameAr} templateName={english ? "Salon website" : "موقع الصالون"} publicOrigin={publicOrigin} english={english} />}
      </div>
    </header>
    <section className={styles.hero} id="home">
      <div className={styles.heroCopy}><p className={styles.eyebrow}>{english ? "YOUR GROOMING RITUAL" : "مساحتك للعناية والتجديد"}</p><h1>{english ? (displayTaglineEn || "Good grooming. Thoughtful details.") : (displayTaglineAr || "تفاصيل صغيرة، تجربة مختلفة.")}</h1>{!english && activeTemplate === "atelier" && displayPhone && <a className={styles.atelierPhone} href={"tel:"+displayPhone}>☎ {displayPhone}</a>}<p className={styles.description}>{english ? (displayDescriptionEn || "A considered grooming experience built around precision, comfort and personal style.") : (displayDescriptionAr || (ctas.canBook ? "أهلًا بك في "+displaySalonNameAr+". اكتشف خدماتنا واختر ما يناسبك، وتواصل معنا لتنسيق موعدك." : "أهلًا بك في "+displaySalonNameAr+"."))}</p>
        <div className={styles.heroActions}>{ctas.bookTarget && <a className={styles.primaryButton} href={ctas.bookTarget === "booking" ? "#booking" : waHref(english ? "Hello, I would like to book an appointment at "+displaySalonNameEn : "مرحبًا، أرغب في حجز موعد لدى "+displaySalonNameAr)} target={ctas.bookTarget === "whatsapp" ? "_blank" : undefined} rel={ctas.bookTarget === "whatsapp" ? "noreferrer" : undefined}>{english ? "Book an appointment" : "احجز موعدك"} ↙</a>}{wa && <a className={styles.secondaryButton} href={waHref(english ? "Hello, I would like to book an appointment at "+(displaySalonNameEn) : "مرحبًا، أرغب في حجز موعد لدى "+displaySalonNameAr)} target="_blank" rel="noopener noreferrer">{english ? "Book on WhatsApp" : "احجز عبر واتساب"} ↗</a>}{ctas.showExploreServices && <a className={styles.secondaryButton} href="#services">{english ? "Explore services" : "تصفّح الخدمات"}</a>}</div>
        <div className={styles.quickFacts}>{location && <span>⌖ {location}</span>}{displayPhone && (english || activeTemplate !== "atelier") && <a href={"tel:"+displayPhone}>{english ? "" : "☎ "}{displayPhone}</a>}</div>
      </div>
      <div className={styles.heroVisual}>{heroVideoUrl?<video className={styles.heroImage} src={heroVideoUrl || undefined} poster={hero || undefined} preload="metadata" muted loop playsInline ref={(el)=>{if(!el)return;const saveData=(navigator as any).connection?.saveData===true;const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;if(!saveData&&!reduced){el.autoplay=true;void el.play().catch(()=>{});}else{el.autoplay=false;el.pause();}}} aria-label={english?(heroVideoAltEn||"Hero video"):(heroVideoAltAr||"فيديو الواجهة الرئيسية")} />:hero?<SalonImage className={styles.heroImage} src={hero} alt={english ? (heroAltEn || displaySalonNameEn) : (heroAltAr || displaySalonNameAr)} fetchPriority="high" loading="eager" width={1600} height={1200} />:<div className={styles.artCard}><span className={styles.artNumber}>{english ? displaySalonNameEn : displaySalonNameAr}</span><span className={styles.artGlyph} aria-hidden="true">✳</span><strong>{ctas.canBook ? (english ? "Book your visit" : "احجز زيارتك") : (english ? "Welcome" : "أهلاً بك")}</strong><small>{services.length ? (english ? "Services, team and opening hours on this page" : "الخدمات والفريق وساعات العمل في هذه الصفحة") : (english ? "The salon's official page" : "صفحة الصالون الرسمية")}</small></div>}<div className={styles.visualCaption}><span>{english ? "A space designed around you" : "مساحة مصممة حولك"}</span></div></div>
    </section>
    {activeTemplate==="majlis" && <section className={styles.majlisRitual} aria-label={english ? "The visit, in three stages" : "الزيارة في ثلاث مراحل"}><div className={styles.majlisRitualHead}><h2>{english ? "The visit, in three stages." : "الزيارة، في ثلاث مراحل."}</h2><p>{english ? "A short consultation first, the craft itself, then the finishing touch — and how to keep it at home." : "استشارة قصيرة أولاً، ثم الحرفة نفسها، ثم اللمسة الأخيرة وكيف تحافظ عليها في البيت."}</p></div><div className={styles.majlisRitualGrid}>{(english ? [["01","Consultation","We listen first: your hair, your routine, and what suits your week."],["02","The craft","Unhurried, precise work — the time on the menu is the time we keep."],["03","The finish","The final touch, plus simple guidance to keep the result at home."]] : [["٠١","الاستشارة","نسمع أولاً: شعرك وروتينك وما يناسب أسبوعك."],["٠٢","الحرفة","عمل هادئ ودقيق — الوقت في القائمة هو الوقت الذي نلتزم به."],["٠٣","اللمسة الأخيرة","الإنهاء المتقن، وإرشاد بسيط للحفاظ على النتيجة في البيت."]]).map(([n,t,d])=><div className={styles.majlisStep} key={n}><b aria-hidden="true">{n}</b><h3>{t}</h3><p>{d}</p></div>)}</div></section>}
    <section className={styles.section} id="services"><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{english ? "THE SERVICE MENU" : "قائمة الخدمات"}</p><h2>{english ? "Choose your next ritual." : "اختر تجربتك القادمة."}</h2></div><p>{english ? "Thoughtful services, clear starting prices and time estimates." : "خدمات واضحة، أسعار معلنة، ووقت تعرفه قبل أن تبدأ."}</p></div>
      {displayServices.length ? <div className={styles.services}>{displayServices.map((service:any,index:number)=>{const label=english?(service.name_en || service.name_ar):service.name_ar;const description=english?(service.description_en || service.description_ar):service.description_ar;const price=Number(service.price_sar)>0?money(Number(service.price_sar),salon.currency_code,english):(english?"Ask for price":"تواصل لمعرفة السعر");const image=service.image_url;return <article className={styles.service} key={service.id}>{image ? <div className={styles.serviceImage}><SalonImage src={image} alt={label} loading="lazy" width={800} height={600} /></div> : <div className={styles.serviceImage+" "+styles.serviceArt} aria-hidden="true"><span>{label.trim().charAt(0)}</span><small>{english?"Salon atmosphere":"أجواء الصالون"}</small></div>}<span className={styles.serviceIndex}>{fmtPublicIndex(index+1,english ? "en" : "ar")}</span><div className={styles.serviceInfo}><h3>{label}{featuredIds.includes(service.id) && <span className={styles.featuredBadge}>{english?"Featured":"مختارة"}</span>}</h3>{description && <p>{description}</p>}<span>◷ {fmtPublicNum(service.duration_minutes,english ? "en" : "ar")} {english?"min":"دقيقة"}</span></div><strong className={styles.price}>{price}</strong><div className={styles.serviceActions}><a className={styles.serviceAction} href={bookingHref(service.id)} onClick={(e)=>chooseService(e,service.id)} onMouseEnter={preloadBookingForm} onFocus={preloadBookingForm} aria-label={(english?"Book service ":"حجز خدمة ")+label}>{english?"Book this service":"احجز الخدمة"} ↗</a></div></article>})}</div> : <p className={styles.empty}>{emptyStateMessage("services", english, ctas.hasContact)}</p>}
      {displayPackages.map((groomPackage:any)=>{const label=english?(groomPackage.name_en || groomPackage.name_ar):groomPackage.name_ar;const description=english?(groomPackage.description_en || groomPackage.description_ar):groomPackage.description_ar;const image=groomPackage.image_url;return <article className={styles.groomPackage} key={groomPackage.id}>{image && <div className={styles.groomImage}><SalonImage src={image} alt={label} loading="lazy" width={800} height={600}/></div>}<div className={styles.groomCopy}><p className={styles.eyebrow}>{english?"PACKAGE":"باقة"}</p><h3>{label}</h3>{description && <p>{description}</p>}<div className={styles.groomMeta}><span>◷ {fmtPublicNum(groomPackage.duration_minutes,english ? "en" : "ar")} {english?"min":"دقيقة"}</span><strong>{Number(groomPackage.price_sar)>0?money(Number(groomPackage.price_sar),salon.currency_code,english):(english?"Ask for price":"تواصل لمعرفة السعر")}</strong></div><div className={styles.serviceActions}><a className={styles.serviceAction} href={bookingHref(groomPackage.id)} onClick={(e)=>chooseService(e,groomPackage.id)} onMouseEnter={preloadBookingForm} onFocus={preloadBookingForm}>{english?"Book this service":"احجز الخدمة"} ↗</a></div></div></article>})}
    </section>
    {isDemo && <div style={{paddingInline:"clamp(18px,8vw,120px)"}}><span className={styles.demoBadgeInline} role="note">{english ? "Demo salon — illustrative photos, not a real business" : "صالون تجريبي — صور توضيحية، وليس نشاطاً حقيقياً"}</span></div>}
    {bookingOpen
      ? <PublicBookingForm slug={salon.slug} services={bookingServices} barbers={barbers} timezone={salon.timezone} language={english ? "en" : "ar"} hasContact={ctas.hasContact} salonName={english ? displaySalonNameEn : displaySalonNameAr} currency={salon.currency_code} cancelNoticeHours={policy.cancel_notice_hours} rescheduleNoticeHours={policy.reschedule_notice_hours} deposit={deposit} selectedServiceId={selectedServiceId} onServiceChange={setSelectedServiceId} />
      : <section className={styles.section} id="booking"><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{english ? "BOOKING" : "الحجز"}</p><h2>{english ? "Online booking is temporarily paused." : "الحجز الإلكتروني متوقف مؤقتاً."}</h2></div><p>{english ? "This salon is not taking online bookings right now. Please contact the salon directly to arrange your appointment — we look forward to welcoming you." : "هذا الصالون لا يستقبل الحجوزات الإلكترونية حالياً. تواصل مع الصالون مباشرة لتنسيق موعدك — يسعدنا خدمتك."}</p></div></section>}
    <section className={styles.teamSection} id="team"><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{english ? "THE PEOPLE BEHIND THE CRAFT" : "الأشخاص وراء التجربة"}</p><h2>{english ? "Meet the team." : "تعرف على فريقنا."}</h2></div><p>{english ? "Care, craft and attention to detail in every visit." : "خبرة واهتمام بالتفاصيل في كل زيارة."}</p></div>{displayBarbers.length ? <div className={styles.teamGrid}>{displayBarbers.map((b:any)=>{const image=b.image_url;return <article className={styles.person} key={b.id}><div className={styles.personImage}>{image ? <SalonImage src={image} alt={english ? (b.display_name_en||b.display_name) : b.display_name} loading="lazy" width={800} height={800} /> : <span aria-hidden="true">{(english?(b.display_name_en||b.display_name):b.display_name).trim().charAt(0)}</span>}</div><h3>{english?(b.display_name_en||b.display_name):b.display_name}</h3>{(english?b.title_en||b.title_ar:b.title_ar)&&<p className={styles.personTitle}>{english?b.title_en||b.title_ar:b.title_ar}</p>}{(english?b.bio_en||b.bio_ar:b.bio_ar)&&<p>{english?b.bio_en||b.bio_ar:b.bio_ar}</p>}{(english?b.specialties_en||b.specialties_ar:b.specialties_ar)&&<p className={styles.personSpecialties}><strong>{english?"Specialties":"التخصصات"}: </strong>{english?b.specialties_en||b.specialties_ar:b.specialties_ar}</p>}{(english?b.availability_en||b.availability_ar:b.availability_ar)&&<p>{english?"Availability":"التوفر"}: {english?b.availability_en||b.availability_ar:b.availability_ar}</p>}{b.booking_url&&/^https:\/\//i.test(b.booking_url)&&<a className={styles.serviceAction} href={b.booking_url} target="_blank" rel="noopener noreferrer">{english?"Book with this barber":"احجز مع الحلاق"} ↗</a>}</article>})}</div> : <p className={styles.empty}>{english?"Team profiles will be published here soon.":"ستُنشر ملفات الفريق هنا قريباً."}</p>}</section>
    {portfolio.length>0 && <section className={styles.gallerySection} id="work"><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{english?"THE PORTFOLIO":"معرض العناية والتصفيف"}</p><h2>{english?"Our work, in detail.":"أعمالنا، بتفاصيلها."}</h2></div>{isDemo && <span className={styles.demoBadgeInline} role="note">{english ? "Demo salon — illustrative photos" : "صالون تجريبي — صور توضيحية"}</span>}<p>{english?"A portfolio of fades, classic cuts, beard work and polished occasion looks.":"نماذج من التدرّجات والقصات الكلاسيكية وتهذيب اللحية والإطلالات المميزة."}</p></div><div className={styles.workGallery}>{portfolio.map((image:any,index:number)=><figure className={styles.workItem} key={image.src}><SalonImage src={image.src} alt={english?image.alt_en:image.alt_ar} loading="lazy" width={960} height={1200} style={{aspectRatio:"4 / 5",objectFit:"cover"}}/><figcaption><span>{english?image.category_en:image.category_ar}</span><span>{fmtPublicIndex(index+1,english ? "en" : "ar")}</span></figcaption></figure>)}</div></section>}
    <section className={styles.section}><PublicReviews lang={english ? "en" : "ar"} data={reviews} variant={activeTemplate==="majlis" ? "majlis" : undefined} /></section>
    <section className={styles.infoSection} id="hours"><div className={styles.infoIntro}><p className={styles.eyebrow}>{english ? "PLAN YOUR VISIT" : "خطوتك التالية"}</p><h2>{english ? "Your next visit, made easy." : "نرتب زيارتك بكل سهولة."}</h2><p>{ctas.hasContact ? (english ? "Ask us about a service or arrange your next appointment." : "تواصل معنا للاستفسار عن الخدمة المناسبة أو لتنسيق موعدك القادم.") : (english ? "Visit details will appear here once published." : "ستظهر تفاصيل الزيارة هنا فور نشرها.")}</p>{wa && <a className={styles.primaryButton} target="_blank" rel="noopener noreferrer" href={waHref(english ? "Hello, I would like to ask about your salon services." : "مرحبًا، أرغب في الاستفسار عن "+displaySalonNameAr)}>{english ? "Chat on WhatsApp" : "تواصل عبر واتساب"} ↗</a>}</div>
      <div className={styles.hoursCard}><h3>{english ? "Opening hours" : "أوقات العمل"}</h3>{shownHours.length ? shownHours.map((day:any)=><div className={styles.hoursRow} key={day.weekday}><span>{"display_day" in day ? day.display_day : (english?["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][day.weekday]:weekdays[day.weekday])}</span><strong>{"display_hours" in day ? day.display_hours : (day.is_closed ? (english?"Closed":"مغلق") : time(day.opens_at,english)+" — "+time(day.closes_at,english))}</strong></div>) : <p className={styles.empty}>{emptyStateMessage("hours", english, ctas.hasContact)}</p>}{(location || mapHref) && <p className={styles.location}>⌖ {location}{mapHref && <> — <a href={mapHref} target="_blank" rel="noopener noreferrer">{english ? "Directions" : "الاتجاهات"} ↗</a></>}</p>}{socialLinks.length>0 && <div className={styles.socialLinks} aria-label="روابط التواصل الاجتماعي">{socialLinks.map((link:any)=><a key={link.label} href={link.href} target="_blank" rel="noopener noreferrer">{link.label} ↗</a>)}</div>}</div></section>
    {(locationPhotoUrl || location || mapHref) && <section className={styles.locationFeature}>{locationPhotoUrl && <div className={styles.locationPhoto}><SalonImage src={locationPhotoUrl} alt={english?(locationAltEn || displaySalonNameEn):(locationAltAr || displaySalonNameAr)} loading="lazy" width={1200} height={900}/></div>}<div className={styles.locationFeatureCopy}><p className={styles.eyebrow}>{english?"FIND YOUR WAY":"موقعنا"}</p><h2>{english?"A place for your next reset.":"مساحة تستحق زيارتك القادمة."}</h2><p>{location || (english ? "Get directions from your current location." : "احصل على الاتجاهات من موقعك الحالي إلى الصالون.")}</p><div className={styles.heroActions}>{mapHref&&<a className={styles.primaryButton} href={mapHref} target="_blank" rel="noopener noreferrer">⌖ {english?"Directions":"الاتجاهات"} ↗</a>}{displayPhone&&<a className={styles.secondaryButton} href={"tel:"+displayPhone}>{english?"Call the salon":"اتصل بالصالون"} ↗</a>}{wa&&<a className={styles.secondaryButton} href={waHref(english?"Hello, I would like to book an appointment.":"مرحبًا، أرغب في حجز موعد.")} target="_blank" rel="noopener noreferrer">{english?"WhatsApp":"واتساب"} ↗</a>}</div></div></section>}
    <footer className={styles.footer}><a className={styles.footerBrand} href="#home">{english ? displaySalonNameEn : displaySalonNameAr} <span>✳</span></a>{socialLinks.length>0 && <nav className={styles.footerSocials} aria-label={english ? "Social links" : "روابط التواصل"}>{socialLinks.map((link:any)=><a key={link.label} href={link.href} target="_blank" rel="noopener noreferrer">{link.label}</a>)}</nav>}<span>{english ? displaySalonNameEn + " · A salon experience by Menuun" : displaySalonNameAr + " · تجربة صالون عبر Menuun"}</span><nav className={styles.footerSocials} aria-label={english ? "Legal and support" : "القانوني والدعم"}>{LEGAL_LINKS.map((link:any)=><a key={link.href} href={english ? link.href+"?lang=en" : link.href}>{english ? link.en : link.ar}</a>)}<a href={supportWhatsAppUrl(supportMessage(english ? "en" : "ar"))} target="_blank" rel="noopener noreferrer">{english ? "Menuun support" : "دعم Menuun"} <bdi dir="ltr">{SUPPORT_WHATSAPP_DISPLAY}</bdi></a></nav><span>{english ? SUPPORT_HOURS.en : SUPPORT_HOURS.ar}</span><a href="#home">{english ? "Back to top" : "العودة للأعلى"} ↑</a></footer>
    {ctas.bookTarget
      ? <MobileBookingBar slug={salon.slug} language={english ? "en" : "ar"} salonName={english ? displaySalonNameEn : displaySalonNameAr} barSubtext={location || (english ? "Book your visit" : "احجز زيارتك")} bookHref={ctas.bookTarget === "booking" ? "#booking" : waHref(english ? "Hello, I would like to book an appointment at "+displaySalonNameEn : "مرحبًا، أرغب في حجز موعد لدى "+displaySalonNameAr)} bookLabel={english ? "Book" : "احجز موعدك"} bookExternal={ctas.bookTarget === "whatsapp"} />
      : <SalonAiAssistant slug={salon.slug} language={english ? "en" : "ar"} />}
  </main></>;
}
