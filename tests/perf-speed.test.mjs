import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const salonPage = read("app/s/[slug]/page.tsx");
const vercel = JSON.parse(read("vercel.json"));

test("functions run in Seoul (icn1), next to the Supabase database", () => {
  assert.deepEqual(vercel.regions, ["icn1"]);
});

test("public salon data is cached by volatility with a per-salon tag", () => {
  assert.match(salonPage, /unstable_cache/);
  assert.match(salonPage, /"public-salon-core", slug/);
  assert.match(salonPage, /revalidate: 300, tags: \["salon:" \+ slug\]/);
  assert.match(salonPage, /"public-salon-volatile", slug/);
  assert.match(salonPage, /revalidate: 60, tags: \["salon:" \+ slug\]/);
  // Publish/active filters live inside the cached fetch.
  assert.match(salonPage, /\.eq\("slug",slug\)\.eq\("is_active",true\)\.eq\("is_published",true\)/);
  assert.match(salonPage, /\.eq\("is_public",true\)\.eq\("is_active",true\)/);
});

test("public reads use the anonymous cookie-free client; preview stays member-checked", () => {
  const pub = read("lib/supabase/public.ts");
  assert.match(pub, /persistSession: false/);
  assert.match(pub, /autoRefreshToken: false/);
  assert.doesNotMatch(pub, /next\/headers/);
  // Template preview + membership remain outside the cache on the
  // cookie-bound server client.
  assert.match(salonPage, /const authDb = await createSupabaseServerClient\(\)/);
  assert.match(salonPage, /salon_members/);
  // Media signing is per-request, outside the cache.
  assert.match(salonPage, /const mediaDb = createSupabasePublicClient\(\)/);
  assert.match(salonPage, /createSignedUrls\(paths, 3600\)/);
});

test("revalidate endpoint requires membership or the webhook secret", () => {
  const route = read("app/api/revalidate-salon/route.ts");
  assert.match(route, /SALON_REVALIDATE_SECRET/);
  assert.match(route, /timingSafeEqual/);
  assert.match(route, /getClaims/);
  assert.match(route, /salon_members/);
  assert.match(route, /revalidateTag\("salon:" \+ /);
  assert.match(route, /status: 401/);
  assert.match(route, /status: 403/);
});

test("sitemap regenerates hourly, demo media answers 304 from a memo", () => {
  assert.match(read("app/sitemap.ts"), /export const revalidate = 3600/);
  const demo = read("app/api/demo-media/[file]/route.ts");
  assert.match(demo, /if-none-match/);
  assert.match(demo, /status: 304/);
  assert.match(demo, /const cache = new Map/);
});

test("only first-paint font weights preload, arabic subsets only", () => {
  const fonts = read("app/fonts.ts");
  assert.equal((fonts.match(/preload: true/g) || []).length, 2);
  // Plex 400+600 (body + buttons/nav) and Cairo 700 arabic only;
  // the Cairo latin subset must not preload on Arabic pages.
  assert.match(fonts, /weight: \["400", "600"\]/);
  const cairoPreload = fonts.slice(fonts.indexOf("export const cairo ="), fonts.indexOf("export const cairoExtra"));
  assert.match(cairoPreload, /subsets: \["arabic"\]/);
  assert.doesNotMatch(cairoPreload, /latin/);
});

test("marketing bundle carries no Supabase client and prefetches internal links", () => {
  const page = read("app/page.tsx");
  assert.doesNotMatch(page, /supabase/);
  assert.match(page, /import Link from "next\/link"/);
  assert.match(page, /<Link[^>]*href="\/signup\/"/);
});

test("studio tabs switch via history and heavy sections are dynamic", () => {
  const owner = read("app/owner/page.tsx");
  assert.match(owner, /window\.history\.pushState/);
  assert.doesNotMatch(owner, /router\.push\(href/);
  assert.match(owner, /dynamic\(\(\) => import\("\.\/appointments"\)/);
  assert.match(owner, /dynamic\(\(\) => import\("\.\/batch8\/studio"\)/);
  assert.match(owner, /dynamic\(\(\) => import\("\.\/media-editor"\)/);
  assert.match(owner, /OwnerTabSkeleton/);
});

test("booking slots wait until the booking section is near", () => {
  const booking = read("app/s/[slug]/booking-form.tsx");
  assert.match(booking, /IntersectionObserver/);
  assert.match(booking, /nearBooking/);
  const view = read("app/s/[slug]/public-salon-view.tsx");
  assert.match(view, /dynamic\(\(\) => import\("\.\/ai-assistant"\)/);
  assert.match(view, /dynamic\(\(\) => import\("\.\/qr-share"\)/);
});

test("upload compression caps dimensions per surface", async () => {
  const { scaledDimensions, IMAGE_CAPS } = await import("../lib/image-size.mjs");
  assert.deepEqual(scaledDimensions(4000, 3000, 1600), { width: 1600, height: 1200, resized: true });
  assert.deepEqual(scaledDimensions(600, 400, 800), { width: 600, height: 400, resized: false });
  assert.deepEqual(scaledDimensions(1000, 4000, 800), { width: 200, height: 800, resized: true });
  assert.equal(IMAGE_CAPS.logo, 1600);
  assert.equal(IMAGE_CAPS.hero, 1600);
  assert.equal(IMAGE_CAPS.service, 800);
  assert.equal(IMAGE_CAPS.barber, 800);
  assert.equal(IMAGE_CAPS.gallery, 1200);
  const editor = read("app/owner/media-editor.tsx");
  assert.match(editor, /compressImageFile\(file, IMAGE_CAPS\.logo\)/);
  assert.match(editor, /compressImageFile\(file, IMAGE_CAPS\.gallery\)/);
  const compress = read("lib/image-compress.ts");
  assert.match(compress, /image\/webp/);
  assert.match(compress, /return file;/);
});

test("slug change invalidates old and new slugs, verified server-side", () => {
  const route = read("app/api/revalidate-salon/route.ts");
  assert.match(route, /previousSlug/);
  assert.match(route, /salon_slug_redirects/);
  assert.match(route, /unknown_previous_slug/);
  assert.match(route, /slugs: done/);
  const owner = read("app/owner/page.tsx");
  assert.match(owner, /const previousSlug = salon\.slug;/);
  assert.match(owner, /requestSalonRevalidateVerified\(\{\s*salonId: salon\.id, slug, previousSlug,/);
});

test("unpublish waits for verified invalidation, warns honestly on failure", () => {
  const panel = read("app/owner/publish-panel.tsx");
  assert.match(panel, /await requestSalonRevalidateVerified\(\{ slug: salon\.slug \}\)/);
  assert.match(panel, /unpublishedCacheWarning/);
  const notices = read("lib/publish-notice.mjs");
  assert.match(notices, /حتى ٥ دقائق/);
  assert.match(notices, /up to 5 minutes/);
});

test("hero video, deposit and review visibility saves invalidate the cache", () => {
  assert.ok((read("app/owner/hero-video-editor.tsx").match(/requestSalonRevalidate\(\{ salonId \}\)/g) || []).length >= 4);
  assert.match(read("app/owner/deposit-settings.tsx"), /requestSalonRevalidate\(\{ salonId \}\)/);
  assert.ok((read("app/owner/batch8/studio.tsx").match(/requestSalonRevalidate\(\{ salonId \}\)/g) || []).length >= 3);
});

test("garbage slugs never reach the cache or volatile RPCs", () => {
  assert.match(salonPage, /SALON_SLUG_RE = \/\^\[a-z0-9\]\[a-z0-9-\]\{0,62\}\$\//);
  assert.match(salonPage, /if \(!isClaimableSlug\(slug\)\) return null;/);
  const coreAt = salonPage.indexOf("const core = await getSalonCore(slug);");
  const volatileAt = salonPage.indexOf("const volatile = await getSalonVolatile(slug);");
  assert.ok(coreAt >= 0 && volatileAt > coreAt, "volatile only after core confirms");
  assert.doesNotMatch(salonPage, /Promise\.all\(\[getSalonCore/);
});

test("demo media allowlist uses own properties only", () => {
  const demo = read("app/api/demo-media/[file]/route.ts");
  assert.match(demo, /Object\.hasOwn\(DEMO_MEDIA, file\)/);
});

test("booking skeleton is realistic-height and chooseService focus survives chunk load", () => {
  const view = read("app/s/[slug]/public-salon-view.tsx");
  assert.match(view, /bookingSkeleton/);
  assert.doesNotMatch(view, /minHeight: 420/);
  assert.match(view, /attempts <= 40/);
  assert.match(view, /preloadBookingForm/);
  const css = read("app/s/[slug]/public-salon.module.css");
  assert.match(css, /\.bookingSkeleton\{min-height:1160px\}/);
});

test("QR button paints immediately; only the panel is dynamic", () => {
  const view = read("app/s/[slug]/public-salon-view.tsx");
  assert.match(view, /مشاركة الصفحة ↗/);
  assert.match(view, /Share this page ↗/);
  assert.doesNotMatch(view, /disabled>…<\/button>/);
  const qr = read("app/s/[slug]/qr-share.tsx");
  assert.doesNotMatch(qr, /shareButton/);
});

test("AI placeholder matches the real launcher geometry and label", () => {
  const view = read("app/s/[slug]/public-salon-view.tsx");
  assert.match(view, /AiLauncherPlaceholder/);
  assert.match(view, /menuun-ai-ph/);
  assert.match(view, /اسألنا/);
  assert.match(view, /height:56px/);
});

test("loading skeletons match page background/shape; studio mobile has no sidebar", () => {
  assert.match(read("app/loading.tsx"), /#f7f6f1/);
  assert.match(read("app/s/[slug]/loading.tsx"), /#171815/);
  const owner = read("app/owner/loading.tsx");
  assert.match(owner, /menuun-owner-skel-side\{display:none\}/);
  assert.match(owner, /menuun-owner-skel-bottom/);
  assert.match(read("app/booking/[token]/loading.tsx"), /min\(560px,100%\)/);
});

test("overview panels preload and use matched-height skeletons", () => {
  const owner = read("app/owner/page.tsx");
  assert.match(owner, /overview: \[\s*\(\) => import\("\.\/reminders"\), \(\) => import\("\.\/push-panel"\),\s*\(\) => import\("\.\/notifications-stats"\)/);
  assert.match(owner, /panelSkeleton\(460\)/);
  assert.match(owner, /panelSkeleton\(240\)/);
  assert.match(owner, /requestIdleCallback/);
});

test("every navigation entry preloads its destination chunk", () => {
  const owner = read("app/owner/page.tsx");
  assert.match(owner, /preloadTab\(next\.tab, next\.section\)/);
  assert.match(owner, /SECTION_PRELOADS/);
  assert.match(owner, /onPreload=\{\(\) => preloadTab\("appointments"\)\}/);
  assert.match(owner, /onMouseEnter=\{\(\) => preloadTab\("settings", section\)\}/);
  assert.match(owner, /onMouseEnter=\{\(\) => preloadTab\("appointments", "clients"\)\}/);
});

test("deferred payments show honest loading, never false not-enabled", () => {
  const owner = read("app/owner/page.tsx");
  assert.match(owner, /const \[paymentsLoading, setPaymentsLoading\] = useState\(true\)/);
  assert.match(owner, /t\.paymentLoading/);
  assert.match(owner, /الدفع: جارٍ التحميل…/);
  const sheet = read("app/owner/appointments-sheet.tsx");
  assert.match(sheet, /props\.paymentsLoading \?/);
  assert.match(sheet, /t\.paymentLoading/);
});
