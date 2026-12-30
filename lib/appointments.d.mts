export type AppointmentStatus =
  | "pending"
  | "confirmed"
  | "reschedule_requested"
  | "completed"
  | "cancelled"
  | "no_show";

export declare const APPOINTMENT_STATUSES: AppointmentStatus[];
export declare const TERMINAL_STATUSES: AppointmentStatus[];
export declare const TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]>;
export declare const STATUS_LABELS: Record<
  AppointmentStatus,
  { ar: string; en: string }
>;
export declare const CANCELLATION_REASONS: Array<{ ar: string; en: string }>;
export declare const ERROR_MESSAGES: Record<
  string,
  { ar: string; en: string }
>;

export declare function isTerminalStatus(status: unknown): boolean;
export declare function canTransition(from: unknown, to: unknown): boolean;
export declare function nextStatuses(status: unknown): AppointmentStatus[];
export declare function statusLabel(
  status: unknown,
  locale?: "ar" | "en",
): string;
export declare function appointmentErrorMessage(
  error: unknown,
  locale?: "ar" | "en",
): string;
export declare function normalizePhone(phone: unknown): string;
export declare function maskPhone(phone: unknown): string;

export interface ServiceSequenceItem {
  serviceId: string;
  sortOrder: number;
  offsetMinutes: number;
  durationMinutes: number;
  bufferMinutes: number;
  priceSar: number;
  startsAt: string | null;
  endsAt: string | null;
}

export declare function planServiceSequence(
  services: Array<{
    id: string;
    durationMinutes?: number;
    duration_minutes?: number;
    bufferMinutes?: number;
    buffer_minutes?: number;
    priceSar?: number;
    price_sar?: number;
  }>,
  startsAtISO?: string,
): {
  items: ServiceSequenceItem[];
  totalPriceSar: number;
  spanMinutes: number;
  blockedMinutes: number;
  endsAt: string | null;
  blockedUntil: string | null;
};

export declare function computeSlotStarts(input: {
  business: { opens: number; closes: number } | null;
  weekly?: { opens: number; closes: number } | "off" | null;
  busy?: Array<{ start: number; end: number }>;
  blockedMinutes: number;
  stepMinutes?: number;
  earliestStart?: number;
}): number[];

export declare function validateManualBooking(input?: {
  customerName?: string;
  customerPhone?: string;
  serviceIds?: string[];
  startsAt?: string;
  status?: string;
  internalNote?: string;
}): string[];

export declare function encodeCursor(
  cursor: { startsAt: string; id: string } | null,
): string | null;
export declare function decodeCursor(
  encoded: unknown,
): { startsAt: string; id: string } | null;
export declare function cursorFromRows(
  rows: Array<{ starts_at?: string; id?: string }>,
): string | null;
