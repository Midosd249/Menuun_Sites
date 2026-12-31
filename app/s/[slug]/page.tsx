import type { Metadata } from "next";
import { cache, type CSSProperties } from "react";
import { notFound, permanentRedirect } from "next/navigation";
import { cookies } from "next/headers";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabasePublicClient } from "@/lib/supabase/public";
import { unstable_cache } from "next/cache";
import PublicSalonView from "./public-salon-view";
import { getMenuunPublicOrigin } from "@/lib/public-origin";
import { fmtPublicClock, fmtPublicIndex, fmtPublicMoney, fmtPublicNum } from "@/lib/public-numbers.mjs";
import SalonImage from "./salon-image";
import LocaleCookieSync from "./locale-cookie-sync";
import { PublicReviews } from "@/app/owner/batch8/reviews";
import { resolveSalonBrandNames } from "./salon-branding";
import { resolveMediaUrls } from "@/lib/media-url.mjs";
import { emptyStateMessage, resolvePublicSalonCtas } from "@/lib/public-salon-cta.mjs";
import { isReservedSlug } from "@/lib/reserved-slugs.mjs";
import { buildDirections } from "@/lib/maps.mjs";
import {
  LEGAL_LINKS, SUPPORT_HOURS, SUPPORT_WHATSAPP_DISPLAY,
  supportMessage, supportWhatsAppUrl,
} from "@/lib/support.mjs";

// The HTML shell stays dynamic (locale cookie, ?template= member
// preview, fresh signed media URLs), but the public data underneath
// is served from the Next data cache below — see getSalonCore /
// getSalonVolatile. Slots, manage links, tokens and the studio are
// never cached.
export const dynamic = "force-dynamic";

type Salon = { id:string; slug:string; name_ar:string; name_en:string|null; tagline_ar:string|null; tagline_en?:string|null; description_ar:string|null; description_en?:string|null; address_en?:string|null; logo_url:string|null; phone:string|null; whatsapp:string|null; address_ar:string|null; city:string|null; timezone:string; currency_code:string; primary_color:string; accent_color:string; template_key:string; hero_mode?:string; instagram_url:string|null; tiktok_url:string|null; snapchat_url:string|null; facebook_url:string|null; google_maps_url:string|null; website_url:string|null; x_url?:string|null; youtube_url?:string|null; latitude?:number|string|null; longitude?:number|string|null };
type Service = { id:string; name_ar:string; name_en?:string|null; description_ar:string|null; description_en?:string|null; price_sar:number; duration_minutes:number; sort_order:number; image_url:string|null };
type Barber = { id:string; display_name:string; display_name_en?:string|null; title_ar?:string|null; title_en?:string|null; bio_ar:string|null; bio_en?:string|null; specialties_ar?:string|null; specialties_en?:string|null; availability_ar?:string|null; availability_en?:string|null; booking_url?:string|null; image_url:string|null; sort_order:number };
type Hours = { weekday:number; opens_at:string|null; closes_at:string|null; is_closed:boolean };
type Media = { id:string; kind:string; public_url:string|null; alt_ar:string|null; alt_en?:string|null; sort_order:number; created_at?:string };
const weekdays = ["الأحد","الإثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"];
const money = (value:number,currency:string,english:boolean) => fmtPublicMoney(value,currency,english ? "en" : "ar");
const time = (value:string|null,english:boolean) => value ? fmtPublicClock(value,english ? "en" : "ar") : "—";
const isUnfinishedCopy = (value:string|null|undefined) => /صورة\s*(إرشادية|استرشادية)|يرجى استبدالها|ملف تجريبي|بيانات تجريبية|بانتظار الإعداد|أضف (اسم|خدمات|السعر)|نموذج استرشادي|placeholder|demo|add (your|a) (barber|service|photo)/i.test(value || "");
// Public salon data, split by volatility and cached in the Next data
// cache (tag `salon:<slug>`, invalidated by /api/revalidate-salon):
//  - core (salon/services/barbers/hours/media/featured): 300s
//  - volatile (bookingOpen/policy/deposit/reviews): 60s
// Both fetch through the anonymous cookie-free client, so nothing
// user-specific can enter the cache; publish/active filters run
// inside the cached fetch exactly as before. Media signing and the
// ?template= membership check stay outside the cache, per request.
// Query errors throw (never cached, honest error page) instead of
// being cached as a 404; a genuinely unknown/unpublished slug
// returns null and is cached like any other answer.
async function fetchSalonCore(slug:string) {
  const db = createSupabasePublicClient();
  const legacySalonColumns = "id,slug,name_ar,name_en,tagline_ar,tagline_en,description_ar,description_en,logo_url,phone,whatsapp,address_ar,address_en,city,timezone,currency_code,primary_color,accent_color,is_active,is_published";
  const fullColumns = legacySalonColumns+",template_key,hero_mode,instagram_url,tiktok_url,snapchat_url,facebook_url,google_maps_url,website_url,x_url,youtube_url";
  let salon:any,error:any;
  // Coordinates ride in the main query (they used to cost a separate
  // sequential round-trip); a schema without them retries once.
  ({data:salon,error}=await db.from("salons").select(fullColumns+",latitude,longitude").eq("slug",slug).eq("is_active",true).eq("is_published",true).maybeSingle());
  if (error && /latitude|longitude/.test(error.message||"") && !/template_key|instagram_url|tiktok_url|snapchat_url|facebook_url|google_maps_url|website_url|x_url|youtube_url|tagline_en|description_en|address_en|hero_mode/.test(error.message||"")) {
    ({data:salon,error}=await db.from("salons").select(fullColumns).eq("slug",slug).eq("is_active",true).eq("is_published",true).maybeSingle());
    if (salon) { salon.latitude = null; salon.longitude = null; }
  }
  if (error && /template_key|instagram_url|tiktok_url|snapchat_url|facebook_url|google_maps_url|website_url|x_url|youtube_url|tagline_en|description_en|address_en|hero_mode|latitude|longitude/.test(error.message||"")) {
    const hasTemplateColumn = !/template_key/.test(error.message||"");
    const select = legacySalonColumns + (hasTemplateColumn ? ",template_key" : "");
    const fallback = await db.from("salons").select(select).eq("slug",slug).eq("is_active",true).eq("is_published",true).maybeSingle();
    const fallbackRow = fallback.data as any;
    salon = fallbackRow ? { ...fallbackRow, template_key: fallbackRow.template_key || "atelier", hero_mode:"image", instagram_url:null, tiktok_url:null, snapchat_url:null, facebook_url:null, google_maps_url:null, website_url:null, x_url:null, youtube_url:null, tagline_en:null, description_en:null, address_en:null, latitude:null, longitude:null } : null;
    error = fallback.error;
  }
  if (error) throw new Error("public salon lookup failed: " + (error.message || "unknown"));
  if (!salon) return null;
  // Every dependent query in ONE parallel round-trip.
  const [sr,br,hr,mr,featuredRes] = await Promise.all([
    (async () => {
      let res:any = await db.from("services").select("id,name_ar,name_en,description_ar,description_en,price_sar,duration_minutes,sort_order,image_url").eq("salon_id",salon.id).eq("is_active",true).order("sort_order");
      if (res.error && /image_url/.test(res.error.message||"")) {
        res = await db.from("services").select("id,name_ar,name_en,description_ar,description_en,price_sar,duration_minutes,sort_order").eq("salon_id",salon.id).eq("is_active",true).order("sort_order");
        res.data = (res.data || []).map((service:any)=>({...service,image_url:null}));
      }
      return res;
    })(),
    db.from("barbers").select("id,display_name,display_name_en,title_ar,title_en,bio_ar,bio_en,specialties_ar,specialties_en,availability_ar,availability_en,booking_url,image_url,sort_order").eq("salon_id",salon.id).eq("is_active",true).order("sort_order"),
    db.from("business_hours").select("weekday,opens_at,closes_at,is_closed").eq("salon_id",salon.id).order("weekday"),
    db.from("media_assets").select("id,kind,public_url,alt_ar,alt_en,sort_order,created_at").eq("salon_id",salon.id).eq("is_public",true).eq("is_active",true).order("sort_order"),
    // Featured degrades honestly if its migration has not landed yet.
    Promise.resolve(db.from("salon_featured_services").select("service_id,position").eq("salon_id",salon.id).order("position")).catch(()=>({data:null,error:{message:"unavailable"}})),
  ]);
  const coreError = sr.error || br.error || hr.error || mr.error;
  if (coreError) throw new Error("public salon data failed: " + (coreError.message || "unknown"));
  let featuredIds: string[] = [];
  if (!featuredRes.error && featuredRes.data) {
    featuredIds = (featuredRes.data as any[]).map((row:any)=>row.service_id);
  }
  const allServices = (sr.data||[]) as Service[];
  const featuredSet = new Set(featuredIds);
  const featured = featuredIds.map(id=>allServices.find(x=>x.id===id)).filter((x):x is Service=>Boolean(x));
  const rest = allServices.filter(x=>!featuredSet.has(x.id));
  return {salon:salon as Salon,services:[...featured,...rest],featuredIds:featured.map(x=>x.id),barbers:(br.data||[]) as Barber[],hours:(hr.data||[]) as Hours[],media:(mr.data||[]) as Media[]};
}

async function fetchSalonVolatile(slug:string) {
  const db = createSupabasePublicClient();
  // Booking policy/state, deposit and verified reviews in ONE
  // parallel round-trip. Each degrades honestly if its migration
  // has not landed yet.
  const [bookingRes, policyRes, reviewsRes, depositRes] = await Promise.allSettled([
    db.rpc("get_public_salon_booking_state", { p_salon_slug: slug }),
    db.rpc("get_public_salon_policy", { p_salon_slug: slug }),
    db.rpc("get_public_salon_reviews", { p_slug: slug, p_limit: 20, p_offset: 0 }),
    db.rpc("get_public_salon_deposit", { p_salon_slug: slug }),
  ]);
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
  return {policy,bookingOpen,reviews,deposit};
}

const getSalonCore = (slug:string) => unstable_cache(
  () => fetchSalonCore(slug),
  ["public-salon-core", slug],
  { revalidate: 300, tags: ["salon:" + slug] },
)();
const getSalonVolatile = (slug:string) => unstable_cache(
  () => fetchSalonVolatile(slug),
  ["public-salon-volatile", slug],
  { revalidate: 60, tags: ["salon:" + slug] },
)();

// Slug shape the database enforces. Anything else can never be a
// salon (nor a retired slug), so it 404s with ZERO database queries
// and ZERO cache entries — random/garbage slugs cannot amplify into
// core+volatile query bursts or pollute the data cache. Reserved
// platform slugs are likewise never claimable.
const SALON_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const isClaimableSlug = (slug:string) => SALON_SLUG_RE.test(slug) && !isReservedSlug(slug);

const getSalon = cache(async (slug:string) => {
  if (!isClaimableSlug(slug)) return null;
  const core = await getSalonCore(slug);
  if (!core) return null;
  // Volatile (4 RPCs) only after core confirms a real published
  // salon: unknown slugs cost one cached core lookup, never the
  // volatile burst.
  const volatile = await getSalonVolatile(slug);
  return {...core, ...volatile};
});

export async function generateMetadata({params,searchParams}:{params:Promise<{slug:string}>;searchParams:Promise<{lang?:string;template?:string;service?:string}>}):Promise<Metadata> {
  const [{slug},search,cookieStore] = await Promise.all([params,searchParams,cookies()]);
  const result = await getSalon(slug);
  if (!result) return {title:"الصفحة غير متاحة",robots:{index:false,follow:false}};
  const metadataNames = resolveSalonBrandNames(result.salon);
  const locale = search.lang === "en" || (!search.lang && cookieStore.get("menuun-locale")?.value === "en") ? "en" : "ar";
  const salonName = locale === "en" ? metadataNames.nameEn : metadataNames.nameAr;
  const title = salonName;
  const rawDescription = locale === "en" ? result.salon.description_en : result.salon.description_ar;
  const topServices = result.services.slice(0, 3)
    .map(service => locale === "en" ? (service.name_en || service.name_ar) : service.name_ar)
    .filter(Boolean);
  const neutralDescription = locale === "en"
    ? [`${salonName} services`, result.salon.city ? `in ${result.salon.city}` : null,
       topServices.length ? `including ${topServices.join(", ")}` : "grooming, booking and contact"]
        .filter(Boolean).join(", ") + "."
    : [`خدمات ${salonName}`, result.salon.city ? `في ${result.salon.city}` : null,
       topServices.length ? `تشمل ${topServices.join("، ")}` : "للعناية الشخصية والحجز والتواصل"]
        .filter(Boolean).join("، ") + ".";
  const description = isUnfinishedCopy(rawDescription) || !rawDescription?.trim()
    ? neutralDescription : rawDescription.trim().slice(0, 200);
  const canonical = getMenuunPublicOrigin()+"/s/"+result.salon.slug;
  // Cache-busting hash over everything the OG image shows, so a new
  // logo/name/city busts social caches while unchanged salons keep
  // the long CDN cache.
  const heroRef = result.media.find(x=>x.kind==="hero_poster")?.public_url || "";
  const ogHashSource = [result.salon.name_ar, result.salon.city || "",
    result.salon.logo_url || "", heroRef].join("|");
  let ogHash = 0;
  for (let i = 0; i < ogHashSource.length; i++) {
    ogHash = ((ogHash << 5) - ogHash + ogHashSource.charCodeAt(i)) | 0;
  }
  const ogImage = canonical + "/opengraph-image?v=" + (ogHash >>> 0).toString(36);
  return {
    title, description,
    alternates: { canonical },
    manifest: "/s/" + result.salon.slug + "/manifest.webmanifest",
    icons: {
      icon: [{ url: "/s/" + result.salon.slug + "/icon" }],
      apple: [{ url: "/s/" + result.salon.slug + "/icon" }],
    },
    appleWebApp: { capable: true, title: salonName, statusBarStyle: "default" },
    openGraph: {
      type: "website", title, description, url: canonical,
      siteName: "Menuun",
      locale: locale === "en" ? "en_US" : "ar_SA",
      images: [{ url: ogImage, width: 1200, height: 630, alt: salonName }],
    },
    twitter: {
      card: "summary_large_image", title, description,
      images: [ogImage],
    },
    robots: { index: true, follow: true },
  };
}

export async function generateViewport({params}:{params:Promise<{slug:string}>}) {
  const {slug} = await params;
  const result = await getSalon(slug);
  const color = result?.salon.primary_color;
  return {
    themeColor: color && /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#102A22",
  };
}

export default async function PublicSalonPage({params,searchParams}:{params:Promise<{slug:string}>;searchParams:Promise<{lang?:string;template?:string;service?:string}>}) {
  const [{slug},search,cookieStore] = await Promise.all([params,searchParams,cookies()]);
  const english = search?.lang === "en" || (!search?.lang && cookieStore.get("menuun-locale")?.value === "en");
  const result = await getSalon(slug);
  if (!result) {
    // Old slug after a rename (batch 2): permanent redirect so printed QR
    // codes keep working. Separate query; missing table = plain 404.
    if (!isClaimableSlug(slug)) notFound();
    try {
      const redirectDb = createSupabasePublicClient();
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
    { label:"Website", href:salon.website_url }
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
  const heroVideo = salon.hero_mode === "video"
    ? media.filter(x=>x.kind==="hero_video" && x.public_url)
        .sort((a,b)=>String(b.created_at||"").localeCompare(String(a.created_at||"")))[0] || null
    : null;
  const locationPhoto = media.find(x=>x.kind==="location_image" && x.public_url) || null;
  const bookingServices = services.map(service=>{const clean=cleanService(service);return {...clean,name_en:clean.name_en || undefined};});
  const waHref = (message:string) => "https://wa.me/"+wa+"?text="+encodeURIComponent(message);
  const portfolio = gallery.map(image=>({src:image.public_url!,alt_ar:image.alt_ar || "من أعمال الصالون",alt_en:image.alt_en || "From the salon portfolio",category_ar:"من أعمالنا",category_en:"Our work"}));
  const shownHours = hours.length ? hours.map(h=>({...h,display_day:(english?["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"]:["الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"])[h.weekday] || "",display_hours:h.is_closed?(english?"Closed":"مغلق"):(fmtPublicClock(h.opens_at,english ? "en" : "ar")+"–"+fmtPublicClock(h.closes_at,english ? "en" : "ar"))})) : hours;
  // Media buckets are private since batch 1: exchange stored references for
  // short-lived signed URLs (denied by storage RLS once unpublished). If
  // signing is unavailable (migration not applied yet), stored URLs are used.
  const mediaDb = createSupabasePublicClient();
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
  const socialLinksAr = socialLinks.map(l=>l.label==="Website" ? {...l,label:"الموقع الإلكتروني"} : l);
  const data = {
    salon: { slug:salon.slug, currency_code:salon.currency_code, timezone:salon.timezone,
      primary_color:salon.primary_color, accent_color:salon.accent_color },
    services, displayServices: displayServices.map(x=>({...x,image_url:mediaUrl(x.image_url)})),
    displayPackages: displayPackages.map(x=>({...x,image_url:mediaUrl(x.image_url)})),
    displayBarbers: displayBarbers.map(x=>({...x,image_url:mediaUrl(x.image_url)})),
    barbers, hours, portfolio: portfolio.map(x=>({...x,src:mediaUrl(x.src) || x.src})),
    featuredIds, policy, bookingOpen, reviews, deposit: result.deposit,
    activeTemplate, previewTemplate, initialEnglish: english,
    initialServiceId: search?.service || null,
    displaySalonNameAr, displaySalonNameEn, displayTaglineAr, displayTaglineEn,
    displayDescriptionAr, displayDescriptionEn, displayPhone, wa, ctas,
    location, locationEn: salon.address_en || location, mapHref, socialLinksAr, socialLinksEn: socialLinks,
    logoUrl, hero, heroAltAr: heroImage?.alt_ar || null, heroAltEn: heroImage?.alt_en || null,
    heroVideoUrl: mediaUrl(heroVideo?.public_url),
    heroVideoAltAr: heroVideo?.alt_ar || null, heroVideoAltEn: heroVideo?.alt_en || null,
    locationPhotoUrl: mediaUrl(locationPhoto?.public_url),
    locationAltAr: locationPhoto?.alt_ar || null, locationAltEn: locationPhoto?.alt_en || null,
    bookingServices, publicOrigin: getMenuunPublicOrigin(),
    isDemo: salon.slug === "atelier-09",
  };
  return <><LocaleCookieSync lang={search?.lang}/><script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify(jsonLd).replace(/</g,"\\u003c")}} /><PublicSalonView data={data} /></>;
}
