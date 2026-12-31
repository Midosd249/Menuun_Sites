export type BookingErrorKind =
  | "conflict" | "outside_hours" | "salon_unavailable" | "service_unavailable" | "idempotency"
  | "barber_unavailable" | "invalid_name" | "invalid_phone" | "note_too_long"
  | "invalid_request" | "subscription_inactive" | "rate_limited"
  | "network" | "server";
export function rateLimitMessage(retryAfterSeconds: unknown, english: boolean): string;
export function parseRetryAfterSeconds(error: unknown): number | null;
export function bookingErrorKind(error: unknown): BookingErrorKind;
export function bookingErrorMessage(
  error: unknown, english: boolean,
): { kind: BookingErrorKind; text: string };
export function nearestAlternativeSlots<T extends { starts_at: string }>(
  slots: T[], wantedStartsAt: string, limit?: number,
): T[];
