export type QueueState = "serving" | "called" | "waiting" | "upcoming";
export type QueueAction = "arrived" | "called" | "serving" | "waiting" | "reset";
export type QueueDisplayMode = "code" | "first_name" | "code_first_name";
export type QueueSettings = {
  display_mode: QueueDisplayMode;
  show_service: boolean;
  show_specialist: boolean;
  sound_default: boolean;
};
export type QueueEntry = {
  entry_key: string;
  appointment_id: string;
  appointment_ids: string[];
  group_id: string | null;
  party_size: number;
  customer_name: string | null;
  first_name: string | null;
  booking_code: string | null;
  code: string | null;
  barber_id: string | null;
  barber_names: string[];
  barber_names_en: string[];
  service_names_ar: string[];
  service_names_en: string[];
  starts_at: string | null;
  ends_at: string | null;
  duration_minutes: number;
  status: string | null;
  source: string | null;
  arrived_at: string | null;
  called_at: string | null;
  serving_started_at: string | null;
  state: QueueState;
  position?: number;
  position_ahead?: number;
  estimated_wait_minutes?: number;
  estimated_start_at?: string | null;
};
export type QueueLane = {
  barber_id: string | null;
  barber_name: string | null;
  barber_name_en: string | null;
  entries: QueueEntry[];
};
export type QueueDisplayEntry = {
  entry_key: string | null;
  code: string | null;
  display_name: string | null;
  state: QueueState;
  position: number | null;
  position_ahead: number | null;
  party_size: number;
  service_names_ar: string[];
  service_names_en: string[];
  specialist_names: string[];
  specialist_names_en: string[];
  starts_at: string | null;
  estimated_wait_minutes: number | null;
  estimated_start_at: string | null;
  called_at: string | null;
};
export type QueueDisplayLane = {
  barber_id: string | null;
  barber_name: string | null;
  barber_name_en: string | null;
  entries: QueueDisplayEntry[];
};
export type QueueDisplayPayload = {
  ok: true;
  generated_at: string | null;
  settings: QueueSettings;
  salon: {
    name_ar: string | null;
    name_en: string | null;
    slug: string | null;
    logo_url: string | null;
    primary_color: string;
    accent_color: string;
    template_key: string | null;
    timezone: string;
  };
  lanes: QueueDisplayLane[];
};

export const QUEUE_STATES: QueueState[];
export const QUEUE_ACTIONS: QueueAction[];
export const DISPLAY_MODES: QueueDisplayMode[];
export const DEFAULT_QUEUE_SETTINGS: QueueSettings;
export const QUEUE_TOKEN_PATTERN: RegExp;
export function isQueueTokenShape(token: unknown): boolean;
export function buildQueueDisplayLink(origin: string, token: string): string | null;
export function firstNameOf(name: unknown): string | null;
export function shortQueueCode(bookingCode: unknown): string | null;
export function deriveQueueState(entry?: {
  serving_started_at?: string | null;
  called_at?: string | null;
  arrived_at?: string | null;
}): QueueState;
export function compareQueueEntries(a: QueueEntry, b: QueueEntry): number;
export function collapseQueueRows(rows?: Array<Record<string, unknown>>): QueueEntry[];
export function servingRemainingMinutes(
  entry: { serving_started_at?: string | null; duration_minutes?: number },
  now?: number,
): number;
export function buildQueueLanes(entries?: QueueEntry[], now?: number): QueueLane[];
export function toDisplayEntry(
  entry: Partial<QueueEntry> & Record<string, unknown>,
  settings?: QueueSettings,
): QueueDisplayEntry;
export function sanitizeQueueDisplayPayload(
  payload: unknown,
): QueueDisplayPayload | null;
export function detectNewCalls(
  previousLanes?: QueueDisplayLane[],
  nextLanes?: QueueDisplayLane[],
): QueueDisplayEntry[];
export function isMissingQueueBackend(
  error: { code?: string; message?: string } | null | undefined,
): boolean;
export const QUEUE_ERROR_MESSAGES: Record<string, { ar: string; en: string }>;
export function queueErrorMessage(error: unknown, locale?: "ar" | "en"): string;
export function displayLabel(
  entry?: Partial<QueueDisplayEntry> & Record<string, unknown>,
  mode?: QueueDisplayMode,
): string;
export function sortDisplayLanes(
  lanes?: QueueDisplayLane[],
): QueueDisplayLane[];
export function queueSummary(lanes?: QueueDisplayLane[]): {
  serving: Array<{ entry: QueueDisplayEntry; lane: QueueDisplayLane }>;
  called: Array<{ entry: QueueDisplayEntry; lane: QueueDisplayLane }>;
  waitingCount: number;
  upcomingCount: number;
  total: number;
  next: { entry: QueueDisplayEntry; lane: QueueDisplayLane } | null;
};
