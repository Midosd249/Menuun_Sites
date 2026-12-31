import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
// English copy is lazy-loaded from its own module (first-load budget).
const appWithEn = app + readFileSync(new URL("../app/home-copy-en.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
const plan = readFileSync(new URL("../docs/roadmap/public-platform-foundation.md", import.meta.url), "utf8");
const staticCopy = readFileSync(new URL("../scripts/copy-static.mjs", import.meta.url), "utf8");
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const nextConfig = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");
const vercelConfig = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));

test("public homepage includes the main product story and core sections", () => {
  for (const phrase of ["hero", "benefits", "how-it-works", "templates", "faq", "final-cta"]) {
    assert.ok(appWithEn.includes(phrase), `missing public site section: ${phrase}`);
  }
  assert.match(appWithEn, /appointment-led businesses|أعمال الخدمات/);
});

test("account entry points are honest and do not fake account creation", () => {
  assert.match(appWithEn, /\/login\//);
  assert.match(appWithEn, /\/signup\//);
  // The marketing page links to the real account pages and carries
  // no auth client of its own; the honest no-fake-creation copy
  // lives on the signup form itself.
  assert.doesNotMatch(appWithEn, /supabase/);
  const signupForm = readFileSync(new URL("../app/signup/signup-form.tsx", import.meta.url), "utf8");
  assert.match(signupForm, /signUp/);
  assert.doesNotMatch(appWithEn, /passwordHash|service_role|SUPABASE_SERVICE_ROLE_KEY/);
});

test("private owner workspace is rendered dynamically for request-time auth", () => {
  const ownerLayout = readFileSync(new URL("../app/owner/layout.tsx", import.meta.url), "utf8");
  assert.match(ownerLayout, /export const dynamic = "force-dynamic"/);
});

test("the Next.js page is safe to render on the server", () => {
  assert.match(appWithEn, /^"use client";/);
  assert.doesNotMatch(appWithEn, /window\.location\.pathname/);
  assert.match(layout, /metadataBase/);
  assert.match(layout, /lang=\{locale\} dir=\{locale === "ar" \? "rtl" : "ltr"\}/);
  assert.match(readFileSync(new URL("../app/login/page.tsx", import.meta.url), "utf8"), /robots: \{ index: false, follow: false \}/);
  assert.match(readFileSync(new URL("../app/signup/page.tsx", import.meta.url), "utf8"), /robots: \{ index: false, follow: false \}/);
});

test("Arabic RTL and English LTR are explicit in the client experience", () => {
  assert.match(appWithEn, /dir = lang === "ar" \? "rtl" : "ltr"/);
  assert.match(appWithEn, /^  ar:/m);
  assert.match(app, /import\("\.\/home-copy-en"\)/);
});

test("responsive, focus-visible, and reduced-motion styles exist", () => {
  assert.match(styles, /@media\(max-width:780px\)/);
  assert.match(styles, /prefers-reduced-motion/);
  assert.match(styles, /:focus-visible/);
  assert.doesNotMatch(styles, /align-items:end/, "avoid unsupported CSS end alignment values");
});

test("Next.js owns the owner workspace and retained Atelier route stays static", () => {
  assert.ok(pkg.dependencies.next, "Next.js dependency is required");
  assert.equal(vercelConfig.framework, "nextjs", "Vercel must use the Next.js framework adapter");
  assert.equal(vercelConfig.outputDirectory, ".next", "Vercel output directory must match the Next.js build directory");
  assert.equal("vite" in pkg.dependencies, false, "Vite must not remain the active build framework");
  assert.match(pkg.scripts.build, /next build/);
  const tsconfig = JSON.parse(readFileSync(new URL("../tsconfig.json", import.meta.url), "utf8"));
  assert.ok(tsconfig.exclude.includes("vite.config.ts"), "legacy Vite config must not be part of Next.js typecheck");
  assert.doesNotMatch(staticCopy, /"owner", "public\/owner"/);
  assert.match(staticCopy, /"templates", "public\/templates"/);
  assert.match(staticCopy, /assets\/brand\/menuun/);
  assert.doesNotMatch(nextConfig, /owner\/index\.html/);
  assert.match(readFileSync(new URL("../app/owner/page.tsx", import.meta.url), "utf8"), /TemplatePicker/);
  assert.match(nextConfig, /templates\/atelier-09\/index\.html/);
});

test("SEO discovery endpoints are implemented", () => {
  assert.ok(readFileSync(new URL("../app/robots.ts", import.meta.url), "utf8").includes("MetadataRoute.Robots"));
  assert.ok(readFileSync(new URL("../app/sitemap.ts", import.meta.url), "utf8").includes("MetadataRoute.Sitemap"));
});

test("the documented product boundary keeps authentication and booking honest", () => {
  assert.match(plan, /Phase 2 — Authentication and identity/);
  assert.match(plan, /Only Phase 1 is authorized/);
});

test("the public brand uses the complete Menuun logo and offers exactly four live owner templates", () => {
  assert.match(appWithEn, /menuun-logo-ar\.svg/);
  assert.match(appWithEn, /menuun-logo-en\.svg/);
  assert.match(appWithEn, /templateNames: \["المسرح", "لؤلؤة", "النصل", "المجلس"\]/);
  assert.doesNotMatch(appWithEn, /"Heritage", "Gallery"/);
  assert.match(styles, /template-grid\{display:grid;grid-template-columns:repeat\(2,/);
  assert.match(styles, /@keyframes menuun-rise/);
});

test("homepage refresh: interactive template skins reshape a mini phone in both languages", () => {
  const marketingCss = readFileSync(new URL("../app/marketing.module.css", import.meta.url), "utf8");
  // One shared selection drives hero phone + showcase phone, no reload.
  assert.match(appWithEn, /const \[templateIdx, setTemplateIdx\] = useState\(0\)/);
  assert.match(appWithEn, /<TemplatePhone t=\{t\} index=\{templateIdx\} \/>/);
  assert.match(appWithEn, /function TemplatePhone/);
  assert.match(appWithEn, /aria-pressed=\{templateIdx === index\}/);
  for (const skin of ["skinBlade", "skinLulua", "skinStage", "skinMajlis"]) {
    assert.ok(appWithEn.includes(skin), `missing skin wiring: ${skin}`);
    assert.ok(marketingCss.includes(`.${skin}`), `missing skin styles: ${skin}`);
  }
  // Men's first (Blade default), women's present and women-only (Lulua).
  assert.match(appWithEn, /صالون رجالي/);
  assert.match(appWithEn, /صالون نسائي/);
  assert.match(appWithEn, /قالب مخصص للصالونات النسائية فقط/);
  assert.match(appWithEn, /a template dedicated to women's salons only/);
});

test("homepage refresh: booking simulation is interactive, group-aware and honestly labelled", () => {
  const lazy = readFileSync(new URL("../app/home-lazy.tsx", import.meta.url), "utf8");
  assert.match(lazy, /id="try-booking"/);
  assert.match(lazy, /\[1, 2, 3, 4, 5, 6\]\.map/);
  // Lazy chunk keeps first load lean while still server-rendering.
  assert.match(app, /dynamic\(\s*\(\) => import\("\.\/home-lazy"\)/);
  assert.match(appWithEn, /حجز جماعي من شخصين إلى ستة/);
  assert.match(appWithEn, /Group booking for 2 to 6/);
  // The simulation must never pretend a real booking happened.
  assert.match(lazy, /محاكاة توضيحية فقط — لم يُنشأ أي حجز حقيقي/);
  assert.match(lazy, /Illustrative simulation only — no real booking was created/);
  assert.doesNotMatch(app + lazy, /fetch\(|XMLHttpRequest/);
});

test("homepage refresh: honest proof covers group, manage link, push, loyalty, reviews, reports and queue", () => {
  for (const phrase of [
    "رابط إدارة آمن للعميل",
    "إشعارات Push فورية",
    "ولاء يكافئ عودة عملائك",
    "تقييمات موثقة من زيارات حقيقية",
    "تقارير وعمولات على المحصّل فعلياً",
    "لوحة دور لشاشة الانتظار",
    "بلا أرقام هواتف ولا أسماء كاملة",
  ]) {
    assert.ok(appWithEn.includes(phrase), `missing honest proof: ${phrase}`);
  }
  // No invented social proof sneaks in with the refresh.
  assert.doesNotMatch(appWithEn, /testimonial|آراء عملائنا|تقييمات عملائنا|trusted by \d|عميل يثق|صالون يثق/);
});

test("homepage refresh: CSS-only motion with reduced-motion and no heavy assets", () => {
  const marketingCss = readFileSync(new URL("../app/marketing.module.css", import.meta.url), "utf8");
  assert.match(marketingCss, /@keyframes ticker/);
  assert.match(marketingCss, /@keyframes floaty/);
  assert.match(marketingCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(marketingCss, /animation: none !important/);
  assert.doesNotMatch(marketingCss, /url\(https?:/);
  assert.doesNotMatch(appWithEn, /framer-motion|gsap|lottie/i);
});
