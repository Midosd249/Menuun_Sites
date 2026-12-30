// Batch 8 pure UI logic: loyalty, reviews, reports, commissions.
// No data access here — the backend contract (parallel branch) feeds these
// shapes; components stay honest when data is missing or below threshold.

// A public average is only shown once enough verified reviews exist, so a
// single 5-star (or 1-star) never poses as the salon's rating (plan batch 8).
export const REVIEW_PUBLIC_THRESHOLD = 3;

export function ratingSummary(ratings, threshold = REVIEW_PUBLIC_THRESHOLD) {
  const clean = (ratings || []).filter(
    (r) => Number.isFinite(r) && r >= 1 && r <= 5,
  );
  const count = clean.length;
  const distribution = [5, 4, 3, 2, 1].map((star) => ({
    star,
    count: clean.filter((r) => Math.round(r) === star).length,
  }));
  if (count < threshold) {
    return { count, average: null, distribution, publicReady: false, needed: threshold - count };
  }
  const average = clean.reduce((sum, r) => sum + r, 0) / count;
  return {
    count,
    average: Math.round(average * 10) / 10,
    distribution,
    publicReady: true,
    needed: 0,
  };
}

// Loyalty progress toward the next reward. `balance` is visits or points
// depending on the salon's rule mode; `threshold` is the reward cost.
export function loyaltyProgress(balance, threshold) {
  const safeThreshold = Math.max(1, Math.floor(threshold) || 1);
  const safeBalance = Math.max(0, Math.floor(balance) || 0);
  const redeemable = Math.floor(safeBalance / safeThreshold);
  const inCycle = safeBalance % safeThreshold;
  return {
    balance: safeBalance,
    threshold: safeThreshold,
    inCycle,
    remaining: redeemable > 0 && inCycle === 0 ? 0 : safeThreshold - inCycle,
    redeemable,
    percent: Math.min(100, Math.round((inCycle / safeThreshold) * 100)),
    canRedeem: redeemable > 0,
  };
}

// Period-over-period delta for report KPIs. Returns null when there is no
// honest comparison (previous period zero/absent) instead of "+∞%".
export function periodDelta(current, previous) {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) {
    return null;
  }
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  return { pct: Math.round(pct * 10) / 10, direction: pct > 0 ? "up" : pct < 0 ? "down" : "flat" };
}

// Commission is earned only on collected money from completed appointments
// (plan batch 8b): callers pass collected rows; cancelled/no-show/unpaid
// rows must already be excluded by the backend, and are excluded here too
// as a second line of defence.
export function commissionFor(rows, ratePercent) {
  const rate = Math.min(100, Math.max(0, Number(ratePercent) || 0));
  const eligible = (rows || []).filter(
    (row) => row && row.status === "completed" && Number(row.collectedSar) > 0,
  );
  const collected = eligible.reduce((sum, row) => sum + Number(row.collectedSar), 0);
  return {
    appointments: eligible.length,
    collectedSar: Math.round(collected * 100) / 100,
    ratePercent: rate,
    commissionSar: Math.round(collected * rate) / 100,
  };
}

// RFC-4180-ish CSV with a UTF-8 BOM so Excel opens Arabic correctly.
// Formula-injection guard: cells starting with = + - @ get a leading quote.
export function buildCsv(headers, rows) {
  const cell = (value) => {
    let text = value === null || value === undefined ? "" : String(value);
    if (/^\s*[=+\-@]/.test(text) || /^[\t\r]/.test(text)) text = "'" + text;
    return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  };
  const lines = [headers, ...(rows || [])].map((row) => row.map(cell).join(","));
  return "﻿" + lines.join("\r\n") + "\r\n";
}
