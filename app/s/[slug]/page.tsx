import type { Metadata } from "next";
import { cache, type CSSProperties } from "react";
import { notFound, permanentRedirect } from "next/navigation";
import { cookies } from "next/headers";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import styles from "./public-salon.module.css";
import SalonQrShare from "./qr-share";
import { getMenuunPublicOrigin } from "@/lib/public-origin";
import PublicBookingForm from "./booking-form";
import SalonAiAssistant from "./ai-assistant";
import MajlisFloatingBar from "./majlis-bar";
import { fmtPublicClock, fmtPublicIndex, fmtPublicMoney, fmtPublicNum } from "@/lib/public-numbers.mjs";
import SalonImage from "./salon-image";
import LocaleCookieSync from "./locale-cookie-sync";
import { PublicReviews } from "@/app/owner/batch8/reviews";
import { resolveSalonBrandNames } from "./salon-branding";
import { resolveMediaUrls } from "@/lib/media-url.mjs";
import { emptyStateMessage, resolvePublicSalonCtas } from "@/lib/public-salon-cta.mjs";
import { buildDirections } from "@/lib/maps.mjs";
import {
  LEGAL_LINKS, SUPPORT_HOURS, SUPPORT_WHATSAPP_DISPLAY,
  supportMessage, supportWhatsAppUrl,
} from "@/lib/support.mjs";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type Salon = { id:string; slug:string; name_ar:string; name_en:string|null; tagline_ar:string|null; tagline_en?:string|null; description_ar:string|null; description_en?:string|null; address_en?:string|null; logo_url:string|null; phone:string|null; whatsapp:string|null; address_ar:string|null; city:string|null; timezone:string; currency_code:string; primary_color:string; accent_color:string; template_key:string; hero_mode?:string; instagram_url:string|null; tiktok_url:string|null; snapchat_url:string|null; facebook_url:string|null; google_maps_url:string|null; website_url:string|null; x_url?:string|null; youtube_url?:string|null; latitude?:number|string|null; longitude?:number|string|null };
type Service = { id:string; name_ar:string; name_en?:string|null; description_ar:string|null; description_en?:string|null; price_sar:number; duration_minutes:number; sort_order:number; image_url:string|null };
type Barber = { id:string; display_name:string; display_name_en?:string|null; title_ar?:string|null; title_en?:string|null; bio_ar:string|null; bio_en?:string|null; specialties_ar?:string|null; specialties_en?:string|null; availability_ar?:string|null; availability_en?:string|null; booking_url?:string|null; image_url:string|null; sort_order:number };
type Hours = { weekday:number; opens_at:string|null; closes_at:string|null; is_closed:boolean };
type Media = { id:string; kind:string; public_url:string|null; alt_ar:string|null; alt_en?:string|null; sort_order:number };
const weekdays = ["الأحد","الإثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"];
const money = (value:number,currency:string,english:boolean) => fmtPublicMoney(value,currency,english ? "en" : "ar");
const time = (value:string|null,english:boolean) => value ? fmtPublicClock(value,english ? "en" : "ar") : "—";
const isUnfinishedCopy = (value:string|null|undefined) => /صورة\s*(إرشادية|استرشادية)|يرجى استبدالها|ملف تجريبي|بيانات تجريبية|بانتظار الإعداد|أضف (اسم|خدمات|السعر)|نموذج استرشادي|placeholder|demo|add (your|a) (barber|service|photo)/i.test(value || "");
const getSalon = cache(async (slug:string) => {
  const db = await createSupabaseServerClient();
  const legacySalonColumns = "id,slug,name_ar,name_en,tagline_ar,tagline_en,description_ar,description_en,logo_url,phone,whatsapp,address_ar,address_en,city,timezone,currency_code,primary_color,accent_color,is_active,is_published";
  let salon:any,error:any;
  ({data:salon,error}=await db.from("salons").select(legacySalonColumns+",template_key,hero_mode,instagram_url,tiktok_url,snapchat_url,facebook_url,google_maps_url,website_url,x_url,youtube_url").eq("slug",slug).eq("is_active",true).eq("is_published",true).maybeSingle());
  if (error && /template_key|instagram_url|tiktok_url|snapchat_url|facebook_url|google_maps_url|website_url|x_url|youtube_url|tagline_en|description_en|address_en|hero_mode/.test(error.message||"")) {
    const hasTemplateColumn = !/template_key/.test(error.message||"");
    const select = legacySalonColumns + (hasTemplateColumn ? ",template_key" : "");
    const fallback = await db.from("salons").select(select).eq("slug",slug).eq("is_active",true).eq("is_published",true).maybeSingle();
    const fallbackRow = fallback.data as any;
    salon = fallbackRow ? { ...fallbackRow, template_key: fallbackRow.template_key || "atelier", hero_mode:"image", instagram_url:null, tiktok_url:null, snapchat_url:null, facebook_url:null, google_maps_url:null, website_url:null, x_url:null, youtube_url:null, tagline_en:null, description_en:null, address_en:null } : null;
    error = fallback.error;
  }
  if (error || !salon) return null;
  // Coordinates arrive with their own migration; a missing column/grant
  // just means directions fall back to the Maps link / text address.
  try {
    const coordsRes = await db.from("salons").select("latitude,longitude").eq("id", salon.id).maybeSingle();
    salon.latitude = coordsRes.error ? null : coordsRes.data?.latitude ?? null;
    salon.longitude = coordsRes.error ? null : coordsRes.data?.longitude ?? null;
  } catch { salon.latitude = null; salon.longitude = null; }
  let sr:any = await db.from("services").select("id,name_ar,name_en,description_ar,description_en,price_sar,duration_minutes,sort_order,image_url").eq("salon_id",salon.id).eq("is_active",true).order("sort_order");
  if (sr.error && /image_url/.test(sr.error.message||"")) {
    sr = await db.from("services").select("id,name_ar,name_en,description_ar,description_en,price_sar,duration_minutes,sort_order").eq("salon_id",salon.id).eq("is_active",true).order("sort_order");
    sr.data = (sr.data || []).map((service:any)=>({...service,image_url:null}));
  }
  const [br,hr,mr] = await Promise.all([
    db.from("barbers").select("id,display_name,display_name_en,title_ar,title_en,bio_ar,bio_en,specialties_ar,specialties_en,availability_ar,availability_en,booking_url,image_url,sort_order").eq("salon_id",salon.id).eq("is_active",true).order("sort_order"),
    db.from("business_hours").select("weekday,opens_at,closes_at,is_closed").eq("salon_id",salon.id).order("weekday"),
    db.from("media_assets").select("id,kind,public_url,alt_ar,alt_en,sort_order").eq("salon_id",salon.id).eq("is_public",true).eq("is_active",true).order("sort_order")
  ]);
  if (sr.error || br.error || hr.error || mr.error) return null;
  // Featured services, booking policy/state and verified reviews in
  // ONE parallel round-trip (H1: these used to be sequential awaits).
  // Each degrades honestly if its migration has not landed yet.
  const [featuredRes, bookingRes, policyRes, reviewsRes, depositRes] = await Promise.allSettled([
    db.from("salon_featured_services").select("service_id,position").eq("salon_id",salon.id).order("position"),
    db.rpc("get_public_salon_booking_state", { p_salon_slug: slug }),
    db.rpc("get_public_salon_policy", { p_salon_slug: slug }),
    db.rpc("get_public_salon_reviews", { p_slug: slug, p_limit: 20, p_offset: 0 }),
    db.rpc("get_public_salon_deposit", { p_salon_slug: slug }),
  ]);
  let featuredIds: string[] = [];
  if (featuredRes.status === "fulfilled" && !featuredRes.value.error && featuredRes.value.data) {
    featuredIds = featuredRes.value.data.map((row:any)=>row.service_id);
  }
  let policy: { cancel_notice_hours: number | null; reschedule_notice_hours: number | null } =
    { cancel_notice_hours: null, reschedule_notice_hours: null };
  if (policyRes.status === "fulfilled" && !policyRes.value.error && policyRes.value.data && typeof policyRes.value.data === "object") {
    const row = policyRes.value.data as Record<string, unknown>;
    policy = {
      cancel_notice_hours: typeof row.cancel_notice_hours === "number" ? row.cancel_notice_hours : null,
      reschedule_notice_hours: typeof row.reschedule_notice_hours === "number" ? row.reschedule_notice_hours : null,
    };
  }
  let bookingOpen = true;
  if (bookingRes.status === "fulfilled" && !bookingRes.value.error && bookingRes.value.data && typeof bookingRes.value.data === "object") {
    bookingOpen = (bookingRes.value.data as Record<string, unknown>).booking_open === true;
  }
  let deposit: { enabled: boolean; amountSar: number; holdHours: number; instructions: string } | null = null;
  if (depositRes.status === "fulfilled" && !depositRes.value.error && depositRes.value.data && typeof depositRes.value.data === "object") {
    const row = depositRes.value.data as Record<string, unknown>;
    if (row.enabled === true && typeof row.amount_sar === "number" && row.amount_sar > 0) {
      deposit = {
        enabled: true,
        amountSar: row.amount_sar,
        holdHours: typeof row.hold_hours === "number" ? row.hold_hours : 2,
        instructions: typeof row.instructions === "string" ? row.instructions : "",
      };
    }
  }
  const reviews = reviewsRes.status === "fulfilled" && !reviewsRes.value.error
    ? (reviewsRes.value.data as Record<string, unknown> | null) : null;
  const allServices = (sr.data||[]) as Service[];
  const featuredSet = new Set(featuredIds);
  const featured = featuredIds.map(id=>allServices.find(x=>x.id===id)).filter((x):x is Service=>Boolean(x));
  const rest = allServices.filter(x=>!featuredSet.has(x.id));
  return {salon:salon as Salon,services:[...featured,...rest],featuredIds:featured.map(x=>x.id),barbers:(br.data||[]) as Barber[],hours:(hr.data||[]) as Hours[],media:(mr.data||[]) as Media[],policy,bookingOpen,reviews,deposit};
});

export async function generateMetadata({params,searchParams}:{params:Promise<{slug:string}>;searchParams:Promise<{lang?:string;template?:string}>}):Promise<Metadata> {
  const [{slug},search,cookieStore] = await Promise.all([params,searchParams,cookies()]);
  const result = await getSalon(slug);
  if (!result) return {title:"الصفحة غير متاحة",robots:{index:false,follow:false}};
  const metadataNames = resolveSalonBrandNames(result.salon);
  const locale = search.lang === "en" || (!search.lang && cookieStore.get("menuun-locale")?.value === "en") ? "en" : "ar";
  const salonName = locale === "en" ? metadataNames.nameEn : metadataNames.nameAr;
  const title = salonName;
  const rawDescription = result.salon.description_ar;
  const topServices = result.services.slice(0, 3).map(service => service.name_ar).filter(Boolean);
  const neutralDescription = [`خدمات ${salonName}`, result.salon.city ? `في ${result.salon.city}` : null, topServices.length ? `تشمل ${topServices.join("، ")}` : "للعناية الشخصية والحجز والتواصل"].filter(Boolean).join("، ") + ".";
  const description = isUnfinishedCopy(rawDescription) || !rawDescription?.trim() ? neutralDescription : rawDescription.trim();
  const canonical = getMenuunPublicOrigin()+"/s/"+result.salon.slug;
  return {title,description,alternates:{canonical},openGraph:{type:"website",title,description,url:canonical},robots:{index:true,follow:true}};
}

export default async function PublicSalonPage({params,searchParams}:{params:Promise<{slug:string}>;searchParams:Promise<{lang?:string;template?:string}>}) {
  const [{slug},search,cookieStore] = await Promise.all([params,searchParams,cookies()]);
  const english = search?.lang === "en" || (!search?.lang && cookieStore.get("menuun-locale")?.value === "en");
  const result = await getSalon(slug);
  if (!result) {
    // Old slug after a rename (batch 2): permanent redirect so printed QR
    // codes keep working. Separate query; missing table = plain 404.
    try {
      const redirectDb = await createSupabaseServerClient();
      const { data: redirectRow } = await redirectDb.from("salon_slug_redirects").select("salon_id").eq("old_slug", slug).maybeSingle();
      if (redirectRow?.salon_id) {
        const { data: target } = await redirectDb.from("salons").select("slug").eq("id", redirectRow.salon_id).eq("is_active", true).eq("is_published", true).maybeSingle();
        if (target?.slug && target.slug !== slug) permanentRedirect("/s/" + target.slug + (search?.lang === "en" ? "?lang=en" : ""));
      }
    } catch (e:any) { if (e?.digest?.startsWith?.("NEXT_REDIRECT")) throw e; }
    notFound();
  }
  const {salon,services,barbers,hours,media,featuredIds,policy,bookingOpen,reviews} = result;
  const requestedTemplate = search?.template;
  let previewTemplate: string | undefined;
  if (requestedTemplate && ["atelier","oasis","rose","majlis"].includes(requestedTemplate)) {
    const authDb = await createSupabaseServerClient();
    const { data: authData, error: authError } = await authDb.auth.getClaims();
    const userId = !authError && typeof authData?.claims?.sub === "string" ? authData.claims.sub : null;
    if (userId) {
      const { data: membership } = await authDb.from("salon_members")
        .select("salon_id")
        .eq("salon_id", salon.id)
        .eq("user_id", userId)
        .eq("is_active", true)
        .maybeSingle();
      if (membership) previewTemplate = requestedTemplate;
    }
  }
  const activeTemplate = previewTemplate || salon.template_key || "atelier";
  // Zero invented content: everything below comes from the salon's own rows.
  // Empty sections render as honest empty states or are omitted entirely.
  const { nameAr: displaySalonNameAr, nameEn: displaySalonNameEn } = resolveSalonBrandNames(salon);
  const displayTaglineAr = isUnfinishedCopy(salon.tagline_ar) ? null : salon.tagline_ar;
  const displayTaglineEn = isUnfinishedCopy(salon.tagline_en) ? null : salon.tagline_en;
  const displayDescriptionEn = isUnfinishedCopy(salon.description_en) ? null : salon.description_en;
  const displayDescriptionAr = isUnfinishedCopy(salon.description_ar) ? null : salon.description_ar;
  const displayPhone = salon.phone;
  const displayWhatsapp = salon.whatsapp || salon.phone || "";
  const rawWa = displayWhatsapp.replace(/[٠-٩۰-۹]/g,(c:string)=>String(c.charCodeAt(0)>0x6f0?c.charCodeAt(0)-0x6f0:c.charCodeAt(0)-0x660)).replace(/[^0-9]/g,"");
  const wa = rawWa.startsWith("00") ? rawWa.slice(2) : rawWa.startsWith("0") ? "966"+rawWa.slice(1) : /^[5][0-9]{8}$/.test(rawWa) ? "966"+rawWa : rawWa;
  const ctas = resolvePublicSalonCtas({ serviceCount: services.length, hasWhatsapp: Boolean(wa), hasPhone: Boolean(displayPhone) });
  const location = [salon.address_ar,salon.city].filter(Boolean).join("، ");
  // Directions from the visitor's current location: the official Maps
  // URLs format with `origin` omitted (device location), destination =
  // stored coordinates, else coordinates from the Maps link, else the
  // text address. See lib/maps.mjs.
  const directions = buildDirections({
    latitude: salon.latitude, longitude: salon.longitude,
    address: location || null, googleMapsUrl: salon.google_maps_url,
  });
  const mapHref = directions?.href || null;
  const bookingHref = (serviceId?:string) => { const params = new URLSearchParams(); if (previewTemplate) params.set("template", previewTemplate); if (english) params.set("lang", "en"); if (serviceId) params.set("service", serviceId); return (params.size ? "?"+params.toString() : "")+"#booking"; };
  const socialLinks = [
    { label:"Instagram", href:salon.instagram_url },
    { label:"TikTok", href:salon.tiktok_url },
    { label:"Snapchat", href:salon.snapchat_url },
    { label:"Facebook", href:salon.facebook_url },
    { label:"X", href:salon.x_url },
    { label:"YouTube", href:salon.youtube_url },
    { label:english ? "Website" : "الموقع الإلكتروني", href:salon.website_url }
  ].filter((item):item is {label:string;href:string} => Boolean(item.href && /^https:\/\//i.test(item.href)));
  const cleanService = (service:Service):Service => ({ ...service, name_ar: isUnfinishedCopy(service.name_ar) ? "خدمة العناية" : service.name_ar, description_ar: isUnfinishedCopy(service.description_ar) ? null : service.description_ar });
  const packageServices = services.filter(service => /باقة|package/i.test(service.name_ar) || /package/i.test(service.name_en || ""));
  const packageIds = new Set(packageServices.map(service => service.id));
  const displayServices:Service[] = services.filter(service => !packageIds.has(service.id)).map(cleanService);
  const displayPackages = packageServices.map(service => cleanService(service));
  const displayBarbers:Barber[] = barbers
    .filter(barber => !isUnfinishedCopy(barber.display_name))
    .map(barber => ({ ...barber, bio_ar: isUnfinishedCopy(barber.bio_ar) ? null : barber.bio_ar }));
  const gallery = media.filter(x=>x.kind==="gallery" && x.public_url);
  const heroImage = media.find(x=>x.kind==="hero_poster" && x.public_url) || null;
  const heroVideo = salon.hero_mode === "video" ? media.find(x=>x.kind==="hero_video" && x.public_url) || null : null;
  const locationPhoto = media.find(x=>x.kind==="location_image" && x.public_url) || null;
  const bookingServices = services.map(service=>{const clean=cleanService(service);return {...clean,name_en:clean.name_en || undefined};});
  const waHref = (message:string) => "https://wa.me/"+wa+"?text="+encodeURIComponent(message);
  const portfolio = gallery.map(image=>({src:image.public_url!,alt_ar:image.alt_ar || "من أعمال الصالون",alt_en:image.alt_en || "From the salon portfolio",category_ar:"من أعمالنا",category_en:"Our work"}));
  const shownHours = hours.length ? hours.map(h=>({...h,display_day:(english?["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"]:["الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"])[h.weekday] || "",display_hours:h.is_closed?(english?"Closed":"مغلق"):(fmtPublicClock(h.opens_at,english ? "en" : "ar")+"–"+fmtPublicClock(h.closes_at,english ? "en" : "ar"))})) : hours;
  // Media buckets are private since batch 1: exchange stored references for
  // short-lived signed URLs (denied by storage RLS once unpublished). If
  // signing is unavailable (migration not applied yet), stored URLs are used.
  const mediaDb = await createSupabaseServerClient();
  const storedUrls = [salon.logo_url, heroImage?.public_url, heroVideo?.public_url, locationPhoto?.public_url,
    ...displayServices.map(x=>x.image_url), ...displayPackages.map(x=>x.image_url),
    ...displayBarbers.map(x=>x.image_url), ...portfolio.map(x=>x.src)].filter((x):x is string => Boolean(x));
  const resolvedUrls = await resolveMediaUrls(storedUrls, async (bucket, paths) => {
    const { data, error } = await mediaDb.storage.from(bucket).createSignedUrls(paths, 3600);
    if (error || !data) return null;
    return new Map(data.filter(item=>item.signedUrl && !item.error).map(item=>[item.path as string, item.signedUrl as string]));
  });
  const mediaUrl = (url:string|null|undefined) => url ? (resolvedUrls.get(url) || url) : null;
  const logoUrl = mediaUrl(salon.logo_url);
  const hero = mediaUrl(heroImage?.public_url);
  const publicUrl = getMenuunPublicOrigin()+"/s/"+salon.slug;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    name: english ? displaySalonNameEn : displaySalonNameAr,
    url: publicUrl,
    ...(displayPhone ? { telephone: displayPhone } : {}),
    ...(location ? { address: { "@type": "PostalAddress", streetAddress: salon.address_ar || undefined, addressLocality: salon.city || undefined, addressCountry: "SA" } } : {}),
    ...(directions?.kind === "coordinates" && salon.latitude != null && salon.longitude != null ? { geo: { "@type": "GeoCoordinates", latitude: Number(salon.latitude), longitude: Number(salon.longitude) } } : {}),
    ...(socialLinks.length ? { sameAs: socialLinks.map(link=>link.href) } : {}),
    ...(hours.some(h=>!h.is_closed) ? { openingHoursSpecification: hours.filter(h=>!h.is_closed && h.opens_at && h.closes_at).map(h=>({ "@type": "OpeningHoursSpecification", dayOfWeek: ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][h.weekday], opens: (h.opens_at||"").slice(0,5), closes: (h.closes_at||"").slice(0,5) })) } : {}),
  };
  return <><LocaleCookieSync lang={search?.lang}/><script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify(jsonLd).replace(/</g,"\\u003c")}} /><main className={styles.site+" "+(activeTemplate==="oasis"?styles.templateOasis:activeTemplate==="rose"?styles.templateRose:activeTemplate==="majlis"?styles.templateMajlis:styles.templateAtelier)} style={{"--salon-ink":activeTemplate==="atelier"?salon.primary_color:undefined,"--salon-accent":activeTemplate==="atelier"?salon.accent_color:undefined} as CSSProperties} dir={english ? "ltr" : "rtl"} lang={english ? "en" : "ar"}>
    <div className={styles.topline}><span>{english ? "A considered grooming experience" : "تجربة صالونك، بتفاصيله"}</span><span>{english ? displaySalonNameEn + " · A salon experience by Menuun" : displaySalonNameAr + " · تجربة صالون عبر Menuun"}</span></div>
    <header className={styles.header}>
      <a className={styles.brand} href="#home" aria-label={displaySalonNameAr}>{logoUrl ? <span className={styles.brandLogo}><img src={logoUrl} alt={english ? displaySalonNameEn : displaySalonNameAr} /></span> : <span className={styles.brandMark}>✳</span>}<span><strong>{english ? (displaySalonNameEn) : displaySalonNameAr}</strong><small>{displaySalonNameEn || "SALON EXPERIENCE"}</small></span></a>
      <nav aria-label={english ? "Main navigation" : "التنقل الرئيسي"}><a href="#services">{english ? "Services" : "الخدمات"}</a><a href="#booking">{english ? "Booking" : "الحجز"}</a>{portfolio.length>0 && <a href="#work">{english ? "Our work" : "أعمالنا"}</a>}<a href="#hours">{english ? "Visit us" : "معلومات الزيارة"}</a></nav><a className={styles.languageToggle} href={"?"+(previewTemplate?"template="+encodeURIComponent(previewTemplate)+"&":"")+"lang="+(english?"ar":"en")} lang={english?"ar":"en"}>{english ? "العربية" : "English"}</a>
      <SalonQrShare slug={salon.slug} salonName={english ? displaySalonNameEn : displaySalonNameAr} templateName={english ? "Salon website" : "موقع الصالون"} publicOrigin={getMenuunPublicOrigin()} english={english} />
    </header>
    <section className={styles.hero} id="home">
      <div className={styles.heroCopy}><p className={styles.eyebrow}>{english ? "YOUR GROOMING RITUAL" : "مساحتك للعناية والتجديد"}</p><h1>{english ? (displayTaglineEn || "Good grooming. Thoughtful details.") : (displayTaglineAr || "تفاصيل صغيرة، تجربة مختلفة.")}</h1>{!english && activeTemplate === "atelier" && displayPhone && <a className={styles.atelierPhone} href={"tel:"+displayPhone}>☎ {displayPhone}</a>}<p className={styles.description}>{english ? (displayDescriptionEn || "A considered grooming experience built around precision, comfort and personal style.") : (displayDescriptionAr || (ctas.canBook ? "أهلًا بك في "+displaySalonNameAr+". اكتشف خدماتنا واختر ما يناسبك، وتواصل معنا لتنسيق موعدك." : "أهلًا بك في "+displaySalonNameAr+"."))}</p>
        <div className={styles.heroActions}>{ctas.bookTarget && <a className={styles.primaryButton} href={ctas.bookTarget === "booking" ? "#booking" : waHref(english ? "Hello, I would like to book an appointment at "+displaySalonNameEn : "مرحبًا، أرغب في حجز موعد لدى "+displaySalonNameAr)} target={ctas.bookTarget === "whatsapp" ? "_blank" : undefined} rel={ctas.bookTarget === "whatsapp" ? "noreferrer" : undefined}>{english ? "Book an appointment" : "احجز موعدك"} ↙</a>}{wa && <a className={styles.secondaryButton} href={waHref(english ? "Hello, I would like to book an appointment at "+(displaySalonNameEn) : "مرحبًا، أرغب في حجز موعد لدى "+displaySalonNameAr)} target="_blank" rel="noopener noreferrer">{english ? "Book on WhatsApp" : "احجز عبر واتساب"} ↗</a>}{ctas.showExploreServices && <a className={styles.secondaryButton} href="#services">{english ? "Explore services" : "تصفّح الخدمات"}</a>}</div>
        <div className={styles.quickFacts}>{location && <span>⌖ {location}</span>}{displayPhone && (english || activeTemplate !== "atelier") && <a href={"tel:"+displayPhone}>{english ? "" : "☎ "}{displayPhone}</a>}</div>
      </div>
      <div className={styles.heroVisual}>{heroVideo?.public_url?<video className={styles.heroImage} src={mediaUrl(heroVideo.public_url) || undefined} poster={hero || undefined} autoPlay muted loop playsInline aria-label={english?(heroVideo.alt_en||"Hero video"):(heroVideo.alt_ar||"فيديو الواجهة الرئيسية")} />:hero?<SalonImage className={styles.heroImage} src={hero} alt={english ? (heroImage?.alt_en || displaySalonNameEn) : (heroImage?.alt_ar || displaySalonNameAr)} fetchPriority="high" loading="eager" />:<div className={styles.artCard}><span className={styles.artNumber}>{english ? displaySalonNameEn : displaySalonNameAr}</span><span className={styles.artGlyph} aria-hidden="true">✳</span><strong>{ctas.canBook ? (english ? "Book your visit" : "احجز زيارتك") : (english ? "Welcome" : "أهلاً بك")}</strong><small>{services.length ? (english ? "Services, team and opening hours on this page" : "الخدمات والفريق وساعات العمل في هذه الصفحة") : (english ? "The salon's official page" : "صفحة الصالون الرسمية")}</small></div>}<div className={styles.visualCaption}><span>{english ? "A space designed around you" : "مساحة مصممة حولك"}</span></div></div>
    </section>
    {activeTemplate==="majlis" && <section className={styles.majlisRitual} aria-label={english ? "The visit, in three stages" : "الزيارة في ثلاث مراحل"}><div className={styles.majlisRitualHead}><h2>{english ? "The visit, in three stages." : "الزيارة، في ثلاث مراحل."}</h2><p>{english ? "A short consultation first, the craft itself, then the finishing touch — and how to keep it at home." : "استشارة قصيرة أولاً، ثم الحرفة نفسها، ثم اللمسة الأخيرة وكيف تحافظ عليها في البيت."}</p></div><div className={styles.majlisRitualGrid}>{(english ? [["01","Consultation","We listen first: your hair, your routine, and what suits your week."],["02","The craft","Unhurried, precise work — the time on the menu is the time we keep."],["03","The finish","The final touch, plus simple guidance to keep the result at home."]] : [["٠١","الاستشارة","نسمع أولاً: شعرك وروتينك وما يناسب أسبوعك."],["٠٢","الحرفة","عمل هادئ ودقيق — الوقت في القائمة هو الوقت الذي نلتزم به."],["٠٣","اللمسة الأخيرة","الإنهاء المتقن، وإرشاد بسيط للحفاظ على النتيجة في البيت."]]).map(([n,t,d])=><div className={styles.majlisStep} key={n}><b aria-hidden="true">{n}</b><h3>{t}</h3><p>{d}</p></div>)}</div></section>}
    <section className={styles.section} id="services"><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{english ? "THE SERVICE MENU" : "قائمة الخدمات"}</p><h2>{english ? "Choose your next ritual." : "اختر تجربتك القادمة."}</h2></div><p>{english ? "Thoughtful services, clear starting prices and time estimates." : "خدمات واضحة، أسعار معلنة، ووقت تعرفه قبل أن تبدأ."}</p></div>
      {displayServices.length ? <div className={styles.services}>{displayServices.map((service,index)=>{const label=english?(service.name_en || service.name_ar):service.name_ar;const description=english?(service.description_en || service.description_ar):service.description_ar;const price=Number(service.price_sar)>0?money(Number(service.price_sar),salon.currency_code,english):(english?"Ask for price":"تواصل لمعرفة السعر");const image=mediaUrl(service.image_url);return <article className={styles.service} key={service.id}>{image && <div className={styles.serviceImage}><SalonImage src={image} alt={label} loading="lazy" /></div>}<span className={styles.serviceIndex}>{fmtPublicIndex(index+1,english ? "en" : "ar")}</span><div className={styles.serviceInfo}><h3>{label}{featuredIds.includes(service.id) && <span className={styles.featuredBadge}>{english?"Featured":"مختارة"}</span>}</h3>{description && <p>{description}</p>}<span>◷ {fmtPublicNum(service.duration_minutes,english ? "en" : "ar")} {english?"min":"دقيقة"}</span></div><strong className={styles.price}>{price}</strong><div className={styles.serviceActions}><a className={styles.serviceAction} href={bookingHref(service.id)} aria-label={(english?"Book service ":"حجز خدمة ")+label}>{english?"Book this service":"احجز الخدمة"} ↗</a></div></article>})}</div> : <p className={styles.empty}>{emptyStateMessage("services", english, ctas.hasContact)}</p>}
      {displayPackages.map(groomPackage=>{const label=english?(groomPackage.name_en || groomPackage.name_ar):groomPackage.name_ar;const description=english?(groomPackage.description_en || groomPackage.description_ar):groomPackage.description_ar;const image=mediaUrl(groomPackage.image_url);return <article className={styles.groomPackage} key={groomPackage.id}>{image && <div className={styles.groomImage}><SalonImage src={image} alt={label} loading="lazy"/></div>}<div className={styles.groomCopy}><p className={styles.eyebrow}>{english?"PACKAGE":"باقة"}</p><h3>{label}</h3>{description && <p>{description}</p>}<div className={styles.groomMeta}><span>◷ {fmtPublicNum(groomPackage.duration_minutes,english ? "en" : "ar")} {english?"min":"دقيقة"}</span><strong>{Number(groomPackage.price_sar)>0?money(Number(groomPackage.price_sar),salon.currency_code,english):(english?"Ask for price":"تواصل لمعرفة السعر")}</strong></div><div className={styles.serviceActions}><a className={styles.serviceAction} href={bookingHref(groomPackage.id)}>{english?"Book this service":"احجز الخدمة"} ↗</a></div></div></article>})}
    </section>
    {bookingOpen
      ? <PublicBookingForm slug={salon.slug} services={bookingServices} barbers={barbers} timezone={salon.timezone} language={english ? "en" : "ar"} hasContact={ctas.hasContact} salonName={english ? displaySalonNameEn : displaySalonNameAr} currency={salon.currency_code} cancelNoticeHours={policy.cancel_notice_hours} rescheduleNoticeHours={policy.reschedule_notice_hours} deposit={result.deposit} />
      : <section className={styles.section} id="booking"><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{english ? "BOOKING" : "الحجز"}</p><h2>{english ? "Online booking is temporarily paused." : "الحجز الإلكتروني متوقف مؤقتاً."}</h2></div><p>{english ? "This salon is not taking online bookings right now. Please contact the salon directly to arrange your appointment — we look forward to welcoming you." : "هذا الصالون لا يستقبل الحجوزات الإلكترونية حالياً. تواصل مع الصالون مباشرة لتنسيق موعدك — يسعدنا خدمتك."}</p></div></section>}
    <section className={styles.teamSection} id="team"><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{english ? "THE PEOPLE BEHIND THE CRAFT" : "الأشخاص وراء التجربة"}</p><h2>{english ? "Meet the team." : "تعرف على فريقنا."}</h2></div><p>{english ? "Care, craft and attention to detail in every visit." : "خبرة واهتمام بالتفاصيل في كل زيارة."}</p></div>{displayBarbers.length ? <div className={styles.teamGrid}>{displayBarbers.map(b=>{const image=mediaUrl(b.image_url);return <article className={styles.person} key={b.id}><div className={styles.personImage}>{image ? <SalonImage src={image} alt={english ? (b.display_name_en||b.display_name) : b.display_name} loading="lazy" /> : <span aria-hidden="true">{(english?(b.display_name_en||b.display_name):b.display_name).trim().charAt(0)}</span>}</div><h3>{english?(b.display_name_en||b.display_name):b.display_name}</h3>{(english?b.title_en||b.title_ar:b.title_ar)&&<p className={styles.personTitle}>{english?b.title_en||b.title_ar:b.title_ar}</p>}{(english?b.bio_en||b.bio_ar:b.bio_ar)&&<p>{english?b.bio_en||b.bio_ar:b.bio_ar}</p>}{(english?b.specialties_en||b.specialties_ar:b.specialties_ar)&&<p className={styles.personSpecialties}><strong>{english?"Specialties":"التخصصات"}: </strong>{english?b.specialties_en||b.specialties_ar:b.specialties_ar}</p>}{(english?b.availability_en||b.availability_ar:b.availability_ar)&&<p>{english?"Availability":"التوفر"}: {english?b.availability_en||b.availability_ar:b.availability_ar}</p>}{b.booking_url&&/^https:\/\//i.test(b.booking_url)&&<a className={styles.serviceAction} href={b.booking_url} target="_blank" rel="noopener noreferrer">{english?"Book with this barber":"احجز مع الحلاق"} ↗</a>}</article>})}</div> : <p className={styles.empty}>{english?"Team profiles will be published here soon.":"ستُنشر ملفات الفريق هنا قريباً."}</p>}</section>
    {portfolio.length>0 && <section className={styles.gallerySection} id="work"><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{english?"THE PORTFOLIO":"معرض العناية والتصفيف"}</p><h2>{english?"Our work, in detail.":"أعمالنا، بتفاصيلها."}</h2></div><p>{english?"A portfolio of fades, classic cuts, beard work and polished occasion looks.":"نماذج من التدرّجات والقصات الكلاسيكية وتهذيب اللحية والإطلالات المميزة."}</p></div><div className={styles.workGallery}>{portfolio.map((image,index)=><figure className={styles.workItem} key={image.src}><SalonImage src={mediaUrl(image.src) || image.src} alt={english?image.alt_en:image.alt_ar} loading="lazy" style={{aspectRatio:"4 / 5",objectFit:"cover"}}/><figcaption><span>{english?image.category_en:image.category_ar}</span><span>{fmtPublicIndex(index+1,english ? "en" : "ar")}</span></figcaption></figure>)}</div></section>}
    <section className={styles.section}><PublicReviews lang={english ? "en" : "ar"} data={reviews} variant={activeTemplate==="majlis" ? "majlis" : undefined} /></section>
    <section className={styles.infoSection} id="hours"><div className={styles.infoIntro}><p className={styles.eyebrow}>{english ? "PLAN YOUR VISIT" : "خطوتك التالية"}</p><h2>{english ? "Your next visit, made easy." : "نرتب زيارتك بكل سهولة."}</h2><p>{ctas.hasContact ? (english ? "Ask us about a service or arrange your next appointment." : "تواصل معنا للاستفسار عن الخدمة المناسبة أو لتنسيق موعدك القادم.") : (english ? "Visit details will appear here once published." : "ستظهر تفاصيل الزيارة هنا فور نشرها.")}</p>{wa && <a className={styles.primaryButton} target="_blank" rel="noopener noreferrer" href={waHref(english ? "Hello, I would like to ask about your salon services." : "مرحبًا، أرغب في الاستفسار عن "+displaySalonNameAr)}>{english ? "Chat on WhatsApp" : "تواصل عبر واتساب"} ↗</a>}</div>
      <div className={styles.hoursCard}><h3>{english ? "Opening hours" : "أوقات العمل"}</h3>{shownHours.length ? shownHours.map((day:any)=><div className={styles.hoursRow} key={day.weekday}><span>{"display_day" in day ? day.display_day : (english?["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][day.weekday]:weekdays[day.weekday])}</span><strong>{"display_hours" in day ? day.display_hours : (day.is_closed ? (english?"Closed":"مغلق") : time(day.opens_at,english)+" — "+time(day.closes_at,english))}</strong></div>) : <p className={styles.empty}>{emptyStateMessage("hours", english, ctas.hasContact)}</p>}{(location || mapHref) && <p className={styles.location}>⌖ {location}{mapHref && <> — <a href={mapHref} target="_blank" rel="noopener noreferrer">{english ? "Directions" : "الاتجاهات"} ↗</a></>}</p>}{socialLinks.length>0 && <div className={styles.socialLinks} aria-label="روابط التواصل الاجتماعي">{socialLinks.map(link=><a key={link.label} href={link.href} target="_blank" rel="noopener noreferrer">{link.label} ↗</a>)}</div>}</div></section>
    {(locationPhoto?.public_url || location || mapHref) && <section className={styles.locationFeature}>{locationPhoto?.public_url && <div className={styles.locationPhoto}><SalonImage src={mediaUrl(locationPhoto.public_url) || locationPhoto.public_url} alt={english?(locationPhoto.alt_en || displaySalonNameEn):(locationPhoto.alt_ar || displaySalonNameAr)} loading="lazy"/></div>}<div className={styles.locationFeatureCopy}><p className={styles.eyebrow}>{english?"FIND YOUR WAY":"موقعنا"}</p><h2>{english?"A place for your next reset.":"مساحة تستحق زيارتك القادمة."}</h2><p>{location || (english ? "Get directions from your current location." : "احصل على الاتجاهات من موقعك الحالي إلى الصالون.")}</p><div className={styles.heroActions}>{mapHref&&<a className={styles.primaryButton} href={mapHref} target="_blank" rel="noopener noreferrer">⌖ {english?"Directions":"الاتجاهات"} ↗</a>}{displayPhone&&<a className={styles.secondaryButton} href={"tel:"+displayPhone}>{english?"Call the salon":"اتصل بالصالون"} ↗</a>}{wa&&<a className={styles.secondaryButton} href={waHref(english?"Hello, I would like to book an appointment.":"مرحبًا، أرغب في حجز موعد.")} target="_blank" rel="noopener noreferrer">{english?"WhatsApp":"واتساب"} ↗</a>}</div></div></section>}
    <footer className={styles.footer}><a className={styles.footerBrand} href="#home">{english ? displaySalonNameEn : displaySalonNameAr} <span>✳</span></a>{socialLinks.length>0 && <nav className={styles.footerSocials} aria-label={english ? "Social links" : "روابط التواصل"}>{socialLinks.map(link=><a key={link.label} href={link.href} target="_blank" rel="noopener noreferrer">{link.label}</a>)}</nav>}<span>{english ? displaySalonNameEn + " · A salon experience by Menuun" : displaySalonNameAr + " · تجربة صالون عبر Menuun"}</span><nav className={styles.footerSocials} aria-label={english ? "Legal and support" : "القانوني والدعم"}>{LEGAL_LINKS.map(link=><a key={link.href} href={english ? link.href+"?lang=en" : link.href}>{english ? link.en : link.ar}</a>)}<a href={supportWhatsAppUrl(supportMessage(english ? "en" : "ar"))} target="_blank" rel="noopener noreferrer">{english ? "Menuun support" : "دعم Menuun"} <bdi dir="ltr">{SUPPORT_WHATSAPP_DISPLAY}</bdi></a></nav><span>{english ? SUPPORT_HOURS.en : SUPPORT_HOURS.ar}</span><a href="#home">{english ? "Back to top" : "العودة للأعلى"} ↑</a></footer>
    {activeTemplate==="majlis" && ctas.bookTarget
      ? <MajlisFloatingBar slug={salon.slug} language={english ? "en" : "ar"} salonName={english ? displaySalonNameEn : displaySalonNameAr} barSubtext={location || (english ? "Book your visit" : "احجز زيارتك")} bookHref={ctas.bookTarget === "booking" ? "#booking" : waHref(english ? "Hello, I would like to book an appointment at "+displaySalonNameEn : "مرحبًا، أرغب في حجز موعد لدى "+displaySalonNameAr)} bookLabel={english ? "Book" : "احجز موعدك"} bookExternal={ctas.bookTarget === "whatsapp"} />
      : <SalonAiAssistant slug={salon.slug} language={english ? "en" : "ar"} />}
  </main></>;
}