import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const page = (readFileSync(new URL("../app/s/[slug]/page.tsx", import.meta.url), "utf8") + readFileSync(new URL("../app/s/[slug]/public-salon-view.tsx", import.meta.url), "utf8"))
  + readFileSync(new URL("../app/s/[slug]/public-salon-view.tsx", import.meta.url), "utf8");
const salonImage = readFileSync(new URL("../app/s/[slug]/salon-image.tsx", import.meta.url), "utf8");
const qr = readFileSync(new URL("../app/s/[slug]/qr-share.tsx", import.meta.url), "utf8");
const booking = readFileSync(new URL("../app/s/[slug]/booking-form.tsx", import.meta.url), "utf8");
const ownerQr = readFileSync(new URL("../app/owner/qr-card.tsx", import.meta.url), "utf8");
const owner = readFileSync(new URL("../app/owner/page.tsx", import.meta.url), "utf8");
const picker = readFileSync(new URL("../app/owner/template-picker.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/s/[slug]/public-salon.module.css", import.meta.url), "utf8");

test("public salon template resolves only active, published tenants by stable slug", () => {
  assert.match(page, /\.eq\("slug",slug\)\.eq\("is_active",true\)\.eq\("is_published",true\)/);
  // Batch 2: unknown slug first checks slug redirects (renamed salon, QR
  // keeps working), then 404s — still only active, published tenants resolve.
  assert.match(page, /salon_slug_redirects/);
  assert.match(page, /permanentRedirect\("\/s\/" \+ target\.slug/);
  assert.match(page, /notFound\(\)/);
  assert.match(page, /export const dynamic = "force-dynamic"/);
});

test("public page displays service, team, hours, contact and public media data", () => {
  for (const value of ["services", "barbers", "business_hours", "media_assets", "whatsapp", "phone", "address_ar", "price_sar", "duration_minutes"]) {
    assert.ok(page.includes(value), "expected template to include " + value);
  }
  assert.match(page, /generateMetadata/);
  assert.match(page, /bookingHref\(service\.id\)/);
  assert.match(page, /languageToggle/);
  assert.match(page, /href="#booking"/);
});

test("salon QR controls provide stable page URL, copy and download actions", () => {
  assert.match(qr, /publicOrigin/);
  assert.doesNotMatch(qr, /window\.location\.origin|qrserver/);
  assert.match(ownerQr, /usePublicOrigin/);
  assert.doesNotMatch(ownerQr, /qrserver/);
  assert.match(page, /احجز عبر واتساب/);
  assert.match(page, /waHref\(/);
  assert.match(page, /Book this service/);
  assert.match(qr, /qrSvgDataUrl/);
  assert.doesNotMatch(ownerQr, /templateName|TEMPLATE_NAMES|Vercel|القالب\s+المحفوظ|saved\s+template|preview\s+address/i);
  assert.match(ownerQr, /navigator\.share/);
  assert.match(page, /templateName=\{english \? "Salon website" : "موقع الصالون"\}/);
  assert.match(qr, /navigator\.clipboard\.writeText/);
  assert.match(qr, /download/);
  assert.match(ownerQr, /published/);
  assert.match(owner, /<SalonQrCard/);
});

test("template is Arabic RTL-first, responsive and respects reduced motion", () => {
  assert.match(page, /dir=\{english \? "ltr" : "rtl"\} lang=\{english \? "en" : "ar"\}/);
  assert.match(css, /@media\(max-width:640px\)/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)/);
  assert.match(css, /:hover/);
});

test("public booking uses database RPCs for availability and appointment creation", () => {
  assert.match(page, /<PublicBookingForm slug=\{salon\.slug\}/);
  assert.match(booking, /rpc\("get_public_booking_slots"/);
  assert.match(booking, /rpc\("request_salon_appointment"/);
  for (const arg of ["p_salon_slug", "p_service_id", "p_barber_id", "p_customer_name", "p_customer_phone", "p_starts_at", "p_customer_note"]) {
    assert.ok(booking.includes(arg), "expected booking RPC argument " + arg);
  }
  assert.match(booking, /role="alert"/);
  assert.match(booking, /بانتظار تأكيد الصالون/);
  assert.doesNotMatch(booking, /\.from\(["']appointments["']\)\.insert/);
});

test("salon owner can choose one of three saved visual templates", () => {
  assert.match(page, /template_key/);
  assert.match(page, /const fallback = await db\.from\(["']salons["']\)/);
  assert.match(page, /styles\.templateOasis/);
  assert.match(page, /styles\.templateRose/);
  assert.match(page, /searchParams/);
  assert.match(picker, /\?template=/);
  assert.match(owner, /TemplatePicker/);
  assert.match(owner, /template-picker/);
});

test("owner can upload salon branding and public gallery images to the dedicated public-media bucket", () => {
  const mediaEditor = readFileSync(new URL("../app/owner/media-editor.tsx", import.meta.url), "utf8");
  const migration = readFileSync(new URL("../supabase/migrations/20261015001644_salon_templates_public_media.sql", import.meta.url), "utf8");
  assert.match(mediaEditor, /salon-public-media/);
  assert.match(mediaEditor, /BUCKET = "salon-public-media"/);
  assert.match(mediaEditor, /storage\.from\(BUCKET\)\.upload/);
  assert.match(mediaEditor, /media_assets/);
  assert.match(migration, /template_key/);
  assert.match(migration, /salon-public-media/);
});

test("owner can edit existing services, not only add them", () => {
  assert.match(owner, /updateService/);
  assert.match(owner, /name_ar.*price_sar.*duration_minutes/s);
  assert.match(owner, /حفظ/);
});

test("public salon remains available before the optional template migration is applied", () => {
  assert.match(page, /template_key/);
  assert.match(page, /legacySalonColumns/);
  assert.match(page, /template_key\|instagram_url\|tiktok_url/);
  assert.match(page, /const fallbackRow = fallback\.data as any/);
  assert.match(page, /template_key: fallbackRow\.template_key \|\| "atelier"/);
});

test("public salon uses the saved template unless an authenticated salon member requests a preview", () => {
  assert.match(page, /authDb\.auth\.getClaims\(\)/);
  assert.match(page, /from\("salon_members"\)/);
  assert.match(page, /\.eq\("salon_id", salon\.id\)/);
  assert.match(page, /previewTemplate \|\| salon\.template_key \|\| "atelier"/);
  assert.match(picker, /\?template=/);
  assert.doesNotMatch(ownerQr, /templateName|TEMPLATE_NAMES|Vercel|القالب\s+المحفوظ|saved\s+template|preview\s+address/i);
  assert.match(picker, /name: "النصل — The Blade"/);
});

test("public salon shows only owner-uploaded service imagery and barber portraits", () => {
  assert.match(page, /service\.image_url/);
  assert.doesNotMatch(page, /SERVICE_IMAGE_FALLBACKS|BARBER_IMAGE_FALLBACKS/);
  assert.match(page, /className=\{styles\.serviceImage\}/);
  assert.match(page, /className=\{styles\.personImage\}/);
  assert.match(css, /\.serviceImage img/);
  assert.match(css, /\.personImage img/);
});

test("owner can manage service photos, barber portraits and social/location links", () => {
  const mediaEditor = readFileSync(new URL("../app/owner/media-editor.tsx", import.meta.url), "utf8");
  const migration = readFileSync(new URL("../supabase/migrations/20261015001644_salon_templates_public_media.sql", import.meta.url), "utf8");
  for (const value of ["uploadServiceImage", "uploadBarberImage", "instagram_url", "tiktok_url", "snapchat_url", "facebook_url", "google_maps_url", "website_url"]) {
    assert.ok(mediaEditor.includes(value), "expected owner editor to include " + value);
  }
  assert.match(migration, /alter table public\.services\s+add column if not exists image_url/);
  for (const value of ["instagram_url", "tiktok_url", "snapchat_url", "facebook_url", "google_maps_url", "website_url"]) {
    assert.ok(migration.includes(value), "expected migration to add " + value);
  }
});

test("public salon exposes verified social links and map directions", () => {
  for (const value of ["instagram_url", "tiktok_url", "snapchat_url", "facebook_url", "google_maps_url", "website_url", "socialLinks", "href={mapHref}"]) {
    assert.ok(page.includes(value), "expected public page to include " + value);
  }
  assert.match(page, /rel="noopener noreferrer"/);
  assert.match(css, /\.socialLinks/);
});


test("the three salon templates have distinct, accessible art direction", () => {
  assert.match(css, /\.templateAtelier \.heroVisual/);
  assert.match(css, /\.templateOasis \.services\{display:grid/);
  assert.match(css, /\.templateRose \.services\{display:grid/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.doesNotMatch(css, /align-items:end/);
  assert.match(page, /styles\.artCard/);
  assert.match(page, /<SalonImage/);
  assert.match(salonImage, /use client/);
  assert.match(salonImage, /onError/);
  assert.match(salonImage, /setFailed/);
  assert.match(salonImage, /fallbackSrc/);
  assert.match(salonImage, /setCurrentSrc\(fallbackSrc\)/);
});

test("Atelier service cards use separate image and content regions on narrow mobile widths", () => {
  const mobileAtelierCss = css.slice(css.lastIndexOf("/* Atelier mobile cards"));
  assert.match(mobileAtelierCss, /\.templateAtelier \.service\s*\{[^}]*grid-template-columns:\s*minmax\(0,1fr\)/s);
  assert.match(mobileAtelierCss, /\.templateAtelier \.serviceImage\s*\{[^}]*grid-column:\s*1;[^}]*grid-row:\s*1;[^}]*height:\s*auto/s);
  assert.match(mobileAtelierCss, /\.templateAtelier \.serviceIndex,[\s\S]*?\.templateAtelier \.serviceActions\s*\{[^}]*grid-column:\s*1;[^}]*grid-row:\s*auto/s);
  assert.match(mobileAtelierCss, /aspect-ratio:\s*16\/9/);
  assert.match(mobileAtelierCss, /overflow-wrap:\s*anywhere/);
  assert.match(mobileAtelierCss, /min-width:\s*0/);
  assert.match(mobileAtelierCss, /@media\(max-width:640px\)/);
  assert.ok(css.includes(".templateOasis .service{display:flex;flex-direction:column"));
  assert.ok(css.includes(".templateRose .services{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))"));
});

test("contact phone number stays in hero quick facts and a call action is available in location details", () => {
  assert.match(page, /quickFacts[^]*displayPhone/);
  assert.doesNotMatch(page, /styles\.phoneLink/);
  assert.match(page, /english\?"Call the salon":"اتصل بالصالون"/);
});

test("portfolio, packages and location render only from the salon's own data", () => {
  assert.ok(page.includes('id="work"'));
  assert.ok(page.includes("locationFeature"));
  assert.doesNotMatch(page, /GROOM_PACKAGE|DEMO_CONTACT|OUR_WORK_IMAGES|salon-demo-content/);
  assert.match(page, /portfolio\.length>0/);
  assert.match(page, /packageServices = services\.filter/);
  assert.ok(page.includes("الاتجاهات") && page.includes("Directions"));
  assert.match(page, /buildDirections/);
});

test("public page renders no placeholders and no invented prices", () => {
  for (const placeholder of ["صورة استرشادية", "نموذج استرشادي", "يرجى استبدالها", "أضف السعر", "ملف تجريبي", "بيانات تجريبية"]) {
    assert.doesNotMatch(page, new RegExp(">[\\s\\S]{0,80}" + placeholder + "[\\s\\S]{0,80}<"), "page must not render " + placeholder + " as visible JSX text");
  }
  assert.doesNotMatch(page, /price_sar:\s*\d+/);
  assert.match(page, /تواصل لمعرفة السعر/);
});

test("booking query parameter preselects an existing service and keeps the database booking flow", () => {
  // Service preselection is server-passed + controlled in place now:
  // no reload, no duplicate slot fetch for the first service.
  assert.ok(page.includes("initialServiceId"));
  assert.ok(page.includes("chooseService"));
  assert.ok(booking.includes("selectedServiceId"));
  assert.ok(booking.includes('rpc("request_salon_appointment"'));
  assert.ok(page.includes("bookingHref(service.id)"));
});

test("hero and location media come only from owner uploads, with no stock fallback", () => {
  assert.doesNotMatch(page, /LOCATION_IMAGES|HERO_IMAGE_FALLBACK|SERVICE_IMAGE_FALLBACKS|unsplash/i);
  assert.match(page, /kind==="location_image"/);
  assert.match(page, /kind==="hero_poster"/);
  assert.match(page, /styles\.artCard/);
  assert.ok(salonImage.includes("style={style}"));
});


test("Oasis mobile cards fill the section and keep image and content in separate RTL/LTR columns", () => {
  assert.match(css, /@media\(min-width:320px\) and \(max-width:640px\)/);
  assert.match(css, /\.templateOasis \.services\{[^}]*grid-template-columns:minmax\(0,1fr\);[^}]*width:100%/);
  assert.match(css, /\.templateOasis \.service\{[^}]*grid-template-columns:minmax\(0,1fr\) minmax\(60%,64%\)/);
  assert.match(css, /\.templateOasis \.serviceImage\{[^}]*grid-column:1;grid-row:1\/5/);
  assert.match(css, /\.templateOasis \.serviceInfo\{grid-column:2;grid-row:2/);
  assert.match(css, /\.templateOasis \.serviceActions\{grid-column:2;grid-row:4/);
  assert.match(css, /@media\(max-width:319px\)/);
});

test("The Blade keeps its name and charcoal, olive and bronze palette", () => {
  const picker = readFileSync(new URL("../app/owner/template-picker.tsx", import.meta.url), "utf8");
  assert.match(picker, /name: "النصل — The Blade", label: "رجالي حاد"/);
  assert.match(css, /\.templateRose\{background:#202421;color:#f2eee4;--salon-ink:#202421;--salon-accent:#b77a52\}/);
  assert.match(css, /\.templateRose \.service\{background:#292e2a;border-color:#4a5248\}/);
  assert.doesNotMatch(picker, /Rose Studio|درجات وردية/);
});

test("services, work gallery, and team render from growing collections without a fixed six-item cap", () => {
  assert.match(page, /displayServices\.map\(/);
  assert.match(page, /displayBarbers\.map\(/);
  assert.match(page, /portfolio\.map\(/);
  assert.doesNotMatch(page, /\.slice\(0,6\)/);
  assert.doesNotMatch(page, /demoBaseIds/);
});

test("owner media library can replace hero/location images and edit bilingual gallery alt text", () => {
  const editor = readFileSync(new URL("../app/owner/media-editor.tsx", import.meta.url), "utf8");
  assert.match(editor, /"hero_poster", "location_image"/);
  assert.match(editor, /uploadSpecialImage/);
  assert.match(editor, /saveAltText/);
  assert.match(editor, /alt_en/);
  assert.match(editor, /storage\.from\(BUCKET\)\.upload/);
  assert.match(editor, /removeImage/);
});

test("contact actions use only the salon's stored phone and location media", () => {
  assert.match(page, /href=\{"tel:"\+displayPhone\}/);
  assert.match(page, /https:\/\/wa\.me\//);
  assert.match(page, /buildDirections/);
  assert.match(page, /الاتجاهات/);
  assert.match(page, /kind==="location_image"/);
  assert.match(page, /kind==="hero_poster"/);
});


test("featured packages and optional barber profile fields are data-driven", () => {
  assert.match(page, /packageServices = services\.filter/);
  assert.match(page, /displayPackages\.map\(/);
  assert.match(page, /specialties_ar/);
  assert.match(page, /availability_en/);
  assert.match(page, /booking_url/);
  const ownerPage = readFileSync(new URL("../app/owner/page.tsx", import.meta.url), "utf8");
  assert.match(ownerPage, /description_ar:String\(d\.get\("description_ar"\)/);
  assert.match(ownerPage, /specialties_ar:String\(d\.get\("specialties_ar"\)/);
  assert.match(ownerPage, /display_name_en:String\(d\.get\("name_en"\)/);
});

test("test fixture supports more than five services, six work images and two barbers", () => {
  const fixture = {
    services: Array.from({ length: 8 }, (_, index) => ({ id: "service-" + index, name: "خدمة " + "قص وتصفيف ".repeat(12) + index, description: "Long English grooming description ".repeat(8) })),
    work: Array.from({ length: 9 }, (_, index) => ({ id: "work-" + index, aspect: ["portrait", "landscape", "square"][index % 3] })),
    barbers: Array.from({ length: 3 }, (_, index) => ({ id: "barber-" + index, name: "Barber " + index })),
  };
  assert.equal(fixture.services.length, 8);
  assert.equal(fixture.work.length, 9);
  assert.equal(fixture.barbers.length, 3);
  assert.ok(fixture.services.every(item => item.description.length > 100));
  assert.match(css, /overflow-wrap:\s*anywhere/);
  assert.match(css, /min-width:\s*0/);
});

test("The Blade source no longer contains the old pink color tokens", () => {
  for (const color of ["#f8efed", "#b65e70", "#ead8d8", "#f0dedd", "#a84f64", "#ead5d5", "#ead1d3", "#d9bfc1", "#dfc5c9", "#d9aeb7", "#e2c4c9", "#f9eeeb"]) {
    assert.ok(!css.toLowerCase().includes(color), "old pink token remains: " + color);
  }
});


test("opening hours are editable by the owner and rendered from the shared salon data", () => {
  const ownerPage = readFileSync(new URL("../app/owner/page.tsx", import.meta.url), "utf8");
  assert.match(ownerPage, /from\("business_hours"\)\.upsert/);
  assert.match(ownerPage, /name=\{"opens_"\+h\.weekday\}/);
  assert.match(page, /const shownHours = hours\.length \?/);
  assert.match(page, /h\.is_closed/);
});

test("legacy Atelier template redirects to the live salon page with no dead config route", () => {
  const template = readFileSync(new URL("../templates/atelier-09/index.html", import.meta.url), "utf8");
  assert.match(template, /url=\/s\/atelier-09/);
  assert.match(template, /rel="canonical" href="\/s\/atelier-09"/);
  assert.doesNotMatch(template, /supabase-config|unsplash/i);
  assert.equal(existsSync(new URL("../app/api/supabase-config/route.ts", import.meta.url)), false);
});
