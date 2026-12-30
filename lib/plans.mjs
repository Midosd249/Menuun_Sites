// Menuun Sites / Batch 5 — the single source of truth for plans,
// prices, trial length, plan limits and subscription error copy.
//
// Prices are Saudi riyals per month and FINAL: the published amount
// is exactly what the salon transfers; the platform adds nothing on
// top and makes no VAT claim (receipt is not a ZATCA e-invoice).
// There is NO electronic payment in this batch: activation is manual
// (bank transfer / cash recorded by a platform admin in the database,
// see supabase/migrations/20270103090000_batch5_activation_selling.sql).
// The database mirrors the limits below in private.plan_limits(); a
// contract test (tests/batch5-backend.test.mjs) keeps the two in sync.
//
// Honesty rules for this file:
//  * Features list only what is actually built. Every plan gets the
//    same core feature set and plans differ by limits (and the number
//    of salons per account) — with ONE gated exception since the
//    premium template: «المجلس» The Majlis Edit (template_key 'majlis')
//    is a Growth-plan feature, enforced in the database by trigger
//    (migration 20270108090000) and mirrored here as
//    premium_templates. Previewing it stays open to every member;
//    saving it requires Growth. A salon that downgrades keeps the
//    template until it switches away (grandfathered), then cannot
//    switch back without Growth again.
//  * No automatic WhatsApp sending is claimed (reminders are manual,
//    one-tap from the studio), and no payment gateway is claimed.
//  * The platform WhatsApp number comes only from the environment
//    (NEXT_PUBLIC_PLATFORM_WHATSAPP). When it is absent or invalid the
//    helpers return null so the UI can hide the button instead of
//    showing an invented number.

export const TRIAL_DAYS = 14;

// New salons (and salons that existed before batch 5) start their
// trial on this plan, so trial limits are the "small" limits below.
export const TRIAL_PLAN_KEY = "small";

export const CURRENCY = "SAR";

// "Unlimited" active services on growth, expressed as a large finite
// cap so the database can enforce a real number. The UI should render
// this as "غير محدودة" / "Unlimited" (see `services_unlimited`).
export const UNLIMITED_SERVICES_CAP = 10000;

// Core features that exist today (batches 1-4), shared by all plans.
const CORE_FEATURES = [
  {
    ar: "صفحة صالون عامة بالعربية والإنجليزية مع رابط خاص ورمز QR",
    en: "Public salon page in Arabic and English with its own link and QR code",
  },
  {
    ar: "حجز إلكتروني للعملاء مع اختيار الخدمة والمختص والوقت",
    en: "Online client booking with service, specialist and time selection",
  },
  {
    ar: "تقويم مواعيد وحجز يدوي من الاستوديو",
    en: "Appointments calendar and manual booking from the studio",
  },
  {
    ar: "رابط إدارة للعميل: إلغاء وإعادة جدولة دون حساب",
    en: "Client manage link: cancel and reschedule without an account",
  },
  {
    ar: "تذكيرات واتساب جاهزة تُرسل يدوياً بنقرة واحدة من الاستوديو",
    en: "Ready WhatsApp reminders sent manually in one tap from the studio",
  },
  {
    ar: "سجل عملاء محمي وملاحظات بموافقة العميل",
    en: "Protected client records and consent-based notes",
  },
  {
    ar: "فريق بأدوار وصلاحيات ودعوات (مدير، استقبال، مختص)",
    en: "Team roles, permissions and invitations (manager, receptionist, specialist)",
  },
  {
    ar: "خدمات مميزة ومعرض صور وساعات عمل وجداول مختصين وإجازات",
    en: "Featured services, photo gallery, business hours, specialist schedules and time off",
  },
  {
    ar: "إشعارات داخل الاستوديو وإحصاءات أساسية",
    en: "In-studio notifications and basic statistics",
  },
];

// The one plan-gated feature (see header). Growth only.
export const PREMIUM_TEMPLATE_PLAN_KEY = "growth";
export const PREMIUM_TEMPLATE_FEATURE = {
  ar: "قالب «المجلس» البريميوم لصفحة الصالون (معاينة مفتوحة للجميع، والحفظ لباقة نمو)",
  en: "The Majlis Edit premium salon template (preview open to all, saving on Growth)",
};

export const PLANS = [
  {
    key: "solo",
    name_ar: "مستقل",
    name_en: "Solo",
    price_sar_monthly: 59,
    price_is_final: true,
    currency: CURRENCY,
    max_specialists: 1,
    max_active_services: 15,
    services_unlimited: false,
    max_salons: 1,
    premium_templates: false,
    features: CORE_FEATURES,
  },
  {
    key: "small",
    name_ar: "فريق صغير",
    name_en: "Small team",
    price_sar_monthly: 119,
    price_is_final: true,
    currency: CURRENCY,
    max_specialists: 5,
    max_active_services: 40,
    services_unlimited: false,
    max_salons: 1,
    premium_templates: false,
    features: CORE_FEATURES,
  },
  {
    key: "growth",
    name_ar: "نمو",
    name_en: "Growth",
    price_sar_monthly: 189,
    price_is_final: true,
    currency: CURRENCY,
    max_specialists: 10,
    max_active_services: UNLIMITED_SERVICES_CAP,
    services_unlimited: true,
    // Matches the pre-existing hard cap of 3 salons per account
    // (create_salon_with_owner); solo/small accounts are limited to 1
    // salon by the batch-5 database trigger unless they hold an open
    // growth subscription.
    max_salons: 3,
    premium_templates: true,
    features: [...CORE_FEATURES, PREMIUM_TEMPLATE_FEATURE],
  },
];

export const PLAN_KEYS = PLANS.map((plan) => plan.key);

export const PLANS_BY_KEY = Object.fromEntries(
  PLANS.map((plan) => [plan.key, plan]),
);

export function isPlanKey(key) {
  return typeof key === "string" && PLAN_KEYS.includes(key);
}

export function getPlan(key) {
  return isPlanKey(key) ? PLANS_BY_KEY[key] : null;
}

// True when the plan may SAVE the premium template. The database
// trigger is the enforcement; this mirrors it for honest UI locks.
// Trial runs on the small plan, so trial salons can preview Majlis
// but not save it until they activate Growth.
export function planIncludesPremiumTemplates(key) {
  const plan = getPlan(key);
  return Boolean(plan && plan.premium_templates);
}

// Managed setup (we build the salon page for the owner) is quoted per
// salon — deliberately no number anywhere.
export const MANAGED_SETUP = {
  label_ar: "اطلب عرضاً",
  label_en: "Request a quote",
  price_sar: null,
  description_ar:
    "نجهّز صفحة صالونك وخدماتك وفريقك عنك، والسعر يُحدد بعرض خاص حسب حجم الصالون.",
  description_en:
    "We set up your salon page, services and team for you; pricing is quoted per salon.",
};

// Manual payment methods a platform admin can record. Mirrors the
// check constraint on subscription_payments.method. A future gateway
// adds source='gateway' rows without changing these.
export const PAYMENT_METHODS = ["bank_transfer", "cash", "other"];

export const PAYMENT_METHOD_LABELS = {
  bank_transfer: { ar: "تحويل بنكي", en: "Bank transfer" },
  cash: { ar: "نقداً", en: "Cash" },
  other: { ar: "أخرى", en: "Other" },
};

// Subscription statuses as stored, plus the computed "expired" the
// database derives from dates (private.subscription_effective_status).
export const SUBSCRIPTION_STATUSES = [
  "trial",
  "active",
  "expired",
  "suspended",
];

export const SUBSCRIPTION_STATUS_LABELS = {
  trial: { ar: "تجربة مجانية", en: "Free trial" },
  active: { ar: "مفعّل", en: "Active" },
  expired: { ar: "منتهٍ", en: "Expired" },
  suspended: { ar: "موقوف", en: "Suspended" },
};

// Effective status from a subscription-shaped object
// ({status, trial_ends_at, current_period_end} or the RPC's
// effective_status). Mirrors the SQL rule exactly: trial/active past
// their end date read as expired; suspended/expired stay closed.
export function subscriptionEffectiveStatus(subscription, now = new Date()) {
  if (!subscription || typeof subscription !== "object") return "expired";
  if (SUBSCRIPTION_STATUSES.includes(subscription.effective_status)) {
    // The RPC already computed it against the server clock; still
    // re-derive expiry locally so a stale payload cannot look open.
    if (subscription.effective_status === "suspended") return "suspended";
    if (subscription.effective_status === "expired") return "expired";
  }
  const nowMs = new Date(now).getTime();
  if (subscription.status === "trial") {
    const ends = Date.parse(subscription.trial_ends_at ?? "");
    return Number.isFinite(ends) && ends > nowMs ? "trial" : "expired";
  }
  if (subscription.status === "active") {
    const ends = Date.parse(subscription.current_period_end ?? "");
    return Number.isFinite(ends) && ends > nowMs ? "active" : "expired";
  }
  if (subscription.status === "suspended") return "suspended";
  return "expired";
}

// Public booking is open only while the trial/subscription is live.
// Expiry never touches existing appointments or studio access.
export function isBookingOpen(subscription, now = new Date()) {
  const effective = subscriptionEffectiveStatus(subscription, now);
  return effective === "trial" || effective === "active";
}

// The date the current trial/paid period ends (whichever governs).
export function subscriptionEndsAt(subscription) {
  if (!subscription || typeof subscription !== "object") return null;
  if (subscription.ends_at) return subscription.ends_at;
  if (subscription.status === "trial") {
    return subscription.trial_ends_at ?? null;
  }
  return subscription.current_period_end ?? subscription.trial_ends_at ?? null;
}

// Whole days left until the governing end date, floored at 0; null
// when there is no end date to count from.
export function subscriptionDaysRemaining(subscription, now = new Date()) {
  const ends = Date.parse(subscriptionEndsAt(subscription) ?? "");
  if (!Number.isFinite(ends)) return null;
  const diff = ends - new Date(now).getTime();
  return diff <= 0 ? 0 : Math.ceil(diff / 86400000);
}

// ---------------------------------------------------------------------------
// Platform WhatsApp (sales/activation contact). The number is read from
// NEXT_PUBLIC_PLATFORM_WHATSAPP only; absent/invalid => null, and the
// UI must hide the contact button rather than invent a number.
// ---------------------------------------------------------------------------

// Normalize a Saudi/international number to wa.me digits, or null.
// Accepts 05xxxxxxxx, 9665xxxxxxxx, +966..., 00966... and other
// international numbers of 9-15 digits.
export function normalizeWhatsAppNumber(raw) {
  if (typeof raw !== "string") return null;
  let digits = raw.replace(/[^\d]/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (/^05\d{8}$/.test(digits)) digits = `966${digits.slice(1)}`;
  if (!/^\d{9,15}$/.test(digits)) return null;
  if (digits.startsWith("0")) return null;
  return digits;
}

// `envValue` lets server code/tests pass the value explicitly; in the
// browser the static process.env reference below is what Next.js
// inlines at build time.
export function platformWhatsAppNumber(envValue) {
  const raw =
    envValue !== undefined
      ? envValue
      : typeof process !== "undefined"
        ? process.env.NEXT_PUBLIC_PLATFORM_WHATSAPP
        : undefined;
  return normalizeWhatsAppNumber(raw);
}

export function buildPlatformWhatsAppUrl(message, envValue) {
  const number = platformWhatsAppNumber(envValue);
  if (!number) return null;
  const text = typeof message === "string" ? message.trim() : "";
  return text
    ? `https://wa.me/${number}?text=${encodeURIComponent(text)}`
    : `https://wa.me/${number}`;
}

// Salon names are owner-controlled text interpolated into a WhatsApp
// message: strip control/bidi-override characters (they can visually
// reorder or hide parts of the message) and cap the length.
export function sanitizeSalonNameForMessage(salonName) {
  if (typeof salonName !== "string") return "";
  return salonName
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .trim();
}

// Ready activation message for a salon owner to send the platform.
// Contains no price promise beyond the chosen plan's listed price.
export function buildActivationWhatsAppMessage({
  salonName,
  planKey,
  locale = "ar",
} = {}) {
  const plan = getPlan(planKey);
  salonName = sanitizeSalonNameForMessage(salonName);
  if (locale === "en") {
    return plan
      ? `Hello, I would like to activate the ${plan.name_en} plan (${plan.price_sar_monthly} SAR/month, final price) for my salon${salonName ? ` "${salonName}"` : ""} on Menuun. Please send me the payment details.`
      : `Hello, I would like to activate my salon${salonName ? ` "${salonName}"` : ""} subscription on Menuun. Please send me the plan and payment details.`;
  }
  return plan
    ? `مرحباً، أرغب في تفعيل خطة «${plan.name_ar}» (${plan.price_sar_monthly} ر.س/شهر، السعر النهائي) لصالوني${salonName ? ` «${salonName}»` : ""} في منيون. أرسلوا لي تفاصيل الدفع من فضلكم.`
    : `مرحباً، أرغب في تفعيل اشتراك صالوني${salonName ? ` «${salonName}»` : ""} في منيون. أرسلوا لي تفاصيل الخطط والدفع من فضلكم.`;
}

// ---------------------------------------------------------------------------
// Error codes raised by the batch-5 database layer, with UI copy.
// The database raises the bare code as the exception message, so the
// UI maps message -> copy through subscriptionErrorMessage().
// ---------------------------------------------------------------------------

export const SUBSCRIPTION_ERROR_MESSAGES = {
  SALON_SUBSCRIPTION_INACTIVE: {
    ar: "الحجز الإلكتروني متوقف مؤقتاً لهذا الصالون. تواصل مع الصالون مباشرة لحجز موعدك.",
    en: "Online booking is temporarily paused for this salon. Please contact the salon directly to book.",
  },
  PLAN_SPECIALIST_LIMIT_REACHED: {
    ar: "بلغت حد المختصين النشطين في خطتك الحالية. عطّل مختصاً أو رقِّ خطتك لإضافة مختص جديد.",
    en: "You have reached the active-specialist limit of your current plan. Deactivate a specialist or upgrade your plan to add another.",
  },
  PLAN_SERVICE_LIMIT_REACHED: {
    ar: "بلغت حد الخدمات النشطة في خطتك الحالية. عطّل خدمة أو رقِّ خطتك لإضافة خدمة جديدة.",
    en: "You have reached the active-service limit of your current plan. Deactivate a service or upgrade your plan to add another.",
  },
  PLAN_SALON_LIMIT_REACHED: {
    ar: "خطتك الحالية تسمح بصالون واحد للحساب. رقِّ إلى خطة «نمو» لإضافة صالونات أخرى.",
    en: "Your current plan allows one salon per account. Upgrade to the Growth plan to add more salons.",
  },
  SALON_LIMIT_REACHED: {
    ar: "بلغت الحد الأقصى لعدد الصالونات للحساب (3).",
    en: "You have reached the maximum number of salons per account (3).",
  },
  PLATFORM_ADMIN_REQUIRED: {
    ar: "هذه العملية خاصة بمشرف المنصة.",
    en: "This action is restricted to platform admins.",
  },
  INVALID_PLAN_KEY: {
    ar: "الخطة المختارة غير معروفة.",
    en: "The selected plan is not recognized.",
  },
  INVALID_SUBSCRIPTION_MONTHS: {
    ar: "عدد الأشهر يجب أن يكون بين 1 و24.",
    en: "Months must be between 1 and 24.",
  },
  INVALID_PAYMENT_AMOUNT: {
    ar: "المبلغ غير صالح.",
    en: "The amount is not valid.",
  },
  INVALID_PAYMENT_METHOD: {
    ar: "طريقة الدفع غير معروفة.",
    en: "The payment method is not recognized.",
  },
  PAYMENT_REFERENCE_REQUIRED: {
    ar: "مرجع التحويل مطلوب عند تسجيل دفعة.",
    en: "A transfer reference is required when recording a payment.",
  },
  SUBSCRIPTION_NOT_FOUND: {
    ar: "لا يوجد اشتراك لهذا الصالون.",
    en: "This salon has no subscription record.",
  },
  SUBSCRIPTION_SUSPENDED: {
    ar: "اشتراك هذا الصالون موقوف. أعد تفعيله قبل التمديد.",
    en: "This salon's subscription is suspended. Reactivate it before extending.",
  },
  SUSPENSION_REASON_REQUIRED: {
    ar: "سبب الإيقاف مطلوب.",
    en: "A suspension reason is required.",
  },
  INVALID_SUBSCRIPTION_STATUS: {
    ar: "حالة الاشتراك غير معروفة.",
    en: "The subscription status is not recognized.",
  },
  INVALID_SUBSCRIPTION_NOTES: {
    ar: "الملاحظات طويلة جداً.",
    en: "The notes are too long.",
  },
  SALON_NOT_FOUND: {
    ar: "الصالون غير موجود.",
    en: "The salon was not found.",
  },
  PLATFORM_ADMIN_USER_NOT_FOUND: {
    ar: "لا يوجد حساب بهذا البريد.",
    en: "No account exists with this email.",
  },
  PLATFORM_ADMIN_CANNOT_REVOKE_SELF: {
    ar: "لا يمكنك سحب صلاحية المشرف من نفسك.",
    en: "You cannot revoke your own platform-admin access.",
  },
  PAYMENT_REFERENCE_DUPLICATE: {
    ar: "مرجع التحويل هذا مسجل مسبقاً لهذا الصالون — يبدو أن الدفعة سُجلت من قبل، فلم يُمدد الاشتراك مرة أخرى.",
    en: "This transfer reference is already recorded for this salon — the payment looks already registered, so the subscription was not extended again.",
  },
  IDEMPOTENCY_KEY_REQUIRED: {
    ar: "مفتاح منع التكرار مفقود. حدّث الصفحة وأعد المحاولة.",
    en: "The duplicate-protection key is missing. Refresh the page and retry.",
  },
  IDEMPOTENCY_KEY_CONFLICT: {
    ar: "مفتاح منع التكرار هذا استُخدم لدفعة مختلفة. حدّث الصفحة وابدأ تفعيلاً جديداً.",
    en: "This duplicate-protection key was used for a different payment. Refresh and start a new activation.",
  },
  PAYMENT_AMOUNT_BELOW_PLAN_PRICE: {
    ar: "المبلغ أقل من سعر الخطة للأشهر المختارة. صحّح المبلغ أو اكتب سبب الإعفاء/الخصم الصريح.",
    en: "The amount is below the plan price for the chosen months. Fix the amount or write an explicit comp/discount reason.",
  },
  CORRECTION_REASON_REQUIRED: {
    ar: "سبب التصحيح مطلوب ويُحفظ في سجل التدقيق.",
    en: "A correction reason is required and is kept in the audit log.",
  },
  SUBSCRIPTION_CORRECTION_EMPTY: {
    ar: "اختر إجراء تصحيح: تقصير تاريخ الانتهاء أو إبطال دفعة.",
    en: "Choose a correction: shorten the period end or void a payment.",
  },
  SUBSCRIPTION_CORRECTION_INVALID: {
    ar: "التصحيح غير صالح: تاريخ الانتهاء الجديد يجب أن يكون قبل الحالي.",
    en: "Invalid correction: the new period end must be before the current one.",
  },
  PAYMENT_NOT_FOUND: {
    ar: "الدفعة غير موجودة لهذا الصالون.",
    en: "That payment was not found for this salon.",
  },
  PAYMENT_ALREADY_VOIDED: {
    ar: "هذه الدفعة مبطلة مسبقاً.",
    en: "This payment is already voided.",
  },
  TEMPLATE_PLAN_REQUIRED: {
    ar: "قالب «المجلس» البريميوم متاح لباقة «نمو». عاينه الآن، ورقِّ باقتك من قسم الاشتراك لحفظه.",
    en: "The Majlis Edit premium template is a Growth-plan feature. Preview it now, and upgrade from the Subscription section to save it.",
  },
  PLATFORM_ADMIN_LAST_ADMIN: {
    ar: "لا يمكن إزالة آخر مشرف للمنصة.",
    en: "The last platform admin cannot be removed.",
  },
};

export const SUBSCRIPTION_ERROR_CODES = Object.keys(
  SUBSCRIPTION_ERROR_MESSAGES,
);

// Accepts a bare code, an Error, or a Supabase-style {message} object.
export function subscriptionErrorMessage(error, locale = "ar") {
  const raw =
    typeof error === "string"
      ? error
      : error && typeof error.message === "string"
        ? error.message
        : "";
  const code = SUBSCRIPTION_ERROR_CODES.find((candidate) =>
    raw.includes(candidate),
  );
  if (!code) return null;
  return SUBSCRIPTION_ERROR_MESSAGES[code][locale === "en" ? "en" : "ar"];
}
