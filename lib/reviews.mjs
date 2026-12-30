// Review display helpers (UI mirror — token, duplicate, self-review,
// hide-reason and threshold rules are enforced in the database).

export const REVIEW_AVERAGE_THRESHOLD = 3;

export function summarizeReviews(reviews) {
  const visible = (reviews || []).filter((r) => r.status !== "hidden");
  const hidden = (reviews || []).filter((r) => r.status === "hidden");
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;
  // Average/distribution cover ALL verified reviews (visible + hidden)
  // so hiding a low review can never inflate the public average.
  for (const r of reviews || []) {
    if (distribution[r.rating] !== undefined) distribution[r.rating] += 1;
    sum += Number(r.rating) || 0;
  }
  return {
    visibleCount: visible.length,
    hiddenCount: hidden.length,
    // No public average before a real threshold (plan rule).
    average:
      visible.length >= REVIEW_AVERAGE_THRESHOLD
        ? Math.round((sum / (visible.length + hidden.length)) * 100) / 100
        : null,
    distribution,
  };
}

export function validateReviewInput({ rating, comment, displayName }) {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return { ok: false, reason: "INVALID_REVIEW" };
  }
  if ((comment || "").length > 1000) {
    return { ok: false, reason: "INVALID_REVIEW" };
  }
  if ((displayName || "").trim().length > 60) {
    return { ok: false, reason: "INVALID_REVIEW" };
  }
  return { ok: true, reason: null };
}

export function reviewLinkPath(token) {
  return `/review/${encodeURIComponent(token)}`;
}
