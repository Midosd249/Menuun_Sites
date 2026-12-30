export type PlanKey = "solo" | "small" | "growth";
export type Plan = { key: PlanKey; priceSar: number; maxSpecialists: number; maxServices: number; servicesUnlimited: boolean; nameAr: string; nameEn: string };
export type SubscriptionRow = {
  plan_key: string | null;
  status: string | null;
  trial_ends_at: string | null;
  current_period_end: string | null;
  effective_status?: string | null;
  ends_at?: string | null;
  pending_plan_key?: string | null;
  pending_from?: string | null;
  suspension_reason?: string | null;
  platform_whatsapp?: string | null;
};
export const TRIAL_DAYS: number;
export const PLANS: Plan[];
export const RPC: Record<string, string>;
export function planByKey(key: string | null | undefined): Plan | null;
export function daysUntil(iso: string | null | undefined, now?: number): number | null;
export function expiryAlertLevel(days: number | null): "expired" | "day1" | "day3" | "day7" | null;
export function subscriptionState(sub: SubscriptionRow | null | undefined, now?: number): {
  status: string; endsAt: string | null; daysLeft: number | null;
  alert: "expired" | "day1" | "day3" | "day7" | null;
};
export function trialEndDate(from?: Date): Date;
export function whatsappOrderUrl(
  number: string | null | undefined,
  opts?: { salonName?: string; planKey?: string; lang?: "ar" | "en" },
): string | null;
export function limitErrorKind(message: string | null | undefined): "specialists" | "services" | "suspended" | "expired" | null;
export function limitErrorMessage(kind: string | null, lang?: "ar" | "en"): string | null;
export function slugSuggestion(nameEn: string | null | undefined): string;
export const SALON_TYPES: string[];
export function starterServices(type: string): Array<{ name_ar: string; name_en: string; price_sar: number; duration_minutes: number }>;
export function isMissingRpc(error: { code?: string; message?: string } | null | undefined): boolean;

export declare const DRAFT_TTL_MS: number;
export declare const LEGACY_DRAFT_KEY: string;
export declare function draftStorageKey(userId: string | null | undefined): string | null;
export declare function serializeDraft(draft: Record<string, unknown>, now?: number): string;
export declare function parseStoredDraft(raw: string | null | undefined, now?: number): Record<string, unknown> | null;
