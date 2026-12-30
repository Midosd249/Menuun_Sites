export declare const REVIEW_AVERAGE_THRESHOLD: number;
export declare function summarizeReviews(
  reviews: Array<{ rating: number; status?: string }> | null | undefined,
): {
  visibleCount: number;
  hiddenCount: number;
  average: number | null;
  distribution: Record<number, number>;
};
export declare function validateReviewInput(input: {
  rating: number;
  comment?: string | null;
  displayName?: string | null;
}): { ok: boolean; reason: string | null };
export declare function reviewLinkPath(token: string): string;
