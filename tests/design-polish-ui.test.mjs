import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const globals = read("../app/globals.css");
const owner = read("../app/owner/page.tsx");
const appointments = read("../app/owner/appointments.tsx");
const marketingCss = read("../app/marketing.module.css");
const salonCss = read("../app/s/[slug]/public-salon.module.css");
const polish = globals.slice(globals.indexOf("DESIGN POLISH (2026-12-30"));

test("studio bottom nav fits all six tabs in one row with short phone labels", () => {
  assert.match(polish, /\.owner-sidebar nav\{grid-template-columns:repeat\(6,minmax\(0,1fr\)\)/);
  assert.match(polish, /\.owner-nav\{min-height:62px/); // >=44px touch target
  assert.match(polish, /safe-area-inset-bottom/);
  for (const short of ["الرئيسية", "المواعيد", "الخدمات", "الفريق", "النمو", "الصالون"]) {
    assert.match(owner, new RegExp(short));
  }
  // full labels remain the accessible name
  assert.match(owner, /aria-label=\{n\.badge \? `\$\{n\.label\} \(\$/);
});

test("pending badge is circular, not stretched by the label width rule", () => {
  assert.match(polish, /\.owner-nav \.owner-nav-badge\{width:auto/);
  assert.match(polish, /min-width:20px;height:20px/);
  assert.match(owner, /className="owner-nav-label"/);
});

test("Menuun logo presence: studio header/sidebar and marketing enlarged", () => {
  assert.match(polish, /\.owner-header-logo\{width:164px;height:62px/);
  assert.match(polish, /\.owner-header-logo\{width:148px;height:56px\}/);
  assert.match(polish, /\.owner-sidebar-logo\{display:block;width:168px/);
  assert.match(marketingCss, /\.brand img \{ display: block; width: 176px; height: 66px;/);
  assert.match(marketingCss, /\.brand img \{ width: 148px; height: 56px; \}/);
});

test("salon logo enlarged in the three templates with a non-shattering header", () => {
  assert.match(salonCss, /\.brand img\{height:108px;max-width:300px\}/);
  assert.match(salonCss, /\.brand img\{height:84px;max-width:200px\}/);
  assert.match(salonCss, /\.brand\{flex:1 1 100%/);
});

test("day calendar: agenda cards on phones, readable grid on wide screens", () => {
  assert.match(appointments, /appt-agenda-card/);
  assert.match(appointments, /const height = Math\.max\(60, durationOf\(a\) \* pxPerMinute\)/);
  assert.match(polish, /\.appt-day-scroll\{display:none\}/);
  assert.match(polish, /\.appt-agenda\{display:grid/);
  assert.match(polish, /\.appt-agenda-card\{display:grid;grid-template-columns:auto minmax\(0,1fr\) auto/);
  assert.match(polish, /\.appt-block\.is-short>span:last-child\{display:none\}/);
});

test("reminder client-link row cannot drift past the card in RTL", () => {
  assert.match(polish, /\.rem-card-main\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(polish, /\.rem-link-row\{width:100%;min-width:0;max-width:100%\}/);
  assert.match(polish, /\.rem-link-row input\{width:100%;max-width:100%\}/);
});
