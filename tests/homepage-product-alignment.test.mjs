import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
// English copy is lazy-loaded from its own module (first-load budget).
const appWithEn = app + readFileSync(new URL("../app/home-copy-en.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

test("homepage explains the real owner-workspace to public-salon workflow", () => {
  for (const phrase of ["owner-workspace", "public-salon-preview", "appointments", "services", "team", "opening-hours", "QR"]) {
    assert.ok(appWithEn.includes(phrase), "homepage is missing product evidence: " + phrase);
  }
  assert.match(appWithEn, /\/s\/atelier-09/);
  assert.match(appWithEn, /\/login\//);
});

test("homepage presents only the four live salon templates", () => {
  for (const name of ["المسرح", "لؤلؤة", "النصل", "المجلس"]) assert.ok(appWithEn.includes(name));
  assert.doesNotMatch(appWithEn, /Essential|Editorial/);
});

test("homepage has Arabic and English product copy and accessible responsive navigation", () => {
  assert.match(appWithEn, /dir = lang === "ar" \? "rtl" : "ltr"/);
  assert.match(appWithEn, /مثال توضيحي/);
  assert.match(appWithEn, /Example preview/);
  assert.match(appWithEn, /aria-expanded=\{menuOpen\}/);
  assert.match(appWithEn, /aria-controls="homepage-navigation"/);
  assert.match(appWithEn, /aria-controls=\{"homepage-faq-answer-" \+ index\}/);
  assert.match(styles, /homepage-product/);
  assert.match(styles, /prefers-reduced-motion/);
  assert.match(styles, /:focus-visible/);
});

test("homepage marketing claims avoid invented commercial capabilities", () => {
  assert.doesNotMatch(appWithEn, /offer (?:a )?(?:free trial|free plan|payment gateway)|multi-branch|payroll|loyalty program|we offer online payments/i);
  assert.doesNotMatch(appWithEn, /نوفر (?:تجربة مجانية|بوابة دفع)|ندعم بوابة دفع|إدارة الرواتب|برنامج ولاء/);
  assert.match(appWithEn, /There is no online payment gateway at present/);
  assert.match(appWithEn, /لا تعرض المنصة حاليًا بوابة دفع إلكتروني/);
});
