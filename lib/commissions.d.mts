export interface CommissionRule {
  id?: string;
  barber_id: string | null;
  service_id: string | null;
  kind: "percent" | "fixed";
  value: number;
  is_active?: boolean;
}
export declare function computeCommission(
  rule: CommissionRule | null | undefined,
  baseAmountSar: number,
): number;
export declare function resolveCommissionRule(
  rules: CommissionRule[] | null | undefined,
  barberId: string | null,
  serviceId: string | null,
): CommissionRule | null;
export declare function commissionTotals(
  entries: Array<{ status: string; amount_sar: number }> | null | undefined,
): { outstandingSar: number; paidSar: number };
