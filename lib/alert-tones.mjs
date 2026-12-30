// In-app alert tones (zero budget): built-in tones are synthesized with
// WebAudio in the browser — no audio files, no network, no paid service.
// A custom file uploaded by the user lives only in that browser's
// IndexedDB (see app/components/tone-settings.tsx); settings live in
// localStorage. Nothing here promises sound while the page is closed:
// browsers require a user gesture before audio, and a locked-screen Push
// notification always plays the operating system's own sound — web code
// cannot choose it.

export const BUILT_IN_TONES = [
  {
    id: "chime",
    labelAr: "رنين هادئ",
    labelEn: "Soft chime",
    notes: [
      { hz: 659.25, at: 0, dur: 0.24, type: "sine" },
      { hz: 880, at: 0.16, dur: 0.28, type: "sine" },
    ],
  },
  {
    id: "bell",
    labelAr: "جرس واضح",
    labelEn: "Clear bell",
    notes: [
      { hz: 1046.5, at: 0, dur: 0.5, type: "triangle" },
      { hz: 1568, at: 0.02, dur: 0.4, type: "sine" },
      { hz: 1046.5, at: 0.38, dur: 0.55, type: "triangle" },
    ],
  },
  {
    id: "pulse",
    labelAr: "نبضات قصيرة",
    labelEn: "Short pulses",
    notes: [
      { hz: 523.25, at: 0, dur: 0.14, type: "square" },
      { hz: 523.25, at: 0.2, dur: 0.14, type: "square" },
      { hz: 783.99, at: 0.4, dur: 0.22, type: "square" },
    ],
  },
  {
    id: "rise",
    labelAr: "صعود لطيف",
    labelEn: "Gentle rise",
    notes: [
      { hz: 440, at: 0, dur: 0.22, type: "sine" },
      { hz: 554.37, at: 0.14, dur: 0.22, type: "sine" },
      { hz: 659.25, at: 0.28, dur: 0.34, type: "sine" },
    ],
  },
];

export const CUSTOM_TONE_ID = "custom";
export const MAX_CUSTOM_TONE_BYTES = 2 * 1024 * 1024; // 2 MB, local only

export const DEFAULT_TONE_SETTINGS = {
  enabled: false, // off until the user explicitly enables (autoplay policy)
  muted: false,
  toneId: "chime",
  volume: 0.55,
  customName: null,
};

/** Coerce anything read from localStorage into safe settings. */
export function normalizeToneSettings(raw) {
  const input = raw && typeof raw === "object" ? raw : {};
  const toneId = typeof input.toneId === "string" &&
    (input.toneId === CUSTOM_TONE_ID ||
      BUILT_IN_TONES.some((tone) => tone.id === input.toneId))
    ? input.toneId
    : DEFAULT_TONE_SETTINGS.toneId;
  const volume = typeof input.volume === "number" && Number.isFinite(input.volume)
    ? Math.min(1, Math.max(0, input.volume))
    : DEFAULT_TONE_SETTINGS.volume;
  return {
    enabled: input.enabled === true,
    muted: input.muted === true,
    toneId,
    volume,
    customName: typeof input.customName === "string" && input.customName.trim()
      ? input.customName.trim().slice(0, 120)
      : null,
  };
}

/**
 * Decide what to play for these settings.
 * Returns { kind: "builtin", tone } | { kind: "custom" } | null (silent:
 * disabled, muted, volume 0, or custom chosen but no file stored — the
 * caller then falls back to the default built-in rather than silence
 * when a booking arrives; see resolvePlayableTone).
 */
export function chooseTone(settings, hasCustomFile) {
  const s = normalizeToneSettings(settings);
  if (!s.enabled || s.muted || s.volume <= 0) return null;
  if (s.toneId === CUSTOM_TONE_ID) {
    return hasCustomFile ? { kind: "custom" } : null;
  }
  const tone = BUILT_IN_TONES.find((t) => t.id === s.toneId) || BUILT_IN_TONES[0];
  return { kind: "builtin", tone };
}

/** Like chooseTone, but a missing custom file degrades to the default
 *  built-in tone instead of missing the alert entirely. */
export function resolvePlayableTone(settings, hasCustomFile) {
  const chosen = chooseTone(settings, hasCustomFile);
  if (chosen) return chosen;
  const s = normalizeToneSettings(settings);
  if (s.enabled && !s.muted && s.volume > 0 && s.toneId === CUSTOM_TONE_ID) {
    return { kind: "builtin", tone: BUILT_IN_TONES[0], fellBack: true };
  }
  return null;
}

/** Validate a user-picked custom tone file (type + size only; the file
 *  never leaves the device). Returns an error code or null. */
export function validateCustomToneFile(file) {
  if (!file || typeof file !== "object") return "missing";
  const type = typeof file.type === "string" ? file.type : "";
  const name = typeof file.name === "string" ? file.name : "";
  const audioType = type.startsWith("audio/");
  const audioExt = /\.(mp3|m4a|aac|ogg|opus|wav|webm)$/i.test(name);
  if (!audioType && !audioExt) return "not-audio";
  if (typeof file.size !== "number" || file.size <= 0) return "empty";
  if (file.size > MAX_CUSTOM_TONE_BYTES) return "too-large";
  return null;
}

// --- Client in-page reminder window -------------------------------------
// Announced in the UI: the reminder tone plays only while the "my
// appointment" page is open, once the appointment is within this window.
export const REMINDER_WINDOW_MINUTES = 120;

/**
 * Reminder state for an appointment start time.
 * Returns { state: "due" | "waiting" | "past", msUntilWindow } where
 * "due" = starts within the window (and not yet started), "waiting" =
 * page should arm a timer for msUntilWindow, "past" = already started.
 */
export function reminderState(startsAt, now = Date.now()) {
  const start = Date.parse(startsAt);
  if (!Number.isFinite(start)) return { state: "past", msUntilWindow: 0 };
  const windowMs = REMINDER_WINDOW_MINUTES * 60_000;
  if (start <= now) return { state: "past", msUntilWindow: 0 };
  if (start - now <= windowMs) return { state: "due", msUntilWindow: 0 };
  return { state: "waiting", msUntilWindow: start - now - windowMs };
}

// --- New-booking popup queue --------------------------------------------
/** Append an alert unless its id is already queued/seen. Pure. */
export function enqueueAlert(queue, alert, seenIds) {
  if (!alert || typeof alert.id !== "string" || !alert.id) return queue;
  if (seenIds && seenIds.has(alert.id)) return queue;
  if (queue.some((item) => item.id === alert.id)) return queue;
  return [...queue, alert];
}
