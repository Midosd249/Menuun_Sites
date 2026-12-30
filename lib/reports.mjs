// Report/CSV helpers for batch 8. The database computes the numbers
// and enforces role scoping (revenue owner/manager, specialist own
// appointments); these pure functions only compare and render.

export function deltaPct(current, previous) {
  const cur = Number(current);
  const prev = Number(previous);
  if (!Number.isFinite(cur) || !Number.isFinite(prev) || prev === 0) {
    return null;
  }
  return Math.round(((cur - prev) / Math.abs(prev)) * 10000) / 100;
}

export function compareSummaries(summary, previousSummary) {
  const keys = [
    "appointments_total", "completed", "cancelled", "no_show",
    "revenue_collected_sar", "new_clients", "returning_clients",
  ];
  const out = {};
  for (const key of keys) {
    const cur = summary?.[key] ?? null;
    const prev = previousSummary?.[key] ?? null;
    out[key] = {
      current: cur,
      previous: prev,
      delta: cur === null || prev === null ? null : cur - prev,
      delta_pct: cur === null || prev === null ? null : deltaPct(cur, prev),
    };
  }
  return out;
}

// RFC-4180 escaping + spreadsheet formula-injection guard: a cell
// starting with = + - @ (or tab/CR) is prefixed with an apostrophe so
// client names/notes can never execute as formulas in Excel/Sheets.
export function escapeCsvCell(value) {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (/^\s*[=+\-@]/.test(text) || /^[\t\r]/.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) text = `"${text.replaceAll('"', '""')}"`;
  return text;
}

export function toCsv(rows, columns) {
  const header = columns.map((c) => escapeCsvCell(c.label)).join(",");
  const lines = (rows || []).map((row) =>
    columns.map((c) => escapeCsvCell(row[c.key])).join(","),
  );
  // BOM so Excel opens Arabic UTF-8 correctly.
  return "\uFEFF" + [header, ...lines].join("\r\n") + "\r\n";
}

export const APPOINTMENT_CSV_COLUMNS = [
  { key: "appointment_id", label: "appointment_id" },
  { key: "booking_code", label: "booking_code" },
  { key: "starts_at", label: "starts_at" },
  { key: "ends_at", label: "ends_at" },
  { key: "status", label: "status" },
  { key: "customer_name", label: "customer_name" },
  { key: "customer_phone", label: "customer_phone" },
  { key: "barber_name", label: "barber_name" },
  { key: "service_name_ar", label: "service_name_ar" },
  { key: "price_sar_snapshot", label: "price_sar" },
  { key: "is_paid", label: "is_paid" },
  { key: "paid_amount_sar", label: "paid_amount_sar" },
  { key: "payment_method", label: "payment_method" },
  { key: "paid_at", label: "paid_at" },
  { key: "source", label: "source" },
];

export function appointmentsToCsv(exportResult) {
  return toCsv(exportResult?.rows || [], APPOINTMENT_CSV_COLUMNS);
}

export function reportSummaryToCsv(report) {
  const comparison = compareSummaries(
    report?.summary, report?.previous_summary);
  const rows = Object.entries(comparison).map(([metric, v]) => ({
    metric,
    current: v.current,
    previous: v.previous,
    delta: v.delta,
    delta_pct: v.delta_pct,
  }));
  return toCsv(rows, [
    { key: "metric", label: "metric" },
    { key: "current", label: "current_period" },
    { key: "previous", label: "previous_period" },
    { key: "delta", label: "delta" },
    { key: "delta_pct", label: "delta_pct" },
  ]);
}
