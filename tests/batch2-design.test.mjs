import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const globals = read("app/globals.css");
const salon = read("app/s/[slug]/public-salon.module.css");
const fonts = read("app/fonts.ts");
const layout = read("app/layout.tsx");

const TOKENS = {
  "--bg": "#F6F3EC", "--surface": "#FFFCF5", "--surface-2": "#EFE9DC",
  "--ink": "#17211B", "--ink-2": "#3E4A41", "--muted": "#556257",
  "--brand-900": "#102A22", "--brand-800": "#173D30", "--brand-700": "#1E4D3B",
  "--brand-600": "#27614A", "--brass": "#8A5A2B", "--brass-light": "#D9B380",
  "--signal": "#D7F07A", "--line": "#DCD5C6", "--line-strong": "#8F8672",
  "--input-border": "#7C8578", "--success": "#1F5C3D", "--success-bg": "#E2F0E4",
  "--warning": "#7A4D0E", "--warning-bg": "#FBECD0", "--danger": "#9C3427",
  "--danger-bg": "#FBE9E4", "--info": "#2A5678", "--info-bg": "#E4EEF4",
  "--placeholder": "#667165", "--disabled-text": "#5B665C", "--disabled-bg": "#E8E3D6",
  "--focus": "#27614A", "--dark-bg": "#121A16", "--dark-surface": "#1B2620",
  "--dark-ink": "#F4EFE3", "--dark-muted": "#C4C9BC", "--dark-line": "#35423A",
};

function luminance(hex) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("approved design tokens exist with exact values", () => {
  for (const [name, value] of Object.entries(TOKENS)) {
    assert.ok(globals.includes(`${name}:${value}`), `missing token ${name}:${value}`);
  }
  for (const size of [
    "--text-display:clamp(2.5rem,6vw,4.25rem)",
    "--text-h1:clamp(2rem,4.5vw,3rem)",
    "--text-h2:clamp(1.625rem,3.5vw,2.375rem)",
    "--text-h3:1.25rem", "--text-body:1rem", "--text-sm:.9375rem", "--text-caption:.8125rem",
  ]) assert.ok(globals.includes(size), `missing type token ${size}`);
  for (const radius of ["--radius-1:6px", "--radius-2:10px", "--radius-3:14px",
    "--radius-4:20px", "--radius-5:28px", "--radius-pill:999px"]) {
    assert.ok(globals.includes(radius), `missing ${radius}`);
  }
  assert.ok(globals.includes("--ease:cubic-bezier(.22,.61,.21,1)"));
  for (const dur of ["--dur-1:140ms", "--dur-2:220ms", "--dur-3:380ms"]) {
    assert.ok(globals.includes(dur), `missing ${dur}`);
  }
});

test("key text/background pairs meet WCAG AA contrast (>= 4.5)", () => {
  const pairs = [
    ["#17211B", "#F6F3EC"], ["#17211B", "#FFFCF5"], ["#3E4A41", "#F6F3EC"],
    ["#556257", "#F6F3EC"], ["#556257", "#FFFCF5"],
    ["#FFFCF5", "#173D30"], ["#FFFCF5", "#1E4D3B"], ["#FFFCF5", "#27614A"],
    ["#8A5A2B", "#F6F3EC"], ["#D9B380", "#102A22"],
    ["#D7F07A", "#102A22"], ["#102A22", "#D7F07A"],
    ["#1F5C3D", "#E2F0E4"], ["#7A4D0E", "#FBECD0"], ["#9C3427", "#FBE9E4"],
    ["#2A5678", "#E4EEF4"], ["#667165", "#FFFCF5"], ["#5B665C", "#E8E3D6"],
    ["#F4EFE3", "#121A16"], ["#C4C9BC", "#121A16"], ["#C4C9BC", "#1B2620"],
    // Forge Men (templateRose)
    ["#F2EDE0", "#101613"], ["#B9C0B2", "#101613"], ["#D7F07A", "#101613"], ["#101613", "#D7F07A"],
    // Oasis
    ["#26332A", "#F4EFE3"], ["#4E5D50", "#F4EFE3"], ["#405C46", "#F4EFE3"],
    ["#8A4F3A", "#F4EFE3"], ["#FFFCF5", "#405C46"], ["#FFFCF5", "#8A4F3A"],
    // Atelier
    ["#F2EDE0", "#211D19"], ["#C9BFA9", "#211D19"], ["#E0A878", "#211D19"], ["#211D19", "#E0A878"],
  ];
  for (const [fg, bg] of pairs) {
    const ratio = contrast(fg, bg);
    assert.ok(ratio >= 4.5, `${fg} on ${bg} is ${ratio.toFixed(2)}:1 (< 4.5)`);
  }
});

test("fonts load via next/font/google only, with no @import", () => {
  assert.ok(!globals.includes("@import"), "globals.css must not @import fonts");
  assert.ok(!salon.includes("@import"), "public-salon.module.css must not @import fonts");
  assert.match(fonts, /from "next\/font\/google"/);
  for (const family of ["Cairo", "IBM_Plex_Sans_Arabic", "Manrope", "Noto_Naskh_Arabic", "Fraunces"]) {
    assert.ok(fonts.includes(family), `missing font ${family}`);
  }
  for (const variable of ["--font-display-ar", "--font-ui-ar", "--font-ui-en", "--font-serif-ar", "--font-serif-en"]) {
    assert.ok(fonts.includes(`variable: "${variable}"`), `missing variable ${variable}`);
  }
  assert.equal((fonts.match(/preload: true/g) || []).length, 2, "only the two core weights preload (Plex 400 + Cairo 700)");
  assert.match(layout, /fontVariables/);
  assert.match(layout, /<body className=\{fontVariables\}>/);
});

function assertNoTinyText(layer, label) {
  for (const match of layer.matchAll(/font-size:([^;}]+)/g)) {
    const value = match[1].trim();
    const px = value.match(/^([\d.]+)px$/);
    if (px) assert.ok(Number(px[1]) >= 12, `${label}: font-size ${value} below 12px`);
    const rem = value.match(/^([\d.]+)rem$/);
    if (rem) assert.ok(Number(rem[1]) * 16 >= 12, `${label}: font-size ${value} below 12px`);
    const clamp = value.match(/^clamp\(([\d.]+)rem/);
    if (clamp) assert.ok(Number(clamp[1]) * 16 >= 12, `${label}: clamp ${value} starts below 12px`);
  }
}

test("new design layers contain no text below 12px", () => {
  assertNoTinyText(globals.split("BATCH 2 DESIGN LAYER")[1], "globals");
  assertNoTinyText(salon.split("BATCH 2 TEMPLATE LAYER")[1], "public-salon");
});

test("owner studio classes and states are styled", () => {
  const required = ("owner-nav-badge owner-overview owner-page-title owner-section-head "
    + "owner-section-head-action owner-section-intro owner-subhead owner-readonly-reason "
    + "owner-fieldset owner-field-hint owner-check-label owner-char-count owner-chip "
    + "owner-chip-row owner-chip-count owner-section-chips owner-stat-link owner-status-strip "
    + "owner-status-strip-actions owner-readiness owner-next-badge owner-appointment-days "
    + "owner-appointment-day owner-appointment-day-title owner-appointment-next "
    + "owner-appointment-time owner-appointment-contact owner-payment-unavailable "
    + "owner-payment-fields owner-dialog-overlay owner-dialog owner-dialog-head "
    + "owner-dialog-summary owner-dialog-actions owner-featured-bar owner-featured-head "
    + "owner-featured-count owner-featured-hint owner-featured-list owner-featured-item "
    + "owner-featured-position owner-featured-name owner-featured-actions owner-featured-remove "
    + "owner-featured-empty owner-featured-dirty owner-star owner-team-access owner-member-row "
    + "owner-member-actions owner-member-role owner-invitation-row owner-invite-form "
    + "owner-role-cards owner-role-card owner-invite-link owner-invite-link-row owner-slug-editor "
    + "owner-slug-current owner-slug-row owner-hours-copy owner-hours-summary "
    + "owner-notifications-stats owner-notifications-panel owner-notification owner-sound-controls "
    + "owner-sound-volume owner-performance owner-performance-summary owner-performance-chevron "
    + "owner-performance-body owner-performance-stats owner-range-chips owner-range-custom "
    + "owner-revenue-total owner-status-counts owner-analytics owner-analytics-table "
    + "owner-table-scroll owner-trend-row owner-trend-bar").split(" ");
  const layer = globals.split("BATCH 2 DESIGN LAYER")[1];
  for (const cls of required) assert.ok(layer.includes(`.${cls}`), `missing .${cls}`);
  for (const state of ["is-active", "is-selected", "is-featured", "is-read"]) {
    assert.ok(layer.includes(state), `missing state ${state}`);
  }
});

test("salon templates carry their identity tokens and featured badge", () => {
  const layer = salon.split("BATCH 2 TEMPLATE LAYER")[1];
  assert.match(layer, /\.templateRose\{[^}]*--tpl-bg:#101613/);
  assert.match(layer, /\.templateRose\{[^}]*--tpl-accent:#D7F07A/);
  assert.match(layer, /\.templateOasis\{[^}]*--tpl-bg:#F4EFE3/);
  assert.match(layer, /\.templateOasis\{[^}]*--tpl-accent:#405C46/);
  assert.ok(layer.includes("#8A4F3A"), "Oasis clay missing");
  assert.match(layer, /\.templateAtelier\{[^}]*--tpl-bg:#211D19/);
  assert.match(layer, /\.templateAtelier\{[^}]*--tpl-accent:#E0A878/);
  assert.match(layer, /\.featuredBadge\{/);
  assert.match(salon, /\.mobileBar\{position:fixed/, "mobile booking bar missing");
  assert.doesNotMatch(salon, /\.hero \.heroActions\{position:fixed/, "hero actions must stay in flow");
});
