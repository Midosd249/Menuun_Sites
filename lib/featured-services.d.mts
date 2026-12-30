export declare const MAX_FEATURED: number;
export declare function toggleFeatured(
  ids: readonly string[] | null | undefined,
  id: string,
): { ids: string[]; error: "FEATURED_LIMIT" | "INVALID_SERVICE_ID" | null };
export declare function moveFeatured(
  ids: readonly string[] | null | undefined,
  id: string,
  direction: -1 | 1 | "up" | "down",
): string[];
export declare function orderFeatured<
  T extends { id: string; is_active?: boolean; sort_order?: number },
>(services: readonly T[] | null | undefined, ids: readonly string[] | null | undefined): T[];
