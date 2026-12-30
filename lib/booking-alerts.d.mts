export const NEW_BOOKING_COLUMNS: string;
export const MINIMAL_BOOKING_COLUMNS: string;
export function stripOptionalAlertColumns(columns: string): string;
export function isAlertPermissionError(
  error: { code?: string; message?: string } | null | undefined,
): boolean;
export function selectBookingAlert<T>(
  build: (columns: string) => PromiseLike<{ data: T; error: unknown }>,
): Promise<{ data: T; error: unknown }>;
export function advancePollCursor(
  cursor: string,
  rows: Array<{ created_at?: string }> | null | undefined,
  limit: number,
): string;
