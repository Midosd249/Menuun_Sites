export type PlanKey = "solo" | "small" | "growth";
export type SubscriptionStatus = "trial" | "active" | "expired" | "suspended";
export type PaymentMethod = "bank_transfer" | "cash" | "other";

export interface PlanFeature {
  ar: string;
  en: string;
}

export interface Plan {
  key: PlanKey;
  name_ar: string;
  name_en: string;
  price_sar_monthly: number;
  price_includes_vat: boolean;
  currency: string;
  max_specialists: number;
  max_active_services: number;
  services_unlimited: boolean;
  max_salons: number;
  premium_templates: boolean;
  features: PlanFeature[];
}

export interface SubscriptionLike {
  status?: string | null;
  effective_status?: string | null;
  trial_ends_at?: string | null;
  current_period_end?: string | null;
  ends_at?: string | null;
}

export declare const TRIAL_DAYS: number;
export declare const TRIAL_PLAN_KEY: PlanKey;
export declare const CURRENCY: string;
export declare const UNLIMITED_SERVICES_CAP: number;
export declare const PLANS: Plan[];
export declare const PLAN_KEYS: PlanKey[];
export declare const PLANS_BY_KEY: Record<PlanKey, Plan>;
export declare function isPlanKey(key: unknown): key is PlanKey;
export declare function getPlan(key: unknown): Plan | null;
export declare const PREMIUM_TEMPLATE_PLAN_KEY: PlanKey;
export declare const PREMIUM_TEMPLATE_FEATURE: PlanFeature;
export declare function planIncludesPremiumTemplates(key: unknown): boolean;

export declare const MANAGED_SETUP: {
  label_ar: string;
  label_en: string;
  price_sar: null;
  description_ar: string;
  description_en: string;
};

export declare const PAYMENT_METHODS: PaymentMethod[];
export declare const PAYMENT_METHOD_LABELS: Record<
  PaymentMethod,
  { ar: string; en: string }
>;
export declare const SUBSCRIPTION_STATUSES: SubscriptionStatus[];
export declare const SUBSCRIPTION_STATUS_LABELS: Record<
  SubscriptionStatus,
  { ar: string; en: string }
>;

export declare function subscriptionEffectiveStatus(
  subscription: SubscriptionLike | null | undefined,
  now?: Date,
): SubscriptionStatus;
export declare function isBookingOpen(
  subscription: SubscriptionLike | null | undefined,
  now?: Date,
): boolean;
export declare function subscriptionEndsAt(
  subscription: SubscriptionLike | null | undefined,
): string | null;
export declare function subscriptionDaysRemaining(
  subscription: SubscriptionLike | null | undefined,
  now?: Date,
): number | null;

export declare function normalizeWhatsAppNumber(
  raw: unknown,
): string | null;
export declare function platformWhatsAppNumber(
  envValue?: string | null,
): string | null;
export declare function buildPlatformWhatsAppUrl(
  message?: string,
  envValue?: string | null,
): string | null;
export declare function sanitizeSalonNameForMessage(salonName: unknown): string;
export declare function buildActivationWhatsAppMessage(options?: {
  salonName?: string;
  planKey?: string;
  locale?: "ar" | "en";
}): string;

export declare const SUBSCRIPTION_ERROR_MESSAGES: Record<
  string,
  { ar: string; en: string }
>;
export declare const SUBSCRIPTION_ERROR_CODES: string[];
export declare function subscriptionErrorMessage(
  error: unknown,
  locale?: "ar" | "en",
): string | null;
