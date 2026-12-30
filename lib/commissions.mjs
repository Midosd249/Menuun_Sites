// Commission helpers (UI mirror — accrual on completed+collected
// appointments and rule resolution are enforced in the database).

export function computeCommission(rule, baseAmountSar) {
  if (!rule) return 0;
  const value = Number(rule.value) || 0;
  if (rule.kind === "fixed") return Math.round(value * 100) / 100;
  const base = Number(baseAmountSar) || 0;
  return Math.round(base * value) / 100;
}

// Most specific active rule wins: barber+service > barber > service >
// salon default (mirrors private.resolve_commission_rule).
export function resolveCommissionRule(rules, barberId, serviceId) {
  const candidates = (rules || []).filter(
    (r) =>
      r.is_active !== false &&
      (r.barber_id == null || r.barber_id === barberId) &&
      (r.service_id == null || r.service_id === serviceId),
  );
  candidates.sort((a, b) => {
    const score = (r) =>
      (r.barber_id != null ? 2 : 0) + (r.service_id != null ? 1 : 0);
    return score(b) - score(a);
  });
  return candidates[0] || null;
}

export function commissionTotals(entries) {
  let outstanding = 0;
  let paid = 0;
  for (const e of entries || []) {
    if (e.status === "accrued") outstanding += Number(e.amount_sar) || 0;
    if (e.status === "paid") paid += Number(e.amount_sar) || 0;
  }
  return {
    outstandingSar: Math.round(outstanding * 100) / 100,
    paidSar: Math.round(paid * 100) / 100,
  };
}
