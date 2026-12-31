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
// English copy is lazy-loaded from its own module (first-load budget).
const pageWithEn = page + readFileSync(new URL("../app/home-copy-en.ts", import.meta.url), "utf8");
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
  assert.match(pageWithEn, /from "@\/lib\/plans\.mjs"/);
  for (const name of ["PLANS", "TRIAL_DAYS", "MANAGED_SETUP", "buildPlatformWhatsAppUrl"]) {
    assert.ok(pageWithEn.includes(name), `page must use ${name} from lib/plans.mjs`);
  }
  assert.match(pageWithEn, /plan\.price_sar_monthly/);
  assert.match(pageWithEn, /plan\.max_specialists/);
  assert.match(pageWithEn, /PLANS\[0\]\?\.features/);
  // No price or trial-length literal may be hard-coded in the pageWithEn.
  assert.doesNotMatch(pageWithEn, /\b(59|119|189)\b/);
  assert.doesNotMatch(pageWithEn, /\b14\b/);
  // Final-price wording in both languages; no VAT claim anywhere
  // (readiness close: receipt is not a ZATCA e-invoice).
  assert.match(pageWithEn, /السعر النهائي/);
  assert.match(pageWithEn, /final price/i);
  assert.doesNotMatch(pageWithEn, /شامل الضريبة/);
  assert.doesNotMatch(pageWithEn, /VAT included/);
  // Trial without a card, in both languages.
  assert.match(pageWithEn, /بلا بطاقة/);
  assert.match(pageWithEn, /no card/i);
});

test("live example is honestly labelled a demo, not a paying customer", () => {
  assert.match(pageWithEn, /مثال حي: أتيليه 09 — صالون تجريبي \(ديمو\) وليس عميلاً دافعاً/);
  assert.match(pageWithEn, /Live example: Atelier 09 — a demo salon, not a paying customer/);
  // Source occurrences: hero CTA, the template-card map (renders 3 cards),
  // and the final CTA.
  const demoLinks = pageWithEn.match(/href="\/s\/atelier-09"/g) ?? [];
  assert.ok(demoLinks.length >= 3, "hero, template cards and final CTA link to the live demo");
  assert.match(pageWithEn, /templateCards\.map/);
  for (const name of ["النصل", "لؤلؤة", "المسرح", "المجلس"]) {
    assert.ok(pageWithEn.includes(name), `template card missing: ${name}`);
  }
});

test("no forbidden marketing claims", () => {
  assert.doesNotMatch(pageWithEn, /ZATCA|زاتكا|فاتورة إلكترونية/);
  assert.doesNotMatch(pageWithEn, /عربون|deposit/i);
  assert.doesNotMatch(pageWithEn, /تقييمات عملائنا|آراء عملائنا|testimonial|rated \d|نجوم/);
  assert.doesNotMatch(pageWithEn, /نمو \d|٪ نمو|% growth|عميل يثق|صالون يثق|trusted by \d/);
  assert.doesNotMatch(pageWithEn, /ادفع أونلاين|الدفع الإلكتروني متاح|pay online|online checkout/i);
  // Honest payment position is stated, not hidden.
  assert.match(pageWithEn, /لا تعرض المنصة حاليًا بوابة دفع إلكتروني/);
  assert.match(pageWithEn, /There is no online payment gateway at present/);
  assert.match(pageWithEn, /تحويلاً بنكياً|bank transfer/i);
  // Reminders are manual one-tap, never claimed automatic.
  assert.match(pageWithEn, /يدوية بضغطة — ليست تلقائية/);
  assert.match(pageWithEn, /Manual, one tap — not automatic/);
  assert.doesNotMatch(pageWithEn, /تذكيرات تلقائية|automatic reminders/i);
});

test("managed setup promise and quote CTA are present in both languages", () => {
  assert.match(pageWithEn, /خلال 48 ساعة من اكتمال/);
  assert.match(pageWithEn, /within 48 hours of receiving complete data/);
  assert.match(pageWithEn, /MANAGED_SETUP\.label_ar/);
  assert.match(pageWithEn, /MANAGED_SETUP\.label_en/);
});

test("platform WhatsApp degrades honestly when the number is absent", () => {
  assert.equal(buildPlatformWhatsAppUrl("hello", ""), null);
  assert.equal(buildPlatformWhatsAppUrl("hello", undefined) === null ||
    /^https:\/\/wa\.me\/\d+/.test(buildPlatformWhatsAppUrl("hello", undefined)), true);
  // The page must branch on a null href instead of fabricating a number.
  assert.match(pageWithEn, /activationHref \?/);
  assert.match(pageWithEn, /managedHref \?/);
  assert.doesNotMatch(pageWithEn, /wa\.me\/\d/);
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
    assert.ok(pageWithEn.includes(phrase), `missing real feature copy: ${phrase}`);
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
  assert.doesNotMatch(pageWithEn, /https?:\/\/(?!wa\.me)/);
});
