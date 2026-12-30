import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fmtDate, fmtDecimal, fmtNum, fmtSar } from "../app/owner/batch8/format.mjs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const globals = read("../app/globals.css");
const auditLayer = globals.slice(globals.indexOf("AUDIT FIXES (2026-12-30"));
const salonCss = read("../app/s/[slug]/public-salon.module.css");
const salonPage = (read("../app/s/[slug]/page.tsx") + read("../app/s/[slug]/public-salon-view.tsx"));
const reviews = read("../app/owner/batch8/reviews.tsx");
const shared = read("../app/owner/batch8/shared.tsx");
const format = read("../app/owner/batch8/format.mjs");
const stars = read("../app/owner/batch8/stars.tsx");
const batch8Css = read("../app/owner/batch8/batch8.module.css");

// Critical audit #1: one verified review crashed the whole public salon
// page because fmtDate was imported from a "use client" module and called
// inside a server component.
test("verified review renders: formatters are server-safe, not client-module functions", () => {
  assert.doesNotMatch(format, /^"use client";/m);
  assert.doesNotMatch(stars, /^"use client";/m);
  assert.doesNotMatch(reviews, /from "\.\/shared"/);
  assert.match(reviews, /from "\.\/format\.mjs"/);
  assert.match(reviews, /from "\.\/stars"/);
  // client consumers keep working through re-exports
  assert.match(shared, /export \{ fmtSar, fmtNum, fmtDecimal, fmtPct, fmtDate \} from "\.\/format\.mjs"/);
  // the exact call the server component makes for a review row
  const review = { rating: 5, created_at: "2026-12-28T10:00:00Z" };
  assert.match(fmtDate(review.created_at, "ar"), /٢٠٢٦|2026/);
  assert.match(fmtDate(review.created_at, "en"), /2026/);
  assert.equal(fmtDate("", "ar"), "—");
  assert.ok(fmtDecimal(4.8, "ar").length > 0);
  assert.ok(fmtNum(12, "en") === "12");
  assert.doesNotMatch(fmtSar(90, "en"), /\.00/);
});

test("public reviews carry their own bone panel on every template", () => {
  assert.match(reviews, /styles\.publicPanel/);
  assert.match(batch8Css, /\.publicPanel \{\s*\n\s*background: var\(--bone\)/);
  assert.match(batch8Css, /\.starOff \{ color: #6f7264; \}/);
  assert.match(batch8Css, /\.starBtn \{ color: #6b6e60; \}/);
});

test("dark salon logo gets an ivory plate on Forge/Atelier only", () => {
  assert.match(salonPage, /styles\.brandLogo/);
  assert.match(salonCss, /\.templateRose \.brandLogo,\.templateAtelier \.brandLogo\{/);
  assert.match(salonCss, /background:#FFFCF5/);
  assert.doesNotMatch(salonCss, /\.templateOasis \.brandLogo\{[^}]*background/);
  // logo size from the polish batch is preserved
  assert.match(salonCss, /\.brand img\{height:108px;max-width:300px\}/);
});

test("members/invitations cannot overflow at 320", () => {
  assert.match(auditLayer, /\.owner-invite-form\{grid-template-columns:minmax\(0,1fr\)/);
  assert.match(auditLayer, /\.owner-invite-form input,\.owner-invite-form select\{/);
  assert.match(auditLayer, /width:100%;min-width:0;max-width:100%;box-sizing:border-box/);
  assert.match(auditLayer, /\.owner-role-card\{min-width:0;overflow-wrap:anywhere\}/);
  assert.match(auditLayer, /\.owner-invite-link-row input\{flex:1 1 180px;min-width:0/);
});

test("studio: no duplicate desktop logo, H1 clamped on phones, nav clearance", () => {
  assert.match(auditLayer, /@media\(min-width:761px\)\{\s*\n\s*\.owner-topbar-brand\{display:none!important\}/);
  assert.match(auditLayer, /-webkit-line-clamp:2/);
  assert.match(auditLayer, /\.owner-app\{padding-bottom:calc\(104px/);
  assert.match(auditLayer, /scroll-padding-bottom:calc\(104px/);
  assert.match(auditLayer, /\.appt-status-chips \.owner-chip\{min-height:44px/);
  assert.match(auditLayer, /\.owner-status-strip \.owner-slug\{color:var\(--dark-muted\)/);
});

test("manage booking: whole time range isolated, price without .00", () => {
  const manage = read("../app/booking/[token]/manage-booking.tsx");
  const data = read("../app/booking/[token]/manage-data.tsx");
  assert.match(manage, /<bdi dir=\{lang === "ar" \? "rtl" : "ltr"\}>/);
  assert.match(manage, /<dd className=\{styles\.price\}><bdi>/);
  assert.match(data, /minimumFractionDigits: amount % 1 \? 2 : 0/);
});

test("auth pages use the real Menuun logo and 44px links", () => {
  for (const f of ["../app/login/login-form.tsx", "../app/signup/signup-form.tsx",
                   "../app/forgot-password/forgot-password-form.tsx"]) {
    const src = read(f);
    assert.match(src, /menuun-logo-ar\.svg/);
    assert.doesNotMatch(src, />MENUUN<\/Link>/);
    assert.match(src, /minHeight: 44/);
  }
});

test("Forge location section text/buttons readable on its dark panel; hours directions link is a 44px target", () => {
  assert.match(salonCss, /\.templateRose \.locationFeatureCopy>p:not\(\.eyebrow\)\{color:#c9c6bc\}/);
  assert.match(salonCss, /\.templateRose \.locationFeatureCopy \.secondaryButton\{color:#f2eee4;border-color:#ffffff59\}/);
  assert.match(salonCss, /\.location a\{display:inline-flex;align-items:center;min-height:44px/);
});

test("phone: long salon name stacks under the dark-logo plate (Forge/Atelier), logo size kept", () => {
  assert.match(salonCss,
    /@media\(max-width:640px\)\{\s*\.templateRose \.brand,\.templateAtelier \.brand\{flex-direction:column;align-items:flex-start/);
  // Stacking, not shrinking: phone logo height stays 84px.
  assert.match(salonCss, /\.brand img\{height:84px;max-width:200px\}/);
});
