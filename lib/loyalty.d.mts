export interface LoyaltySettings {
  enabled: boolean;
  points_per_visit: number;
  points_per_sar: number;
  redemption_min_points: number;
  expiry_days: number | null;
  reward_label_ar: string | null;
  reward_label_en: string | null;
}
export declare function computeEarnPoints(
  settings: Partial<LoyaltySettings> | null | undefined,
  totalSar: number,
): number;
export declare function canRedeem(
  settings: Partial<LoyaltySettings> | null | undefined,
  balance: number,
  points: number,
): { ok: boolean; reason: string | null };
export declare function loyaltyProgress(
  settings: Partial<LoyaltySettings> | null | undefined,
  balance: number,
): { ready: boolean; remaining: number | null; ratio: number };
