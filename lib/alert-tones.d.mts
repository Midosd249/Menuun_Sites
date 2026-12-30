export type ToneNote = { hz: number; at: number; dur: number; type: OscillatorType };
export type BuiltInTone = { id: string; labelAr: string; labelEn: string; notes: ToneNote[] };
export type ToneSettings = {
  enabled: boolean; muted: boolean; toneId: string; volume: number;
  customName: string | null;
};
export const BUILT_IN_TONES: BuiltInTone[];
export const CUSTOM_TONE_ID: string;
export const MAX_CUSTOM_TONE_BYTES: number;
export const DEFAULT_TONE_SETTINGS: ToneSettings;
export const REMINDER_WINDOW_MINUTES: number;
export function normalizeToneSettings(raw: unknown): ToneSettings;
export function chooseTone(
  settings: unknown, hasCustomFile: boolean,
): { kind: "builtin"; tone: BuiltInTone } | { kind: "custom" } | null;
export function resolvePlayableTone(
  settings: unknown, hasCustomFile: boolean,
): { kind: "builtin"; tone: BuiltInTone; fellBack?: boolean } | { kind: "custom" } | null;
export function validateCustomToneFile(
  file: { type?: string; name?: string; size?: number } | null | undefined,
): string | null;
export function reminderState(
  startsAt: string, now?: number,
): { state: "due" | "waiting" | "past"; msUntilWindow: number };
export function enqueueAlert<T extends { id: string }>(
  queue: T[], alert: T, seenIds?: Set<string>,
): T[];
