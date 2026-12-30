// Loyalty helpers (UI mirror only — the batch-8 migration enforces
// earning, redemption minimums, expiry and roles in the database).
// Points are a salon-defined courtesy, never money: nothing here
// discounts a price.

export function computeEarnPoints(settings, totalSar) {
  if (!settings || !settings.enabled) return 0;
  const perVisit = Number(settings.points_per_visit) || 0;
  const perSar = Number(settings.points_per_sar) || 0;
  const total = Number(totalSar) || 0;
  return Math.max(0, perVisit + Math.floor(total * perSar));
}

export function canRedeem(settings, balance, points) {
  if (!settings || !settings.enabled) {
    return { ok: false, reason: "LOYALTY_NOT_ENABLED" };
  }
  if (!Number.isInteger(points) || points <= 0) {
    return { ok: false, reason: "INVALID_LOYALTY_REDEMPTION" };
  }
  if (points < (Number(settings.redemption_min_points) || 1)) {
    return { ok: false, reason: "LOYALTY_BELOW_REDEMPTION_MINIMUM" };
  }
  if (points > (Number(balance) || 0)) {
    return { ok: false, reason: "LOYALTY_INSUFFICIENT_BALANCE" };
  }
  return { ok: true, reason: null };
}

export function loyaltyProgress(settings, balance) {
  const min = Number(settings?.redemption_min_points) || 0;
  const bal = Number(balance) || 0;
  if (!settings?.enabled || min <= 0) {
    return { ready: false, remaining: null, ratio: 0 };
  }
  return {
    ready: bal >= min,
    remaining: Math.max(0, min - bal),
    ratio: Math.min(1, bal / min),
  };
}
