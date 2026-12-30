export declare const MANAGE_TOKEN_BYTES: number;
export declare const MANAGE_TOKEN_PATTERN: RegExp;
export declare const DEFAULT_REMINDER_TEMPLATE: string;
export interface ClientPolicy {
  salon_id?: string;
  cancel_notice_hours: number;
  reschedule_notice_hours: number;
  reminders_enabled: boolean;
  reminder_offsets_hours: number[];
  reminder_template: string;
  updated_at?: string;
}
export declare const DEFAULT_CLIENT_POLICY: Readonly<ClientPolicy>;
export declare const TEMPLATE_PLACEHOLDERS: string[];

export declare function isManageTokenShape(token: unknown): boolean;
export declare function bytesToBase64Url(bytes: Iterable<number>): string;
export declare function generateManageToken(
  randomBytes?: (length: number) => Iterable<number>,
): string;
export declare function buildManageLink(
  origin: unknown,
  token: unknown,
): string | null;
export declare function extractManageToken(input: unknown): string | null;
export declare function isSafeManageOrigin(origin: unknown): boolean;
export declare function isSafeManageLink(
  value: unknown,
  expectedOrigin?: unknown,
): boolean;
export declare function escapeIcsText(value: unknown): string;
export declare function foldIcsLine(line: unknown): string;
export declare function buildAppointmentIcs(input?: {
  startsAt?: string;
  starts_at?: string;
  endsAt?: string;
  ends_at?: string;
  durationMinutes?: number;
  serviceName?: string;
  salonName?: string;
  specialistName?: string;
  bookingCode?: string | null;
  appointmentId?: string;
  uid?: string;
  english?: boolean;
  now?: string;
}): string;
export declare function sanitizeTemplateValue(
  value: unknown,
  maxLength?: number,
): string;

export interface ReminderTemplateVars {
  client_name?: string;
  salon_name?: string;
  service?: string;
  date?: string;
  time?: string;
  manage_link?: string;
  expected_origin?: string;
}
export declare function renderReminderTemplate(
  template: string | null | undefined,
  vars?: ReminderTemplateVars,
): string;
export declare function buildWhatsAppReminderMessage(
  input?: ReminderTemplateVars & {
    template?: string;
    reminder_template?: string;
  },
): string;
export declare function buildWhatsAppUrl(
  phone: unknown,
  message?: string,
): string | null;

export declare function policyDeadline(
  startsAt: unknown,
  noticeHours: unknown,
): string | null;
export declare function canActWithinPolicy(input?: {
  startsAt?: unknown;
  noticeHours?: unknown;
  now?: unknown;
  status?: string;
}): boolean;
export declare function canCancelWithinPolicy(input?: {
  startsAt?: unknown;
  starts_at?: unknown;
  noticeHours?: unknown;
  cancelNoticeHours?: unknown;
  cancel_notice_hours?: unknown;
  now?: unknown;
  status?: string;
}): boolean;
export declare function canRescheduleWithinPolicy(input?: {
  startsAt?: unknown;
  starts_at?: unknown;
  noticeHours?: unknown;
  rescheduleNoticeHours?: unknown;
  reschedule_notice_hours?: unknown;
  now?: unknown;
  status?: string;
}): boolean;
export declare function reminderDueAt(
  startsAt: unknown,
  offsetHours: unknown,
): string | null;
export declare function dueReminderOffset(input?: {
  startsAt?: unknown;
  starts_at?: unknown;
  offsets?: number[];
  reminder_offsets_hours?: number[];
  sentOffsets?: number[];
  sent_offsets?: number[];
  remindersEnabled?: boolean;
  reminders_enabled?: boolean;
  status?: string;
  now?: unknown;
}): number | null;
export declare function isReminderDue(
  input?: Parameters<typeof dueReminderOffset>[0],
): boolean;
export declare function validateClientPolicy(input?: {
  cancel_notice_hours?: unknown;
  cancelNoticeHours?: unknown;
  reschedule_notice_hours?: unknown;
  rescheduleNoticeHours?: unknown;
  reminder_offsets_hours?: unknown;
  reminderOffsetsHours?: unknown;
  reminder_template?: unknown;
  reminderTemplate?: unknown;
}): string[];
export declare const MANAGE_LINK_ERROR_MESSAGES: Record<
  string,
  { ar: string; en: string }
>;
export declare function manageLinkErrorMessage(
  error: unknown,
  locale?: "ar" | "en",
): string;
