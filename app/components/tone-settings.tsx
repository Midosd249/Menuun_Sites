"use client";

// In-app alert-tone settings + player (zero budget).
//
// - Built-in tones are synthesized with WebAudio: no files, no network.
// - A custom audio file chosen by the user is stored ONLY in this
//   browser's IndexedDB; settings live in localStorage. Nothing uploads.
// - Browsers block audio before a user gesture, so enabling is an
//   explicit button press that creates/resumes the AudioContext. If a
//   later session starts locked, the first tap/keypress unlocks it and
//   the panel says so plainly until then.
// - Honest limit, stated in the UI: this controls sound inside the open
//   page only. A locked-screen Push notification plays the operating
//   system's own sound — web code cannot choose or change it.

import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, BellOff, Play, Trash2, Upload, Volume2, VolumeX } from "lucide-react";
import {
  BUILT_IN_TONES, CUSTOM_TONE_ID, normalizeToneSettings,
  resolvePlayableTone, validateCustomToneFile, type ToneSettings,
} from "@/lib/alert-tones.mjs";
import styles from "./tone-settings.module.css";

const IDB_NAME = "menuun-alert-tones";
const IDB_STORE = "custom-tones";

function idbOpen(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(IDB_STORE)) {
        request.result.createObjectStore(IDB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbGet(key: string): Promise<{ blob: Blob; name: string } | null> {
  try {
    const db = await idbOpen();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const request = tx.objectStore(IDB_STORE).get(key);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    });
  } catch { return null; }
}

async function idbPut(key: string, value: { blob: Blob; name: string }): Promise<boolean> {
  try {
    const db = await idbOpen();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = () => { db.close(); resolve(false); };
    });
  } catch { return false; }
}

async function idbDelete(key: string): Promise<void> {
  try {
    const db = await idbOpen();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); resolve(); };
    });
  } catch { /* already gone */ }
}

export function loadToneSettings(storageKey: string): ToneSettings {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) return normalizeToneSettings(JSON.parse(raw));
    // Migrate the pre-existing studio sound keys, if present.
    if (storageKey === "menuun-studio-tone") {
      const legacyOn = localStorage.getItem("menuun-owner-sound");
      if (legacyOn) {
        return normalizeToneSettings({
          enabled: legacyOn === "on",
          volume: Number(localStorage.getItem("menuun-owner-volume") || "0.55"),
        });
      }
    }
  } catch { /* storage unavailable: defaults */ }
  return normalizeToneSettings(null);
}

function saveToneSettings(storageKey: string, settings: ToneSettings) {
  try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch { /* private mode */ }
  window.dispatchEvent(new CustomEvent(`menuun-tone:${storageKey}`, { detail: settings }));
}

/** Settings hook kept in sync across panels/detectors on the same page. */
export function useToneSettings(storageKey: string) {
  const [settings, setSettings] = useState<ToneSettings>(() => normalizeToneSettings(null));
  useEffect(() => {
    setSettings(loadToneSettings(storageKey));
    const onChange = (event: Event) => {
      setSettings(normalizeToneSettings((event as CustomEvent).detail));
    };
    window.addEventListener(`menuun-tone:${storageKey}`, onChange);
    return () => window.removeEventListener(`menuun-tone:${storageKey}`, onChange);
  }, [storageKey]);
  const update = useCallback((patch: Partial<ToneSettings>) => {
    const next = normalizeToneSettings({ ...loadToneSettings(storageKey), ...patch });
    saveToneSettings(storageKey, next);
    setSettings(next);
    return next;
  }, [storageKey]);
  return { settings, update };
}

// One shared AudioContext per page; created only inside a user gesture.
let sharedContext: AudioContext | null = null;
function audioContext(): AudioContext | null {
  try {
    if (!sharedContext) {
      const Ctor = window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      sharedContext = new Ctor();
    }
    return sharedContext;
  } catch { return null; }
}

/** True when audio can actually sound right now (unlocked by a gesture). */
export function toneAudioUnlocked(): boolean {
  return sharedContext?.state === "running";
}

async function playBuiltIn(
  notes: { hz: number; at: number; dur: number; type: OscillatorType }[],
  volume: number,
): Promise<boolean> {
  const ctx = audioContext();
  if (!ctx) return false;
  if (ctx.state !== "running") {
    try { await ctx.resume(); } catch { return false; }
    if ((ctx.state as AudioContextState) !== "running") return false;
  }
  const start = ctx.currentTime + 0.01;
  for (const note of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = note.type;
    osc.frequency.value = note.hz;
    const peak = Math.max(0.001, volume * (note.type === "square" ? 0.05 : 0.14));
    gain.gain.setValueAtTime(0.0001, start + note.at);
    gain.gain.exponentialRampToValueAtTime(peak, start + note.at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + note.at + note.dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start + note.at);
    osc.stop(start + note.at + note.dur + 0.05);
  }
  return true;
}

async function playCustom(storageKey: string, volume: number): Promise<boolean> {
  const stored = await idbGet(storageKey);
  if (!stored?.blob) return false;
  const url = URL.createObjectURL(stored.blob);
  try {
    const audio = new Audio(url);
    audio.volume = volume;
    await audio.play();
    // Cap a long file: an alert tone must not become a song.
    window.setTimeout(() => { audio.pause(); URL.revokeObjectURL(url); }, 10_000);
    audio.addEventListener("ended", () => URL.revokeObjectURL(url), { once: true });
    return true;
  } catch {
    URL.revokeObjectURL(url);
    return false;
  }
}

/**
 * Play the configured alert tone. Returns false when silent (disabled /
 * muted) or when the browser still blocks audio (no gesture yet) — the
 * caller keeps its visual alert either way.
 */
// Distinct patterns so staff can tell events apart without looking:
// booking = the configured tone; cancelled = descending pair;
// rescheduled = rising shift. Variants respect enabled/muted/volume
// and never use the custom file (that stays the booking sound).
const VARIANT_NOTES: Record<string, { hz: number; at: number; dur: number; type: OscillatorType }[]> = {
  cancelled: [
    { hz: 659.25, at: 0, dur: 0.22, type: "sine" },
    { hz: 440, at: 0.2, dur: 0.34, type: "sine" },
  ],
  rescheduled: [
    { hz: 523.25, at: 0, dur: 0.18, type: "triangle" },
    { hz: 783.99, at: 0.16, dur: 0.18, type: "triangle" },
    { hz: 523.25, at: 0.34, dur: 0.26, type: "triangle" },
  ],
};

export async function playAlertTone(
  storageKey: string,
  variant: "booking" | "cancelled" | "rescheduled" = "booking",
): Promise<boolean> {
  const settings = loadToneSettings(storageKey);
  if (variant !== "booking") {
    if (!settings.enabled || settings.muted || settings.volume <= 0) return false;
    return playBuiltIn(VARIANT_NOTES[variant], settings.volume);
  }
  const hasCustom = settings.toneId === CUSTOM_TONE_ID
    ? Boolean(await idbGet(storageKey)) : false;
  const chosen = resolvePlayableTone(settings, hasCustom);
  if (!chosen) return false;
  if (chosen.kind === "custom") {
    if (await playCustom(storageKey, settings.volume)) return true;
    // Stored file unreadable: fall back to the default built-in.
    return playBuiltIn(BUILT_IN_TONES[0].notes, settings.volume);
  }
  return playBuiltIn(chosen.tone.notes, settings.volume);
}

export default function ToneSettingsPanel(props: {
  storageKey: string;
  lang: "ar" | "en";
  title?: string;
  help?: string;
  /** Play a preview right after enabling (studio). The client reminder
   *  page disables this so enabling inside the window plays once. */
  previewOnEnable?: boolean;
  showPushNote?: boolean;
}) {
  const ar = props.lang === "ar";
  const { settings, update } = useToneSettings(props.storageKey);
  const [hasCustom, setHasCustom] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [status, setStatus] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  const t = ar ? {
    title: props.title || "نغمة التنبيه داخل التطبيق",
    help: props.help || "تعمل النغمة أثناء فتح هذه الصفحة فقط، بعد تفعيلها بضغطة منك (المتصفح يمنع الصوت قبل أي تفاعل).",
    enable: "تفعيل النغمة", disable: "إيقاف النغمة",
    unlock: "تفعيل الصوت لهذه الجلسة",
    lockedNote: "النغمة مفعّلة، لكن المتصفح ينتظر أول ضغطة في هذه الجلسة قبل السماح بالصوت.",
    test: "تجربة سماع", mute: "كتم", unmute: "إلغاء الكتم",
    volume: "مستوى الصوت", choose: "اختر النغمة",
    custom: "ملفي الصوتي", upload: "رفع ملف صوتي خاص",
    uploadHint: "يبقى الملف على هذا الجهاز فقط (حتى ٢ ميجابايت) ولا يُرفع لأي خادم.",
    removeCustom: "حذف الملف",
    on: "النغمة: تعمل", off: "النغمة: متوقفة", muted: "النغمة: مكتومة",
    played: "تم تشغيل النغمة التجريبية.",
    blocked: "المتصفح منع الصوت. اضغط «تفعيل النغمة» مرة أخرى.",
    notAudio: "اختر ملفاً صوتياً (MP3 أو M4A أو OGG أو WAV).",
    tooLarge: "الملف أكبر من ٢ ميجابايت.",
    empty: "الملف فارغ أو تعذّرت قراءته.",
    saved: "حُفظ ملفك الصوتي على هذا الجهاز واختير نغمةً.",
    pushNote: "حدّ صادق: نغمة إشعار Push على شاشة القفل هي نغمة النظام في هاتفك، ولا يستطيع الويب تغييرها أو اختيارها. هذه النغمة تعمل داخل الصفحة المفتوحة فقط.",
  } : {
    title: props.title || "In-app alert tone",
    help: props.help || "The tone plays only while this page is open, after you enable it with a tap (browsers block audio before any interaction).",
    enable: "Enable tone", disable: "Disable tone",
    unlock: "Enable sound for this session",
    lockedNote: "The tone is on, but the browser is waiting for your first tap in this session before allowing sound.",
    test: "Preview", mute: "Mute", unmute: "Unmute",
    volume: "Volume", choose: "Choose a tone",
    custom: "My audio file", upload: "Upload my audio file",
    uploadHint: "The file stays on this device only (up to 2 MB) and is never uploaded.",
    removeCustom: "Remove file",
    on: "Tone: on", off: "Tone: off", muted: "Tone: muted",
    played: "Preview tone played.",
    blocked: "The browser blocked audio. Press “Enable tone” again.",
    notAudio: "Choose an audio file (MP3, M4A, OGG or WAV).",
    tooLarge: "The file is larger than 2 MB.",
    empty: "The file is empty or unreadable.",
    saved: "Your audio file was saved on this device and selected.",
    pushNote: "Honest limit: a Push notification on the lock screen plays your phone's system sound — the web cannot choose or change it. This tone works inside the open page only.",
  };

  useEffect(() => {
    let live = true;
    void idbGet(props.storageKey).then((stored) => {
      if (live) setHasCustom(Boolean(stored?.blob));
    });
    setUnlocked(toneAudioUnlocked());
    return () => { live = false; };
  }, [props.storageKey]);

  // If the tone was left enabled, the first gesture of a new session
  // unlocks audio without making the user hunt for a button.
  useEffect(() => {
    if (!settings.enabled || unlocked) return;
    const unlock = () => {
      const ctx = audioContext();
      if (ctx && ctx.state !== "running") {
        void ctx.resume().then(() => setUnlocked(ctx.state === "running")).catch(() => {});
      } else if (ctx) setUnlocked(true);
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [settings.enabled, unlocked]);

  async function enable() {
    const ctx = audioContext();
    try { await ctx?.resume(); } catch { /* reported below */ }
    const ok = toneAudioUnlocked();
    setUnlocked(ok);
    update({ enabled: true, muted: false });
    if (!ok) { setStatus(t.blocked); return; }
    setStatus("");
    if (props.previewOnEnable !== false) {
      // Settings were just saved; playAlertTone reads them back.
      const played = await playAlertTone(props.storageKey);
      setStatus(played ? t.played : t.blocked);
    }
  }

  async function preview() {
    if (!settings.enabled) { await enable(); return; }
    const ctx = audioContext();
    try { await ctx?.resume(); } catch { /* reported below */ }
    setUnlocked(toneAudioUnlocked());
    const played = settings.muted
      ? await playBuiltIn(
          (BUILT_IN_TONES.find((tone) => tone.id === settings.toneId) || BUILT_IN_TONES[0]).notes,
          Math.max(settings.volume, 0.3))
      : await playAlertTone(props.storageKey);
    setStatus(played ? t.played : t.blocked);
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    const error = validateCustomToneFile(file);
    if (error) {
      setStatus(error === "too-large" ? t.tooLarge
        : error === "not-audio" ? t.notAudio : t.empty);
      return;
    }
    const saved = await idbPut(props.storageKey, { blob: file, name: file.name });
    if (!saved) { setStatus(t.empty); return; }
    setHasCustom(true);
    const ctx = audioContext();
    try { await ctx?.resume(); } catch { /* preview reports */ }
    setUnlocked(toneAudioUnlocked());
    update({ enabled: true, muted: false, toneId: CUSTOM_TONE_ID, customName: file.name });
    const played = await playAlertTone(props.storageKey);
    setStatus(played ? t.saved : t.blocked);
  }

  async function removeCustom() {
    await idbDelete(props.storageKey);
    setHasCustom(false);
    update({ toneId: "chime", customName: null });
    setStatus("");
  }

  const stateLabel = !settings.enabled ? t.off : settings.muted ? t.muted : t.on;

  return (
    <section className={styles.panel} aria-label={t.title}>
      <div className={styles.head}>
        <strong>{settings.enabled && !settings.muted
          ? <Volume2 size={16} aria-hidden /> : <VolumeX size={16} aria-hidden />} {t.title}</strong>
        <span className={styles.state} role="status">{stateLabel}</span>
      </div>
      <p className={styles.help}>{t.help}</p>
      {settings.enabled && !unlocked && (
        <p className={styles.locked} role="status">{t.lockedNote}</p>
      )}
      <div className={styles.actions}>
        {settings.enabled ? (
          <>
            <button type="button" className={styles.primary}
              onClick={() => update({ enabled: false })}>
              <BellOff size={15} aria-hidden /> {t.disable}
            </button>
            {!unlocked && (
              <button type="button" className={styles.secondary} onClick={() => void enable()}>
                <Bell size={15} aria-hidden /> {t.unlock}
              </button>
            )}
          </>
        ) : (
          <button type="button" className={styles.primary} onClick={() => void enable()}>
            <Bell size={15} aria-hidden /> {t.enable}
          </button>
        )}
        <button type="button" className={styles.secondary} onClick={() => void preview()}>
          <Play size={15} aria-hidden /> {t.test}
        </button>
        <button type="button" className={styles.secondary} aria-pressed={settings.muted}
          onClick={() => update({ muted: !settings.muted })}>
          {settings.muted ? <Volume2 size={15} aria-hidden /> : <VolumeX size={15} aria-hidden />}
          {settings.muted ? t.unmute : t.mute}
        </button>
      </div>
      <div className={styles.tones} role="radiogroup" aria-label={t.choose}>
        {BUILT_IN_TONES.map((tone) => (
          <button key={tone.id} type="button" role="radio"
            aria-checked={settings.toneId === tone.id}
            className={settings.toneId === tone.id ? styles.chipActive : styles.chip}
            onClick={() => {
              update({ toneId: tone.id });
              if (settings.enabled && !settings.muted) {
                void playBuiltIn(tone.notes, Math.max(settings.volume, 0.2));
              }
            }}>
            {ar ? tone.labelAr : tone.labelEn}
          </button>
        ))}
        <button type="button" role="radio" disabled={!hasCustom}
          aria-checked={settings.toneId === CUSTOM_TONE_ID}
          className={settings.toneId === CUSTOM_TONE_ID ? styles.chipActive : styles.chip}
          onClick={() => update({ toneId: CUSTOM_TONE_ID })}>
          {t.custom}{settings.customName ? `: ${settings.customName}` : ""}
        </button>
      </div>
      <div className={styles.uploadRow}>
        <label className={styles.secondary}>
          <Upload size={15} aria-hidden /> {t.upload}
          <input ref={fileRef} type="file" accept="audio/*,.mp3,.m4a,.aac,.ogg,.opus,.wav,.webm"
            className={styles.fileInput}
            onChange={(event) => {
              void onFile(event.target.files?.[0]);
              event.target.value = "";
            }} />
        </label>
        {hasCustom && (
          <button type="button" className={styles.danger} onClick={() => void removeCustom()}>
            <Trash2 size={15} aria-hidden /> {t.removeCustom}
          </button>
        )}
        <small>{t.uploadHint}</small>
      </div>
      <label className={styles.volume}>
        {t.volume}
        <input type="range" min="0" max="1" step="0.05" value={settings.volume}
          aria-label={t.volume}
          onChange={(event) => update({ volume: Number(event.target.value) })} />
        <span dir="ltr">{Math.round(settings.volume * 100)}%</span>
      </label>
      {status && <p className={styles.status} role="status">{status}</p>}
      {props.showPushNote && <p className={styles.pushNote}>{t.pushNote}</p>}
    </section>
  );
}
