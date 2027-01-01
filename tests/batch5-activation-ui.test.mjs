// Batch 5 activation UI contracts: plan constants, expiry alerts,
// WhatsApp degradation, limit-error mapping, starter services, and the
// honest-degradation / strict-access copy in the wizard, subscription
// panel and admin panel sources.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DRAFT_TTL_MS, LEGACY_DRAFT_KEY, PLANS, RPC, TRIAL_DAYS, daysUntil,
  draftStorageKey, expiryAlertLevel, limitErrorKind, limitErrorMessage,
  parseStoredDraft, serializeDraft, slugSuggestion, starterServices,
  subscriptionState, trialEndDate, whatsappOrderUrl,
} from "../app/owner/batch5-contract.mjs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const wizard = read("app/owner/activation-wizard.tsx");
const subscription = read("app/owner/subscription-panel.tsx");
const admin = read("app/admin/admin-panel.tsx");
const ownerPage = read("app/owner/page.tsx");
const publicPage = (read("app/s/[slug]/page.tsx") + read("app/s/[slug]/public-salon-view.tsx"));
const bookingForm = read("app/s/[slug]/booking-form.tsx");

test("plan contract mirrors the agreed prices and specialist caps", () => {
  assert.equal(TRIAL_DAYS, 14);
  assert.deepEqual(PLANS.map((p) => [p.key, p.priceSar, p.maxSpecialists]), [
    ["solo", 59, 1], ["small", 119, 5], ["growth", 189, 10],
  ]);
});

test("expiry alerts fire at 7/3/1 days and after expiry", () => {
  assert.equal(expiryAlertLevel(8), null);
  assert.equal(expiryAlertLevel(7), "day7");
  assert.equal(expiryAlertLevel(3), "day3");
  assert.equal(expiryAlertLevel(1), "day1");
  assert.equal(expiryAlertLevel(0), "expired");
  const now = Date.parse("2027-01-01T00:00:00Z");
  assert.equal(daysUntil("2027-01-08T00:00:00Z", now), 7);
  assert.equal(daysUntil(null, now), null);
});

test("subscription state derives expiry from dates, trial uses trial end", () => {
  const now = Date.parse("2027-01-20T00:00:00Z");
  const trial = subscriptionState(
    { plan_key: "solo", status: "trial", trial_ends_at: "2027-01-22T00:00:00Z", current_period_end: null }, now);
  assert.equal(trial.status, "trial");
  assert.equal(trial.daysLeft, 2);
  assert.equal(trial.alert, "day3");
  const lapsed = subscriptionState(
    { plan_key: "small", status: "active", trial_ends_at: null, current_period_end: "2027-01-10T00:00:00Z" }, now);
  assert.equal(lapsed.status, "expired");
  assert.equal(subscriptionState(null, now).status, "unknown");
  assert.equal(trialEndDate(new Date("2027-01-01T00:00:00Z")).toISOString().slice(0, 10), "2027-01-15");
});

test("whatsapp order link needs a real number and carries salon + plan", () => {
  assert.equal(whatsappOrderUrl(""), null);
  assert.equal(whatsappOrderUrl(null), null);
  assert.equal(whatsappOrderUrl("123"), null);
  const url = whatsappOrderUrl("+966 55 000 0000", { salonName: "صالون النخبة", planKey: "growth", lang: "ar" });
  assert.ok(url.startsWith("https://wa.me/966550000000?text="));
  const text = decodeURIComponent(url.split("text=")[1]);
  assert.match(text, /صالون النخبة/);
  assert.match(text, /نمو/);
});

test("limit and expiry error codes map to upgrade copy in both languages", () => {
  assert.equal(limitErrorKind("PLAN_SPECIALIST_LIMIT_REACHED"), "specialists");
  assert.equal(limitErrorKind("PLAN_SERVICE_LIMIT_REACHED"), "services");
  assert.equal(limitErrorKind("SUBSCRIPTION_EXPIRED"), "expired");
  assert.equal(limitErrorKind("SUBSCRIPTION_SUSPENDED"), "suspended");
  assert.equal(limitErrorKind("something else"), null);
  assert.match(limitErrorMessage("specialists", "ar"), /رقِّ خطتك/);
  assert.match(limitErrorMessage("services", "en"), /Upgrade/);
  assert.match(limitErrorMessage("expired", "ar"), /الحجز متوقف حتى التجديد/);
  // Wired where those errors actually surface (service/specialist insert).
  assert.match(ownerPage, /limitErrorMessage\(limitErrorKind\(error\.message\), lang\)/);
});

test("slug suggestion and starter services per salon type", () => {
  assert.equal(slugSuggestion("Elite Salon Riyadh"), "elite-salon-riyadh");
  assert.equal(slugSuggestion("صالون النخبة"), "");
  assert.ok(starterServices("men").some((s) => s.name_en === "Beard trim"));
  assert.ok(starterServices("women").some((s) => s.name_en === "Manicure"));
  assert.ok(starterServices("both").length >= 4);
  for (const s of starterServices("both")) {
    assert.ok(s.price_sar >= 0 && s.duration_minutes >= 5 && s.duration_minutes <= 480);
  }
});

test("wizard keeps the existing creation RPC and honest trial copy", () => {
  assert.match(wizard, /create_salon_with_owner/);
  assert.match(wizard, /publish_salon_site/);
  assert.match(wizard, /localStorage/); // draft persistence
  assert.match(wizard, /draftStorageKey\(user\?\.id\)/); // user-bound key
  assert.match(wizard, /LEGACY_DRAFT_KEY/); // unbound legacy draft dropped
  assert.match(wizard, /consent: false/); // consent never restored
  assert.match(wizard, /for \(let step = 0; step <= 4/); // full revalidation
  assert.match(wizard, /getSubscription|RPC\.getSubscription/);
  assert.match(wizard, /ستظهر حالتها الدقيقة في قسم الاشتراك فور تفعيلها/); // honest when RPC absent
  for (const tpl of ["rose", "oasis", "atelier", "majlis"]) assert.match(wizard, new RegExp(`id: "${tpl}"`));
  assert.match(wizard, /locked: true/); // Majlis premium shown locked in wizard
  assert.match(ownerPage, /<ActivationWizard/);
});

test("subscription panel degrades honestly without backend or whatsapp", () => {
  assert.match(subscription, /isMissingRpc/);
  assert.match(subscription, /حالة الاشتراك غير مفعّلة بعد/);
  assert.match(subscription, /رقم واتساب المنصة غير مضبوط بعد/);
  assert.match(subscription, /صفحتك تبقى ظاهرة للزوار، لكن الحجز متوقف حتى التجديد/);
  assert.match(subscription, /NEXT_PUBLIC_PLATFORM_WHATSAPP/);
  assert.match(ownerPage, /<SubscriptionPanel/);
  assert.match(ownerPage, /<SubscriptionBanner/);
});

test("admin panel is fail-closed and invoice makes no ZATCA claim", () => {
  // Gate first: no list fetch before an explicit admin true.
  assert.match(admin, /RPC\.isPlatformAdmin/);
  assert.match(admin, /data !== true/);
  assert.match(admin, /لم تُعرض أي بيانات صالونات/);
  assert.ok(admin.indexOf("isPlatformAdmin") < admin.indexOf("loadRows(\"\")"));
  assert.match(admin, /ليست فاتورة إلكترونية معتمدة/);
  assert.match(admin, /window\.print\(\)/);
  assert.match(admin, /adminActivate|RPC\.adminActivate/);
  assert.match(admin, /p_payment_reference/);
  assert.match(admin, /p_payment_method/);
  assert.match(admin, /CommandCenter/); // owner command center replaces the funnel
});

test("assumed RPC names are the documented contract", () => {
  assert.deepEqual(RPC, {
    getSubscription: "get_salon_subscription",
    isPlatformAdmin: "is_platform_admin",
    adminListSalons: "admin_list_salons",
    adminActivate: "admin_activate_subscription",
    adminSuspend: "admin_suspend_subscription",
    adminReactivate: "admin_reactivate_subscription",
    adminEvents: "admin_list_subscription_events",
    adminGetSalon: "admin_get_salon_subscription",
    adminCorrect: "admin_correct_subscription",
    publicBookingState: "get_public_salon_booking_state",
  });
});

test("wizard draft: user-bound key, expiry, consent never persisted", () => {
  assert.equal(draftStorageKey("user-1"), "menuun-activation-draft-v2:user-1");
  assert.notEqual(draftStorageKey("user-1"), draftStorageKey("user-2"));
  assert.equal(draftStorageKey(null), null);
  assert.equal(LEGACY_DRAFT_KEY, "menuun-activation-draft-v1");
  const now = Date.parse("2027-01-01T00:00:00Z");
  const raw = serializeDraft({ step: 4, nameAr: "صالون", consent: true }, now);
  assert.ok(!raw.includes("consent"), "consent is never written");
  const restored = parseStoredDraft(raw, now + 1000);
  assert.equal(restored.nameAr, "صالون");
  assert.equal(restored.consent, false, "consent restores unticked");
  assert.equal(parseStoredDraft(raw, now + DRAFT_TTL_MS + 1), null, "expired");
  assert.equal(parseStoredDraft("{broken", now), null);
  assert.equal(parseStoredDraft(null, now), null);
  // Even a hand-crafted payload claiming consent restores unticked.
  const forged = JSON.stringify({
    expiresAt: now + 1000, draft: { step: 4, consent: true },
  });
  assert.equal(parseStoredDraft(forged, now).consent, false);
});

test("admin panel: idempotent activation, cleared fields, correction", () => {
  assert.ok(!admin.includes("demoRows"), "no demo rows in production panel");
  assert.match(admin, /crypto\.randomUUID\(\)/);
  assert.match(admin, /p_idempotency_key: activationKey/);
  assert.match(admin, /p_comp_reason/);
  assert.match(admin, /idempotent_replay/);
  // Invoice from the server payment row, not the form.
  assert.match(admin, /planKey: pay\.plan_key/);
  assert.match(admin, /amountSar: Number\(pay\.amount_sar\)/);
  assert.ok(!admin.includes("amountSar: form.amountSar"));
  // Switching salon / success clears payment + suspension fields.
  assert.match(admin, /transferRef: "", compReason: "", suspendReason: ""/);
  // Free activation: reference optional, comp reason required below price.
  assert.match(admin, /اختياري عند التفعيل المجاني/);
  assert.match(admin, /form\.amountSar < expectedSar && !form\.compReason/);
  // Correction UI + owner-visible suspension warning.
  assert.match(admin, /RPC\.adminCorrect/);
  assert.match(admin, /إبطال هذه الدفعة/);
  assert.match(admin, /سيظهر سبب الإيقاف لمالك الصالون/);
  // Pending plan is shown, not hidden.
  assert.match(admin, /pending_plan_key/);
});

test("public page hides booking form when subscription closed", () => {
  assert.match(publicPage, /get_public_salon_booking_state/);
  assert.match(publicPage, /bookingOpen/);
  assert.match(publicPage, /الحجز الإلكتروني متوقف مؤقتاً/);
  assert.match(publicPage, /Online booking is temporarily paused/);
  // Batch 7: subscription copy lives in lib/booking-errors.mjs with
  // every other specific booking error; the form delegates to it.
  assert.match(bookingForm, /bookingErrorMessage/);
  const bookingErrors = read("lib/booking-errors.mjs");
  assert.match(bookingErrors, /SALON_SUBSCRIPTION_INACTIVE/);
  assert.match(bookingErrors, /الحجز الإلكتروني متوقف مؤقتاً/);
});
