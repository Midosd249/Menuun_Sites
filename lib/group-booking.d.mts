export declare const GROUP_MIN: number;
export declare const GROUP_MAX: number;
export declare const GROUP_MODES: string[];
export declare function validateGroupInput(
  participants: Array<{ service_id: string; label?: string | null }>,
): string | null;
export declare function groupTotalPrice(
  participants: Array<{ service_id: string }>,
  servicesById: Record<string, { price_sar?: number | string }>,
): number;
export declare function modeLabel(mode: string, locale: string): string;
export declare function modeUsedLabel(modeUsed: string, locale: string): string;
export interface GroupSlot {
  startsAt: string;
  endsAt: string;
  modeUsed: string | null;
  totalPrice: number;
  assignments: Array<Record<string, unknown>>;
}
export declare function parseGroupSlots(payload: unknown): GroupSlot[];
export declare function formatGroupTimeRange(
  startsAt: string,
  endsAt: string,
  locale: string,
  timeZone?: string,
): string;
export declare function newIdempotencyKey(): string;
