import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), "utf8");

const { evaluatePublishReadiness } = await import("../lib/publish-readiness.mjs");
const { isReservedSlug, RESERVED_SLUGS, MAX_SALONS_PER_ACCOUNT } = await import("../lib/reserved-slugs.mjs");
const { validateAssistantAnswer } = await import("../lib/ai-guard.mjs");
const { qrSvg, qrMatrix } = await import("../lib/qr.mjs");
const { parseStoragePublicUrl } = await import("../lib/media-url.mjs");
const { contrastRatio, CONTRAST_PAIRS } = await import("../scripts/check-contrast.mjs");

const readySalon = {
  name_ar: "صالون النخبة", slug: "elite-barber", phone: "+966500000000",
  whatsapp: null, address_ar: "الرياض", city: "الرياض", logo_url: null,
};
const readyServices = [{ is_active: true }];
const readyTeam = [{ is_active: true }];
const readyHours = [{ weekday: 0, is_closed: false, opens_at: "10:00", closes_at: "22:00" }];

test("publish readiness: complete salon can publish", () => {
  const r = evaluatePublishReadiness({ salon: readySalon, services: readyServices, team: readyTeam, hours: readyHours });
  assert.equal(r.canPublish, true);
  assert.deepEqual(r.blockers, []);
});

test("publish readiness: missing service/team/hours block with named reasons", () => {
  const r = evaluatePublishReadiness({ salon: readySalon, services: [], team: [], hours: [] });
  assert.equal(r.canPublish, false);
  assert.ok(r.blockers.includes("service"));
  assert.ok(r.blockers.includes("team"));
  assert.ok(r.blockers.includes("hours"));
});

test("publish readiness: inactive rows do not count and reserved slug blocks", () => {
  const r = evaluatePublishReadiness({
    salon: { ...readySalon, slug: "admin" },
    services: [{ is_active: false }], team: [{ is_active: false }],
    hours: [{ weekday: 0, is_closed: true, opens_at: null, closes_at: null }],
  });
  assert.equal(r.canPublish, false);
  assert.ok(r.blockers.includes("slug"));
  assert.ok(r.blockers.includes("service"));
});

test("reserved slugs and salon limit are defined", () => {
  for (const slug of ["admin", "api", "owner", "login", "menuun", "s", "templates"]) {
    assert.equal(isReservedSlug(slug), true, slug);
  }
  assert.equal(isReservedSlug("elite-barber"), false);
  assert.equal(isReservedSlug("ADMIN"), true);
  assert.ok(RESERVED_SLUGS.length >= 20);
  assert.equal(MAX_SALONS_PER_ACCOUNT, 3);
});

const salonData = {
  phone: "+966549598318", whatsapp: "966549598318",
  services: [
    { name_ar: "قص", price_sar: 60, duration_minutes: 30 },
    { name_ar: "لحية", price_sar: 50.5, duration_minutes: 20 },
  ],
  hours: [{ weekday: 0, opens_at: "10:00", closes_at: "22:00", is_closed: false }],
};

test("AI guard accepts grounded price and duration", () => {
  assert.equal(validateAssistantAnswer("خدمة القص بسعر 60 ر.س. ومدتها 30 دقيقة.", salonData).ok, true);
  assert.equal(validateAssistantAnswer("The haircut is 60 SAR and takes 30 minutes.", salonData).ok, true);
  assert.equal(validateAssistantAnswer("قص الشعر ٦٠ ريالاً", salonData).ok, true);
});

test("AI guard rejects invented price, duration, discount and phone", () => {
  assert.equal(validateAssistantAnswer("السعر 45 ر.س. فقط", salonData).ok, false);
  assert.equal(validateAssistantAnswer("المدة 90 دقيقة", salonData).ok, false);
  assert.equal(validateAssistantAnswer("لدينا خصم 25% اليوم", salonData).ok, false);
  assert.equal(validateAssistantAnswer("اتصل على 0551234567", salonData).ok, false);
});

test("AI guard rejects invented availability claims", () => {
  assert.equal(validateAssistantAnswer("الموعد متاح يوم السبت الساعة 5 مساءً", salonData).ok, false);
  assert.equal(validateAssistantAnswer("A slot is available tomorrow at 5 PM", salonData).ok, false);
  assert.equal(validateAssistantAnswer("يمكنك الحجز من نموذج الحجز في الصفحة لمعرفة الأوقات المتاحة.", salonData).ok, true);
});

test("QR is generated locally as SVG with finder patterns", () => {
  const matrix = qrMatrix("https://salon.menuun.com/s/elite-barber");
  assert.ok(matrix.length >= 21);
  assert.equal(matrix[0][0], true);
  assert.equal(matrix[0][6], true);
  assert.equal(matrix[6][0], true);
  const svg = qrSvg("https://salon.menuun.com/s/elite-barber");
  assert.match(svg, /^<svg /);
  assert.doesNotMatch(svg, /https?:\/\/(?!www\.w3\.org)/);
});

test("storage public URL parsing identifies bucket and path", () => {
  assert.deepEqual(
    parseStoragePublicUrl("https://x.supabase.co/storage/v1/object/public/salon-public-media/abc/logo.png"),
    { bucket: "salon-public-media", path: "abc/logo.png" },
  );
  assert.equal(parseStoragePublicUrl("https://images.example.com/a.jpg"), null);
  assert.equal(parseStoragePublicUrl(null), null);
});

test("contrast pairs all meet their minimum ratio", () => {
  assert.ok(CONTRAST_PAIRS.length >= 15);
  for (const pair of CONTRAST_PAIRS) {
    const ratio = contrastRatio(pair.fg, pair.bg);
    assert.ok(ratio >= pair.min, `${pair.label}: ${pair.fg} on ${pair.bg} = ${ratio.toFixed(2)} < ${pair.min}`);
  }
  // The audited 1.07:1 hours heading must be fixed in source.
  const css = read("app/s/[slug]/public-salon.module.css");
  assert.match(css, /\.templateRose \.infoIntro h2\{color:#252823\}/);
});

function walk(dir) {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]);
}

test("no demo/Unsplash/third-party QR content remains in app or lib", () => {
  const files = [...walk("app"), ...walk("lib")].filter((f) => /\.(tsx?|mjs|css)$/.test(f));
  for (const file of files) {
    const src = read(file);
    assert.doesNotMatch(src, /unsplash|qrserver|isDemoSalon|DEMO_SERVICES|DEMO_CONTACT|OUR_WORK_IMAGES/i, file);
  }
  assert.equal(existsSync(join(root, "app/s/[slug]/salon-demo-content.ts")), false);
});

test("public origin is unified on MENUUN_PUBLIC_ORIGIN with salon.menuun.com default", () => {
  const origin = read("lib/public-origin.ts");
  assert.match(origin, /salon\.menuun\.com/);
  for (const file of ["app/layout.tsx", "app/robots.ts", "app/sitemap.ts"]) {
    const src = read(file);
    assert.match(src, /getMenuunPublicOrigin/, file);
    assert.doesNotMatch(src, /www\.menuun\.com|NEXT_PUBLIC_SITE_URL/, file);
  }
});

test("404 page exists with Arabic identity and English support", () => {
  const src = read("app/not-found.tsx");
  assert.match(src, /الصفحة غير موجودة/);
  assert.match(src, /Page not found/);
  assert.match(src, /menuun-logo/);
});

test("legacy template route redirects instead of serving broken page", () => {
  const html = read("templates/atelier-09/index.html");
  assert.match(html, /\/s\/atelier-09/);
  assert.doesNotMatch(html, /vercel\.app\/assets|simt\//);
  assert.ok(html.length < 6000);
});

test("security headers are configured", () => {
  const cfg = read("next.config.ts");
  for (const header of ["Content-Security-Policy", "Strict-Transport-Security", "X-Content-Type-Options", "Referrer-Policy", "Permissions-Policy", "frame-ancestors"]) {
    assert.match(cfg, new RegExp(header), header);
  }
});

test("batch1 migration covers publish/unpublish, owner protection, slugs, rate limit, consent, private media, AI usage", () => {
  const files = readdirSync(join(root, "supabase/migrations")).filter((f) => f.includes("batch1"));
  assert.equal(files.length, 1);
  const sql = read(join("supabase/migrations", files[0]));
  assert.match(sql, /kphypflbkbcvgcaupxxm/);
  assert.doesNotMatch(sql, /ublxptcqefujkbeepylc/);
  for (const needle of [
    "unpublish_salon_site", "PUBLISH_NOT_READY", "MEDIA_CONSENT_REQUIRED", "media_consent_at",
    "is_salon_owner", "OWNER_PROTECTED", "RESERVED_SALON_SLUG", "SALON_LIMIT_REACHED",
    "BOOKING_RATE_LIMITED", "expire_stale_pending", "booking_rate_events",
    "ai_usage_events", "claim_ai_usage", "record_ai_usage",
    "set public = false",
  ]) assert.match(sql, new RegExp(needle), needle);
  for (const slug of RESERVED_SLUGS) assert.ok(sql.includes(`'${slug}'`), `reserved slug in SQL: ${slug}`);
});

test("studio wires publish/unpublish panel and consent-gated media uploads", () => {
  const owner = read("app/owner/page.tsx");
  assert.match(owner, /PublishPanel/);
  const panel = read("app/owner/publish-panel.tsx");
  assert.match(panel, /publish_salon_site/);
  assert.match(panel, /unpublish_salon_site/);
  assert.match(panel, /p_media_consent/);
  const media = read("app/owner/media-editor.tsx");
  assert.match(media, /mediaConsent/);
});

test("assistant route enforces guard, per-salon cap and usage recording", () => {
  const route = read("app/api/public-salon-assistant/route.ts");
  assert.match(route, /validateAssistantAnswer/);
  assert.match(route, /claim_ai_usage/);
  assert.match(route, /record_ai_usage/);
});

test("salon page emits JSON-LD and canonical on public origin", () => {
  const page = (read("app/s/[slug]/page.tsx") + read("app/s/[slug]/public-salon-view.tsx"));
  assert.match(page, /application\/ld\+json/);
  assert.match(page, /LocalBusiness/);
  assert.match(page, /getMenuunPublicOrigin/);
});

test("logo no longer says restaurant menu", () => {
  for (const file of ["assets/brand/menuun/final/menuun-logo-ar.svg", "assets/brand/menuun/menuun-logo-ar.svg"]) {
    const svg = read(file);
    assert.doesNotMatch(svg, /للمطاعم والكافيهات/);
    assert.match(svg, /الصالونات/);
  }
});
