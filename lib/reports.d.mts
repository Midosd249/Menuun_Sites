export declare function deltaPct(
  current: number | null | undefined,
  previous: number | null | undefined,
): number | null;
export declare function compareSummaries(
  summary: Record<string, number | null> | null | undefined,
  previousSummary: Record<string, number | null> | null | undefined,
): Record<string, {
  current: number | null;
  previous: number | null;
  delta: number | null;
  delta_pct: number | null;
}>;
export declare function escapeCsvCell(value: unknown): string;
export declare function toCsv(
  rows: Array<Record<string, unknown>>,
  columns: Array<{ key: string; label: string }>,
): string;
export declare const APPOINTMENT_CSV_COLUMNS: Array<{
  key: string;
  label: string;
}>;
export declare function appointmentsToCsv(exportResult: {
  rows?: Array<Record<string, unknown>>;
} | null | undefined): string;
export declare function reportSummaryToCsv(report: {
  summary?: Record<string, number | null>;
  previous_summary?: Record<string, number | null>;
} | null | undefined): string;
