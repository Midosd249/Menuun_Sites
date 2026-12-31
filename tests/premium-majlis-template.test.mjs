import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const page = (read("app/s/[slug]/page.tsx") + read("app/s/[slug]/public-salon-view.tsx"));
const css = read("app/s/[slug]/public-salon.module.css");
const picker = read("app/owner/template-picker.tsx");
const wizard = read("app/owner/activation-wizard.tsx");
const marketing = read("app/page.tsx") + read("app/home-copy-en.ts");
const globals = read("app/globals.css");
const marketingCss = read("app/marketing.module.css");
const contrast = read("scripts/check-contrast.mjs");
const migration = read("supabase/migrations/20270108090000_premium_majlis_template.sql");
const plans = await import("../lib/plans.mjs");

test("majlis key is consistent across picker, wizard, preview list and DB CHECK", () => {
  assert.match(picker, /id: "majlis", name: "The Majlis Edit"/);
  assert.match(wizard, /id: "majlis", name: "The Majlis Edit"/);
  assert.match(page, /\["atelier","oasis","rose","majlis"\]\.includes\(requestedTemplate\)/);
  assert.match(migration, /check \(template_key in \('atelier', 'oasis', 'rose', 'majlis'\)\)/);
  // Explicit class branch before the Atelier else (silent-fallback guard).
  assert.match(page, /activeTemplate==="majlis"\?styles\.templateMajlis:styles\.templateAtelier/);
});

test("majlis structure: ritual strip, documentary menu, sticky booking bar", () => {
  assert.match(page, /activeTemplate==="majlis" && <section className=\{styles\.majlisRitual\}/);
  for (const n of ["٠١", "٠٢", "٠٣", "01", "02", "03"]) assert.ok(page.includes(`"${n}"`), n);
  assert.match(read("app/s/[slug]/mobile-booking-bar.tsx"), /styles\.mobileBar/);
  const layer = css.split("PREMIUM TEMPLATE 4")[1];
  assert.ok(layer, "majlis CSS layer missing");
  assert.match(layer, /\.templateMajlis\{[^}]*--tpl-bg:#F3EEE6/);
  assert.match(layer, /\.templateMajlis\{[^}]*--tpl-accent:#24382E/);
  assert.match(layer, /--majlis-copper:#7C4F28/);
  // Documentary menu: rows, not cards; thumbnails off.
  assert.match(layer, /\.templateMajlis \.service\{display:grid/);
  assert.match(layer, /\.templateMajlis \.serviceImage\{display:none\}/);
  // Sticky bar only on phones; generic fixed hero actions stood down.
  assert.match(layer, /\.mobileBar\{display:none\}/);
  assert.match(layer, /\.templateMajlis \.hero \.heroActions\{position:static/);
  assert.match(layer, /\.mobileBar\{position:fixed/);
  // Calm motion with a reduced-motion off switch; 44px+ targets.
  assert.match(layer, /@keyframes majlisRise/);
  assert.match(layer, /prefers-reduced-motion:reduce\)\{\s*\.templateMajlis \.heroCopy/);
  assert.match(layer, /\.mobileBar a\{[^}]*min-height:52px/);
  // Sparse-content empty states are designed, not broken.
  assert.match(layer, /\.templateMajlis \.empty\{/);
  assert.match(layer, /\.templateMajlis \.artCard\{/);
});

test("majlis layer never restyles the three live templates", () => {
  const layer = css.split("PREMIUM TEMPLATE 4")[1];
  // The shared mobile booking bar skins for the other templates live
  // after this layer by design (fixes-group); nothing else may.
  for (const other of [".templateAtelier", ".templateOasis", ".templateRose"]) {
    for (const line of layer.split("\n")) {
      if (line.includes(other)) {
        assert.match(line, /\.mobileBar|\.groupPerson/, `majlis layer restyles ${other}: ${line}`);
      }
    }
  }
});

test("growth gate: plans mirror, picker lock with open preview, wizard locked", () => {
  assert.deepEqual(plans.PLANS.map((p) => [p.key, p.premium_templates]),
    [["solo", false], ["small", false], ["growth", true]]);
  assert.equal(plans.PREMIUM_TEMPLATE_PLAN_KEY, "growth");
  assert.match(plans.subscriptionErrorMessage("TEMPLATE_PLAN_REQUIRED"), /نمو/);
  // Picker: preview link for every card incl. majlis; save locked only
  // when switching into majlis on a known non-growth plan.
  assert.match(picker, /menuun-template-preview-link/);
  assert.match(picker, /majlisLocked/);
  assert.match(picker, /planIncludesPremiumTemplates\(planKey\)/);
  assert.match(picker, /confirmed !== "majlis"/); // grandfather re-save
  assert.match(picker, /بريميوم — باقة نمو/);
  assert.match(wizard, /id: "majlis"[\s\S]*?locked: true/);
});

test("migration: salons ref only, idempotent CHECK + trigger, grandfather", () => {
  assert.match(migration, /kphypflbkbcvgcaupxxm/);
  assert.doesNotMatch(migration, /ublxptcqefujkbeepylc/);
  assert.match(migration, /drop constraint if exists salons_template_key_check/);
  assert.match(migration, /create or replace function private\.enforce_premium_template_gate\(\)/);
  assert.match(migration, /drop trigger if exists salons_premium_template_gate/);
  assert.match(migration, /before insert or update of template_key on public\.salons/);
  assert.match(migration, /raise exception 'TEMPLATE_PLAN_REQUIRED'/);
  assert.match(migration, /old\.template_key = 'majlis'/); // grandfather
  assert.match(migration, /subscription_effective_plan_key\(ss\) = 'growth'/);
  assert.match(migration, /NOT applied/);
});

test("marketing is honest about four templates and the growth gate", () => {
  assert.doesNotMatch(marketing, /القوالب الثلاثة|ثلاث هويات|three templates|All three templates|Three live/);
  assert.match(marketing, /أربع هويات تصميم فعلية/);
  assert.match(marketing, /Four live design directions/);
  assert.match(marketing, /The Majlis Edit/);
  assert.match(marketing, /plan\.premium_templates/);
  assert.match(marketingCss, /\.artMajlis \{/);
  assert.match(marketingCss, /\.templateGrid \{ display: grid; grid-template-columns: repeat\(2, 1fr\)/);
  assert.match(globals, /\.menuun-template-majlis \.menuun-template-preview\{background:#F3EEE6/);
  assert.match(globals, /\.menuun-template-grid\{display:grid;grid-template-columns:repeat\(2,/);
});

test("majlis contrast pairs are gated at 4.5:1", () => {
  const pairs = contrast.match(/label: "majlis [^"]+"/g) ?? [];
  assert.ok(pairs.length >= 12, `expected >=12 majlis pairs, got ${pairs.length}`);
});

const reviews = read("app/owner/batch8/reviews.tsx");
const batch8Css = read("app/owner/batch8/batch8.module.css");
const majlisBar = read("app/s/[slug]/mobile-booking-bar.tsx");
const aiAssistant = read("app/s/[slug]/ai-assistant.tsx");
const aiCss = read("app/s/[slug]/ai-assistant.module.css");
const bookingForm = read("app/s/[slug]/booking-form.tsx");
const numbers = await import("../lib/public-numbers.mjs");

test("reviews: majlis variant is square/documentary, other templates untouched", () => {
  assert.match(page, /variant=\{activeTemplate==="majlis" \? "majlis" : undefined\}/);
  assert.match(reviews, /variant\?: "majlis"/);
  assert.match(reviews, /styles\.majlisPanel/);
  const layer = batch8Css.split(".majlisPanel {")[1];
  assert.ok(layer, "majlisPanel layer missing");
  assert.match(layer, /border-radius: 2px/);
  assert.match(layer, /max-width: 1080px/);
  assert.match(batch8Css, /\.majlisPanel \.reviewCard \{[^}]*border-radius: 0/);
  assert.match(batch8Css, /@media \(min-width: 900px\) \{\s*\.majlisPanel \{[^}]*grid-template-columns: 1fr 1fr/);
  // Default panel keeps its rounded dress for the three live templates.
  assert.match(batch8Css, /\.publicPanel \{\n  background: var\(--bone\); border: 1px solid var\(--line\);\n  border-radius: 20px/);
});

test("one numeral system per language; English price is Latin SAR", () => {
  // Arabic: Arabic-Indic digits + ر.س. — English: Latin + SAR.
  assert.match(numbers.fmtPublicMoney(120, "SAR", "ar"), /١٢٠/);
  assert.match(numbers.fmtPublicMoney(120, "SAR", "ar"), /ر\.س/);
  assert.equal(numbers.fmtPublicMoney(120, "SAR", "en").replace(/[\u200e\u200f\s]/g, " "), "SAR 120");
  assert.doesNotMatch(numbers.fmtPublicMoney(120, "SAR", "en"), /[٠-٩]|ر\.س/);
  assert.equal(numbers.fmtPublicNum(45, "ar"), "٤٥");
  assert.equal(numbers.fmtPublicNum(45, "en"), "45");
  assert.equal(numbers.fmtPublicIndex(1, "ar"), "٠١");
  assert.equal(numbers.fmtPublicIndex(1, "en"), "01");
  assert.equal(numbers.fmtPublicClock("09:00:00", "ar"), "٠٩:٠٠");
  assert.equal(numbers.fmtPublicClock("21:30", "en"), "21:30");
  assert.match(numbers.fmtPublicDate("2026-12-31", "ar"), /٣١/);
  assert.match(numbers.fmtPublicDate("2026-12-31", "en"), /31/);
  // Page + booking form route every rendered number through the module
  // (no raw duration/index/hours, no always-Arabic money).
  assert.doesNotMatch(page, /NumberFormat\("ar-SA"/);
  assert.doesNotMatch(page, /\{service\.duration_minutes\}|\{groomPackage\.duration_minutes\}/);
  assert.doesNotMatch(page, /padStart\(2,"0"\)/);
  assert.match(page, /fmtPublicClock\(h\.opens_at/);
  assert.doesNotMatch(bookingForm, /\{service\.duration_minutes\}|\{selectedService\.duration_minutes\}|\{confirmation\.durationMinutes\}/);
  assert.match(bookingForm, /fmtPublicDate\(date, language\)/);
  assert.match(bookingForm, /ar-SA-u-ca-gregory/);
});

test("sticky bar appears only past the hero; AI launcher always clears it", () => {
  assert.match(majlisBar, /IntersectionObserver/);
  assert.match(majlisBar, /getElementById\("home"\)/);
  assert.match(majlisBar, /boundingClientRect\.top < 0/);
  assert.match(majlisBar, /useState\(false\)/); // server-rendered hidden, no flash
  assert.match(majlisBar, /tabIndex=\{visible \? 0 : -1\}/);
  assert.match(majlisBar, /<SalonAiAssistant slug=\{slug\} language=\{language\} \/>/);
  assert.match(page, /<MobileBookingBar /);
  const layer = css.split("PREMIUM TEMPLATE 4")[1];
  assert.match(layer, /\.mobileBar\{position:fixed[^}]*visibility:hidden/);
  assert.match(layer, /\.mobileBarVisible\{transform:none;opacity:1;visibility:visible/);
  assert.match(layer, /\.mobileBar,\.mobileBarVisible\{transition:none\}/);
  // AI launcher: constant 96px phone lift in globals.css clears the
  // 77px bar (measured in QA) and never covers the hero buttons.
  assert.match(globals, /\[class\*="ai-assistant_root"\]\{bottom:calc\(96px/);
  assert.doesNotMatch(aiAssistant, /rootMajlis|lifted/);
  assert.doesNotMatch(aiCss, /rootMajlis/);
  // Service-menu column capped on desktop.
  assert.match(layer, /\.templateMajlis \.services,[\s\S]*?max-width:1080px/);
});

test("picker gate mirrors the trigger: growth AND trial/active", () => {
  assert.match(picker, /row\.effective_status/);
  assert.match(picker, /subscription\.effectiveStatus === "trial" \|\| subscription\.effectiveStatus === "active"/);
  assert.match(picker, /majlisSaveLocked/);
  // Retry cannot re-fire a plan-locked save; refusal reads as an error
  // (the old TPL- sniff missed TEMPLATE_PLAN_REQUIRED).
  assert.match(picker, /failedChoice === "majlis" && majlisSaveLocked/);
  assert.match(picker, /noticeKind === "error" \? "#9b2c2c"/);
  assert.doesNotMatch(picker, /notice\.includes\("TPL-"\)/);
});

test("migration documents the admin bypass and its SQL-editor limit", () => {
  assert.match(migration, /insert into private\.platform_admins/);
  assert.match(migration, /does NOT bypass/);
  assert.match(migration, /disable trigger salons_premium_template_gate/);
  const pgtap = read("supabase/tests/template_access.test.sql");
  assert.match(pgtap, /select plan\(17\);/);
  for (const label of [
    "growth active owner can save majlis",
    "growth trial owner can save majlis",
    "grandfather: expired growth re-saves majlis",
    "expired growth cannot switch back to majlis",
    "platform admin manager bypasses majlis gate",
    "insert with majlis refused without growth",
  ]) assert.ok(pgtap.includes(label), label);
});
