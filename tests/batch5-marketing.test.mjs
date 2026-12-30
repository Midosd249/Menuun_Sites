// Batch 5 marketing page contract:
//  * every price/limit/trial number on the page comes from lib/plans.mjs
//    (no duplicated literals in app/page.tsx),
//  * the live example is honestly labelled a demo, not a paying customer,
//  * no forbidden claims (fake customers/ratings/growth, deposits, online
//    payment gateway, ZATCA, automatic WhatsApp),
//  * accessibility basics live in the CSS module (44px targets, reduced
//    motion, focus-visible).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PLANS,
  TRIAL_DAYS,
  MANAGED_SETUP,
  buildPlatformWhatsAppUrl,
} from "../lib/plans.mjs";

const page = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
const css = readFileSync(
  new URL("../app/marketing.module.css", import.meta.url),
  "utf8",
);

test("plans contract: published final prices and specialist limits", () => {
  assert.equal(TRIAL_DAYS, 14);
  assert.deepEqual(
    PLANS.map((plan) => [plan.key, plan.price_sar_monthly, plan.max_specialists]),
    [
      ["solo", 59, 1],
      ["small", 119, 5],
      ["growth", 189, 10],
    ],
  );
  for (const plan of PLANS) assert.equal(plan.price_is_final, true);
  assert.equal(MANAGED_SETUP.label_ar, "اطلب عرضاً");
  assert.equal(MANAGED_SETUP.price_sar, null);
});

test("marketing page imports pricing from lib/plans and duplicates no numbers", () => {
  assert.match(page, /from "@\/lib\/plans\.mjs"/);
  for (const name of ["PLANS", "TRIAL_DAYS", "MANAGED_SETUP", "buildPlatformWhatsAppUrl"]) {
    assert.ok(page.includes(name), `page must use ${name} from lib/plans.mjs`);
  }
  assert.match(page, /plan\.price_sar_monthly/);
  assert.match(page, /plan\.max_specialists/);
  assert.match(page, /PLANS\[0\]\?\.features/);
  // No price or trial-length literal may be hard-coded in the page.
  assert.doesNotMatch(page, /\b(59|119|189)\b/);
  assert.doesNotMatch(page, /\b14\b/);
  // Final-price wording in both languages; no VAT claim anywhere
  // (readiness close: receipt is not a ZATCA e-invoice).
  assert.match(page, /السعر النهائي/);
  assert.match(page, /final price/i);
  assert.doesNotMatch(page, /شامل الضريبة/);
  assert.doesNotMatch(page, /VAT included/);
  // Trial without a card, in both languages.
  assert.match(page, /بلا بطاقة/);
  assert.match(page, /no card/i);
});

test("live example is honestly labelled a demo, not a paying customer", () => {
  assert.match(page, /مثال حي: أتيليه 09 — صالون تجريبي \(ديمو\) وليس عميلاً دافعاً/);
  assert.match(page, /Live example: Atelier 09 — a demo salon, not a paying customer/);
  // Source occurrences: hero CTA, the template-card map (renders 3 cards),
  // and the final CTA.
  const demoLinks = page.match(/href="\/s\/atelier-09"/g) ?? [];
  assert.ok(demoLinks.length >= 3, "hero, template cards and final CTA link to the live demo");
  assert.match(page, /templateCards\.map/);
  for (const name of ["Forge Men", "Oasis", "Atelier", "The Majlis Edit"]) {
    assert.ok(page.includes(name), `template card missing: ${name}`);
  }
});

test("no forbidden marketing claims", () => {
  assert.doesNotMatch(page, /ZATCA|زاتكا|فاتورة إلكترونية/);
  assert.doesNotMatch(page, /عربون|deposit/i);
  assert.doesNotMatch(page, /تقييمات عملائنا|آراء عملائنا|testimonial|rated \d|نجوم/);
  assert.doesNotMatch(page, /نمو \d|٪ نمو|% growth|عميل يثق|صالون يثق|trusted by \d/);
  assert.doesNotMatch(page, /ادفع أونلاين|الدفع الإلكتروني متاح|pay online|online checkout/i);
  // Honest payment position is stated, not hidden.
  assert.match(page, /لا تعرض المنصة حاليًا بوابة دفع إلكتروني/);
  assert.match(page, /There is no online payment gateway at present/);
  assert.match(page, /تحويلاً بنكياً|bank transfer/i);
  // Reminders are manual one-tap, never claimed automatic.
  assert.match(page, /يدوية بضغطة — ليست تلقائية/);
  assert.match(page, /Manual, one tap — not automatic/);
  assert.doesNotMatch(page, /تذكيرات تلقائية|automatic reminders/i);
});

test("managed setup promise and quote CTA are present in both languages", () => {
  assert.match(page, /خلال 48 ساعة من اكتمال/);
  assert.match(page, /within 48 hours of receiving complete data/);
  assert.match(page, /MANAGED_SETUP\.label_ar/);
  assert.match(page, /MANAGED_SETUP\.label_en/);
});

test("platform WhatsApp degrades honestly when the number is absent", () => {
  assert.equal(buildPlatformWhatsAppUrl("hello", ""), null);
  assert.equal(buildPlatformWhatsAppUrl("hello", undefined) === null ||
    /^https:\/\/wa\.me\/\d+/.test(buildPlatformWhatsAppUrl("hello", undefined)), true);
  // The page must branch on a null href instead of fabricating a number.
  assert.match(page, /activationHref \?/);
  assert.match(page, /managedHref \?/);
  assert.doesNotMatch(page, /wa\.me\/\d/);
});

test("real batch 1-4 features are the ones being sold", () => {
  for (const phrase of [
    "صفحة صالون وحجز مباشر",
    "تقويم مواعيد وإجراءات كاملة",
    "جدولة مختصين",
    "سجل عملاء محمي",
    "رابط إدارة للعميل",
    "تذكيرات واتساب بضغطة",
    "أدوار فريق ودعوات",
    "Salon page & direct booking",
    "Protected client record",
    "Client manage link",
    "Team roles & invitations",
  ]) {
    assert.ok(page.includes(phrase), `missing real feature copy: ${phrase}`);
  }
});

test("CSS module: touch targets, reduced motion, focus, responsive", () => {
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /min-height: 44px/);
  assert.match(css, /min-height: 52px/); // primary CTAs
  assert.match(css, /@media \(max-width: 600px\)/);
  // No external assets from the marketing stylesheet.
  assert.doesNotMatch(css, /url\(https?:/);
  assert.doesNotMatch(page, /https?:\/\/(?!wa\.me)/);
});
