// Batch 5 activation/subscription UI contract, aligned with the landed
// lib/plans.mjs (single source of truth for plans/prices/trial) and
// supabase/migrations/20270103090000_batch5_activation_selling.sql.
//
// Backend RPCs used (all re-check authorization server-side; every call
// site degrades honestly when a function is missing):
//   get_salon_subscription(p_salon_id)  [alias of get_my_salon_subscription;
//     owner or platform admin only] -> jsonb { plan_key, status,
//     effective_status, trial_ends_at, current_period_end, ends_at,
//     days_remaining, limits, usage, payments[] }
//   is_platform_admin() -> boolean
//   admin_list_salons(p_search, p_status?, p_limit?, p_offset?)
//     -> { total, limit, offset, items: [{ salon_id, slug, name_ar,
//        name_en, is_published, salon_created_at, owner_email, plan_key,
//        status, effective_status, trial_ends_at, current_period_end,
//        ends_at, active_specialists, active_services }] }
//   admin_activate_subscription(p_salon_id, p_plan_key, p_months 1-24,
//        p_amount_sar, p_payment_method, p_payment_reference, p_notes?,
//        p_idempotency_key uuid REQUIRED per activation intent,
//        p_comp_reason? required when amount < plan price x months)
//     -> { subscription, payment: { invoice_number, months, amount_sar,
//        reference, period_start, period_end, ... },
//        idempotent_replay }  (activation/extension are the same call;
//        a plan change while a period is open is scheduled as
//        pending_plan_key/pending_from and only governs limits from
//        pending_from — upgrades during trial grant nothing early)
//   admin_correct_subscription(p_salon_id, p_reason,
//        p_new_current_period_end?, p_void_payment_id?)
//     -> { subscription, voided_payment? }  (audited correction)
//   admin_get_salon_subscription(p_salon_id)
//     -> { salon, subscription, payments[], events[] }
//   get_public_salon_booking_state(p_salon_slug)
//     -> { booking_open }  (false for closed/missing/unpublished alike)
//   admin_suspend_subscription(p_salon_id, p_reason)
//   admin_reactivate_subscription(p_salon_id)
//   admin_list_subscription_events(p_salon_id, p_limit?)
//     -> [{ id, event_kind, actor_kind, metadata, created_at }]
// Platform WhatsApp comes only from NEXT_PUBLIC_PLATFORM_WHATSAPP
// (lib/plans.mjs helpers); absent/invalid => no order button.

import {
  PLANS as LIB_PLANS, TRIAL_DAYS as LIB_TRIAL_DAYS,
  buildActivationWhatsAppMessage, normalizeWhatsAppNumber,
} from "../../lib/plans.mjs";

export const TRIAL_DAYS = LIB_TRIAL_DAYS;

export const PLANS = LIB_PLANS.map((p) => ({
  key: p.key, priceSar: p.price_sar_monthly, maxSpecialists: p.max_specialists,
  maxServices: p.max_active_services, servicesUnlimited: p.services_unlimited,
  nameAr: p.name_ar, nameEn: p.name_en,
}));

export const RPC = {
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
};

export function planByKey(key) {
  return PLANS.find((p) => p.key === key) || null;
}

// Whole days from `now` until `iso`, rounded up so "ends tomorrow morning"
// still reads as 1 day left; negative when already past.
export function daysUntil(iso, now = Date.now()) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.ceil((t - now) / 86400000);
}

// Expiry warning level: 7/3/1-day thresholds from the batch-5 brief.
export function expiryAlertLevel(days) {
  if (days == null) return null;
  if (days <= 0) return "expired";
  if (days <= 1) return "day1";
  if (days <= 3) return "day3";
  if (days <= 7) return "day7";
  return null;
}

// Effective display state for a subscription row. A trial/active row whose
// end date has passed displays as expired even before the backend flips it.
export function subscriptionState(sub, now = Date.now()) {
  if (!sub) return { status: "unknown", endsAt: null, daysLeft: null, alert: null };
  const endsAt = sub.ends_at || (sub.status === "trial" ? sub.trial_ends_at || sub.current_period_end
    : sub.current_period_end || sub.trial_ends_at);
  const daysLeft = daysUntil(endsAt, now);
  let status = sub.effective_status || sub.status || "unknown";
  if ((status === "trial" || status === "active") && daysLeft != null && daysLeft <= 0) {
    status = "expired";
  }
  return { status, endsAt: endsAt || null, daysLeft, alert: expiryAlertLevel(daysLeft) };
}

export function trialEndDate(from = new Date()) {
  const d = new Date(from);
  d.setDate(d.getDate() + TRIAL_DAYS);
  return d;
}

// WhatsApp order link for the platform number. Returns null when the number
// is missing/invalid so callers degrade honestly instead of linking nowhere.
export function whatsappOrderUrl(number, { salonName, planKey, lang = "ar" } = {}) {
  const digits = normalizeWhatsAppNumber(typeof number === "string" ? number : "");
  if (!digits) return null;
  const message = buildActivationWhatsAppMessage({ salonName, planKey, locale: lang });
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

// Map distinct backend limit/expiry error codes to a UI kind; null otherwise.
export function limitErrorKind(message) {
  const m = String(message || "");
  if (/PLAN_SPECIALIST_LIMIT_REACHED|PLAN_LIMIT_SPECIALISTS/.test(m)) return "specialists";
  if (/PLAN_SERVICE_LIMIT_REACHED|PLAN_LIMIT_SERVICES/.test(m)) return "services";
  if (/SUBSCRIPTION_SUSPENDED/.test(m)) return "suspended";
  if (/SUBSCRIPTION_EXPIRED|TRIAL_EXPIRED|SALON_SUBSCRIPTION_INACTIVE/.test(m)) return "expired";
  return null;
}

export function limitErrorMessage(kind, lang = "ar") {
  const ar = lang === "ar";
  switch (kind) {
    case "specialists":
      return ar
        ? "وصلت إلى حد المختصين في خطتك الحالية. رقِّ خطتك من قسم «الاشتراك» في إعدادات الصالون لإضافة مختصين أكثر."
        : "You've reached your plan's specialist limit. Upgrade from the Subscription section in salon settings to add more specialists.";
    case "services":
      return ar
        ? "وصلت إلى حد الخدمات في خطتك الحالية. رقِّ خطتك من قسم «الاشتراك» في إعدادات الصالون لإضافة خدمات أكثر."
        : "You've reached your plan's service limit. Upgrade from the Subscription section in salon settings to add more services.";
    case "suspended":
      return ar
        ? "اشتراكك موقوف حالياً، فلا يمكن إتمام هذا الإجراء. تواصل معنا من قسم «الاشتراك» لإعادة التفعيل."
        : "Your subscription is suspended, so this action can't be completed. Contact us from the Subscription section to reactivate.";
    case "expired":
      return ar
        ? "انتهى اشتراكك أو تجربتك، فالحجز متوقف حتى التجديد. جدّد من قسم «الاشتراك» في إعدادات الصالون."
        : "Your subscription or trial has ended, so booking is paused until you renew. Renew from the Subscription section in salon settings.";
    default:
      return null;
  }
}

// Suggest a slug from an English name; Arabic-only names yield "" and the
// owner types the slug manually (no fake transliteration).
export function slugSuggestion(nameEn) {
  return String(nameEn || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/g, "");
}

export const SALON_TYPES = ["men", "women", "both"];

// Starter services per salon type (editable in the wizard before creation).
export function starterServices(type) {
  const men = [
    { name_ar: "قص شعر", name_en: "Haircut", price_sar: 50, duration_minutes: 30 },
    { name_ar: "تهذيب لحية", name_en: "Beard trim", price_sar: 30, duration_minutes: 20 },
    { name_ar: "قص وتصفيف", name_en: "Cut & styling", price_sar: 80, duration_minutes: 45 },
  ];
  const women = [
    { name_ar: "قص شعر", name_en: "Haircut", price_sar: 120, duration_minutes: 45 },
    { name_ar: "صبغة", name_en: "Hair colour", price_sar: 250, duration_minutes: 90 },
    { name_ar: "استشوار وتصفيف", name_en: "Blow-dry & styling", price_sar: 100, duration_minutes: 40 },
    { name_ar: "مانيكير", name_en: "Manicure", price_sar: 80, duration_minutes: 40 },
  ];
  if (type === "men") return men;
  if (type === "women") return women;
  return [men[0], men[1], women[1], women[2]];
}

export function isMissingRpc(error) {
  if (!error) return false;
  return error.code === "PGRST202" || error.code === "42883" ||
    /does not exist|schema cache|Could not find the (table|function|column)/i.test(error.message || "");
}

// ---------------------------------------------------------------------------
// Activation-wizard draft storage. The key is bound to the signed-in
// user so a shared device never restores another account's draft, the
// payload expires, and the media-publishing consent is NEVER persisted
// or restored — it must be ticked fresh in the session that publishes.
// ---------------------------------------------------------------------------
export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const LEGACY_DRAFT_KEY = "menuun-activation-draft-v1";

export function draftStorageKey(userId) {
  return typeof userId === "string" && userId
    ? `menuun-activation-draft-v2:${userId}`
    : null;
}

export function serializeDraft(draft, now = Date.now()) {
  const { consent: _neverPersisted, ...rest } = draft || {};
  return JSON.stringify({ savedAt: now, expiresAt: now + DRAFT_TTL_MS, draft: rest });
}

// Returns the restored draft (consent always false) or null when the
// payload is missing, malformed or expired.
export function parseStoredDraft(raw, now = Date.now()) {
  if (typeof raw !== "string" || !raw) return null;
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== "object") return null;
  if (!Number.isFinite(parsed.expiresAt) || parsed.expiresAt <= now) return null;
  const draft = parsed.draft;
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) return null;
  return { ...draft, consent: false };
}
