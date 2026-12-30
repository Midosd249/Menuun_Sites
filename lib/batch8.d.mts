export declare const REVIEW_PUBLIC_THRESHOLD: number;
export type RatingSummary = {
  count: number;
  average: number | null;
  distribution: { star: number; count: number }[];
  publicReady: boolean;
  needed: number;
};
export declare function ratingSummary(ratings: number[], threshold?: number): RatingSummary;
export type LoyaltyProgress = {
  balance: number; threshold: number; inCycle: number; remaining: number;
  redeemable: number; percent: number; canRedeem: boolean;
};
export declare function loyaltyProgress(balance: number, threshold: number): LoyaltyProgress;
export declare function periodDelta(
  current: number, previous: number,
): { pct: number; direction: "up" | "down" | "flat" } | null;
export declare function commissionFor(
  rows: { status: string; collectedSar: number }[], ratePercent: number,
): { appointments: number; collectedSar: number; ratePercent: number; commissionSar: number };
export declare function buildCsv(headers: string[], rows: unknown[][]): string;
