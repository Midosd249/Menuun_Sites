// Regression tests for the batch-1 visual QA fixes (2026-12-30):
// publish-panel state leaking between salons / stale-language notice,
// empty-salon booking/contact promises, arch-card name clipping,
// faint empty-hours / identity-caption / location-eyebrow text,
// and the RTL-flipped "m." monogram in the marketing studio mock.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), "utf8");

const { resolvePublicSalonCtas, emptyStateMessage } =
  await import("../lib/public-salon-cta.mjs");
const { PUBLISH_NOTICES, publishErrorNotice, localizeNotice } =
  await import("../lib/publish-notice.mjs");

test("empty salon (no services, no contact) shows no booking/contact promise", () => {
  const ctas = resolvePublicSalonCtas({ serviceCount: 0, hasWhatsapp: false, hasPhone: false });
  assert.equal(ctas.bookTarget, null);
  assert.equal(ctas.canBook, false);
  assert.equal(ctas.showExploreServices, false);
  assert.equal(ctas.hasContact, false);
  for (const kind of ["services", "booking", "hours"]) {
    assert.doesNotMatch(emptyStateMessage(kind, false, false), /تواصل/);
    assert.doesNotMatch(emptyStateMessage(kind, true, false), /contact/i);
  }
});

test("booking CTA targets booking form with services, WhatsApp without, nothing with neither", () => {
  assert.equal(resolvePublicSalonCtas({ serviceCount: 3 }).bookTarget, "booking");
  assert.equal(resolvePublicSalonCtas({ serviceCount: 0, hasWhatsapp: true }).bookTarget, "whatsapp");
  assert.equal(resolvePublicSalonCtas({ serviceCount: 0, hasPhone: true }).bookTarget, null);
  assert.equal(resolvePublicSalonCtas({ serviceCount: 0, hasPhone: true }).hasContact, true);
  assert.match(emptyStateMessage("booking", false, true), /تواصل مع الصالون/);
  assert.match(emptyStateMessage("hours", true, true), /Contact us/);
});

test("public page and booking form consume the honest CTA resolution", () => {
  const page = (read("app/s/[slug]/page.tsx") + read("app/s/[slug]/public-salon-view.tsx"));
  assert.match(page, /resolvePublicSalonCtas\(\{ serviceCount: services\.length/);
  assert.match(page, /ctas\.bookTarget &&/);
  assert.match(page, /ctas\.showExploreServices &&/);
  assert.match(page, /hasContact=\{ctas\.hasContact\}/);
  assert.doesNotMatch(page, /: "#services"\} target=/);
  const form = read("app/s/[slug]/booking-form.tsx");
  assert.match(form, /emptyStateMessage\("booking", english, hasContact\)/);
  assert.match(form, /الحجز غير متاح حاليًا/);
});

test("publish panel state cannot leak between salons and notice follows UI language", () => {
  const owner = read("app/owner/page.tsx");
  assert.match(owner, /<PublishPanel key=\{salon\.id\}/);
  const panel = read("app/owner/publish-panel.tsx");
  // Defense in depth: reset consent/notice/busy when the salon changes.
  assert.match(panel, /salonIdRef\.current !== salon\.id/);
  assert.match(panel, /setConsent\(false\)/);
  assert.match(panel, /setNotice\(null\)/);
  // Notice is stored bilingually and localized at render time.
  assert.match(panel, /localizeNotice\(notice, lang\)/);
  assert.equal(localizeNotice(PUBLISH_NOTICES.published, "ar"), PUBLISH_NOTICES.published.ar);
  assert.equal(localizeNotice(PUBLISH_NOTICES.published, "en"), PUBLISH_NOTICES.published.en);
  assert.equal(localizeNotice(null, "en"), "");
  const err = publishErrorNotice("PUBLISH_NOT_READY");
  assert.match(err.ar, /غير جاهز للنشر/);
  assert.match(err.en, /not ready to publish/);
  assert.match(publishErrorNotice("whatever").en, /Could not complete/);
});

test("arch identity card centers the salon name under the arch peak", () => {
  const css = read("app/s/[slug]/public-salon.module.css");
  assert.match(css, /\.templateRose \.artNumber,\.templateOasis \.artNumber\{align-self:center;max-width:74%;text-align:center/);
  assert.match(css, /\.templateRose \.artCard,\.templateOasis \.artCard\{padding-top:38px\}/);
  // Identity card above the hero gradient overlay; readable small text.
  assert.match(css, /\.artCard\{z-index:1\}/);
  assert.match(css, /\.hoursCard \.empty\{color:#5d6258/);
  assert.match(css, /\.locationFeatureCopy \.eyebrow\{color:#4d6a38\}/);
  assert.match(css, /\.templateRose \.locationFeatureCopy \.eyebrow\{color:#d29a70\}/);
});

test("contrast gate covers the fixed faint-text pairs", () => {
  const gate = read("scripts/check-contrast.mjs");
  for (const label of ["forge hours empty state", "atelier location eyebrow", "forge identity caption"]) {
    assert.ok(gate.includes(label), label);
  }
});

test("marketing studio mock monograms are LTR so m. is not flipped to .m", () => {
  const page = read("app/page.tsx");
  assert.match(page, /<b dir="ltr">m\.<\/b>/);
  assert.match(page, /homepage-public-monogram" dir="ltr">A\./);
});
