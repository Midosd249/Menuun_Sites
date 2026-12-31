"use client";

// Queue display — fullscreen waiting-room TV board (no login).
//
// Privacy: the payload is projected in the database (short code, and
// a first name only when the salon opted in) and re-whitelisted here
// via sanitizeQueueDisplayPayload before anything renders, so this
// screen structurally cannot show a phone number or a full name.
//
// Live updates: light polling (10s) of get_queue_display — no
// realtime channel, because anon has no table access by design and
// the token RPC is the only door. A fresh call (or re-announce)
// flashes the card and, after the operator enables sound once
// (browser autoplay policy), plays a two-tone chime.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  detectNewCalls, isMissingQueueBackend, queueErrorMessage,
  sanitizeQueueDisplayPayload,
  type QueueDisplayEntry, type QueueDisplayPayload,
} from "@/lib/queue-display.mjs";
import styles from "./queue.module.css";

type Lang = "ar" | "en";
type Phase =
  | { kind: "loading" }
  | { kind: "ready"; payload: QueueDisplayPayload; stale: boolean }
  | { kind: "invalid" }
  | { kind: "unavailable" }
  | { kind: "error" };

const copy = {
  ar: {
    board: "لوحة الدور", nowServing: "الآن يُخدم", nextCalled: "التالي — يُنادى الآن",
    waiting: "قائمة الانتظار", upcoming: "قادم اليوم", all: "الكل",
    unassigned: "بدون مختص محدد", group: (n: string) => `مجموعة · ${n} أشخاص`,
    waitApprox: (n: string) => `الانتظار التقريبي ${n} دقيقة`,
    yourTurnSoon: "دورك قريب — استعد",
    empty: "لا مواعيد في الدور الآن",
    emptyHint: "ستظهر المواعيد المؤكدة لليوم هنا تلقائياً.",
    loading: "جارٍ تحميل لوحة الدور…",
    invalidTitle: "رابط الشاشة غير صالح",
    unavailableTitle: "لوحة الدور غير مفعّلة بعد",
    unavailableHint: "تُفعَّل مع تحديث قاعدة البيانات. أعد تحميل الصفحة بعد التفعيل.",
    errorTitle: "تعذّر الاتصال",
    errorHint: "سنعيد المحاولة تلقائياً. تحقق من اتصال الشاشة بالإنترنت.",
    stale: "آخر تحديث قبل قليل — إعادة الاتصال…",
    soundOn: "الصوت مفعّل", soundOff: "تفعيل صوت المناداة",
    fullscreen: "ملء الشاشة", exitFullscreen: "إنهاء ملء الشاشة",
    switchLang: "English", approx: "تقدير تقريبي",
  },
  en: {
    board: "Queue board", nowServing: "Now serving", nextCalled: "Next — being called",
    waiting: "Waiting list", upcoming: "Coming up today", all: "All",
    unassigned: "No specialist yet", group: (n: string) => `Group · ${n} people`,
    waitApprox: (n: string) => `Approx. wait ${n} min`,
    yourTurnSoon: "Your turn is near — get ready",
    empty: "Nobody is in the queue right now",
    emptyHint: "Today's confirmed appointments will appear here automatically.",
    loading: "Loading the queue board…",
    invalidTitle: "Invalid display link",
    unavailableTitle: "Queue board not activated yet",
    unavailableHint: "It turns on with the database update. Reload after activation.",
    errorTitle: "Connection problem",
    errorHint: "Retrying automatically. Check the screen's internet connection.",
    stale: "Showing the last update — reconnecting…",
    soundOn: "Sound on", soundOff: "Enable call sound",
    fullscreen: "Fullscreen", exitFullscreen: "Exit fullscreen",
    switchLang: "العربية", approx: "Approximate estimate",
  },
};

function num(value: number, lang: Lang) {
  return value.toLocaleString(lang === "ar" ? "ar-EG" : "en-GB");
}

function timeLabel(iso: string | null, tz: string, lang: Lang) {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat(lang === "ar" ? "ar-SA" : "en-GB", {
      timeZone: tz, hour: "numeric", minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

function entryLabel(entry: QueueDisplayEntry) {
  if (entry.display_name && entry.code) return `${entry.display_name} · ${entry.code}`;
  return entry.display_name || entry.code || "—";
}

export default function QueueDisplay({
  token, initialLang,
}: {
  token: string;
  initialLang: Lang;
}) {
  const [lang, setLang] = useState<Lang>(initialLang);
  const t = copy[lang];
  const [phase, setPhase] = useState<Phase>(
    token ? { kind: "loading" } : { kind: "invalid" },
  );
  const [filter, setFilter] = useState<string>("all");
  const [soundOn, setSoundOn] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [flashKeys, setFlashKeys] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(() => Date.now());
  const audioRef = useRef<AudioContext | null>(null);
  const soundOnRef = useRef(false);
  const prevLanesRef = useRef<QueueDisplayPayload["lanes"]>([]);
  const stoppedRef = useRef(false);

  const db = useMemo(() => {
    try { return createSupabaseBrowserClient(); } catch { return null; }
  }, []);

  const chime = useCallback(() => {
    const ctx = audioRef.current;
    if (!ctx) return;
    try {
      const start = ctx.currentTime;
      [880, 1318].forEach((hz, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = hz;
        gain.gain.setValueAtTime(0.0001, start + i * 0.22);
        gain.gain.exponentialRampToValueAtTime(0.25, start + i * 0.22 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + i * 0.22 + 0.5);
        osc.connect(gain).connect(ctx.destination);
        osc.start(start + i * 0.22);
        osc.stop(start + i * 0.22 + 0.55);
      });
    } catch { /* sound is best-effort; the flash still shows */ }
  }, []);

  const load = useCallback(async () => {
    if (!token || stoppedRef.current) return;
    if (!db) { setPhase({ kind: "unavailable" }); return; }
    const { data, error } = await db.rpc("get_queue_display", { p_token: token });
    if (error) {
      if (isMissingQueueBackend(error)) {
        stoppedRef.current = true;
        setPhase({ kind: "unavailable" });
      } else {
        setPhase((prev) => prev.kind === "ready"
          ? { ...prev, stale: true } : { kind: "error" });
      }
      return;
    }
    const payload = sanitizeQueueDisplayPayload(data);
    if (!payload) {
      const code = (data as { error?: string } | null)?.error;
      if (code === "QUEUE_DISPLAY_RATE_LIMITED") {
        setPhase((prev) => prev.kind === "ready"
          ? { ...prev, stale: true } : { kind: "error" });
      } else {
        // Revoked / wrong token: stop polling a dead link.
        stoppedRef.current = true;
        setPhase({ kind: "invalid" });
      }
      return;
    }
    const fresh = detectNewCalls(prevLanesRef.current, payload.lanes);
    prevLanesRef.current = payload.lanes;
    if (fresh.length > 0) {
      setFlashKeys(new Set(fresh.map((e) => String(e.entry_key))));
      window.setTimeout(() => setFlashKeys(new Set()), 6000);
      if (soundOnRef.current) chime();
    }
    setPhase({ kind: "ready", payload, stale: false });
  }, [db, token, chime]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { void load(); }, 10_000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  async function toggleSound() {
    if (soundOn) {
      setSoundOn(false);
      soundOnRef.current = false;
      return;
    }
    try {
      if (!audioRef.current) {
        const Ctor = window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (Ctor) audioRef.current = new Ctor();
      }
      await audioRef.current?.resume();
      setSoundOn(true);
      soundOnRef.current = true;
      chime();
    } catch {
      setSoundOn(false);
      soundOnRef.current = false;
    }
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { /* kiosk browsers may refuse; board still fills viewport */ }
  }

  const payload = phase.kind === "ready" ? phase.payload : null;
  const tz = payload?.salon.timezone || "Asia/Riyadh";
  const salonName = payload
    ? (lang === "ar"
        ? payload.salon.name_ar || payload.salon.name_en
        : payload.salon.name_en || payload.salon.name_ar)
    : null;
  const lanes = (payload?.lanes ?? []).filter(
    (lane) => filter === "all" || String(lane.barber_id ?? "unassigned") === filter,
  );
  const serving = lanes.flatMap((lane) =>
    lane.entries.filter((e) => e.state === "serving")
      .map((e) => ({ entry: e, lane })));
  const called = lanes.flatMap((lane) =>
    lane.entries.filter((e) => e.state === "called")
      .map((e) => ({ entry: e, lane })));
  const hasAny = lanes.some((lane) => lane.entries.length > 0);
  const clock = new Intl.DateTimeFormat(lang === "ar" ? "ar-SA" : "en-GB", {
    timeZone: tz, hour: "numeric", minute: "2-digit", second: "2-digit",
  }).format(new Date(now));
  const dateLine = new Intl.DateTimeFormat(lang === "ar" ? "ar-SA" : "en-GB", {
    timeZone: tz, weekday: "long", day: "numeric", month: "long",
  }).format(new Date(now));

  const styleVars = {
    "--q-primary": payload?.salon.primary_color || "#171815",
    "--q-accent": payload?.salon.accent_color || "#d3f36b",
  } as React.CSSProperties;

  return (
    <main
      className={styles.screen}
      style={styleVars}
      dir={lang === "ar" ? "rtl" : "ltr"}
      lang={lang}
      data-template={payload?.salon.template_key || "atelier"}
    >
      <header className={styles.header}>
        <div className={styles.brand}>
          {payload?.salon.logo_url && (
            // Salon logo from its own public media; plain img for TV.
            // eslint-disable-next-line @next/next/no-img-element
            <img className={styles.logo} src={payload.salon.logo_url} alt="" />
          )}
          <div>
            <h1 className={styles.salonName}>{salonName || t.board}</h1>
            <p className={styles.boardLabel}>{t.board}</p>
          </div>
        </div>
        <div className={styles.clockBox}>
          <p className={styles.clock} dir="ltr">{clock}</p>
          <p className={styles.dateLine}>{dateLine}</p>
        </div>
        <div className={styles.controls}>
          <button type="button"
            className={payload?.settings.sound_default && !soundOn
              ? `${styles.controlBtn} ${styles.controlBtnAccent}`
              : styles.controlBtn}
            aria-pressed={soundOn} onClick={() => { void toggleSound(); }}>
            {soundOn ? `🔊 ${t.soundOn}` : `🔇 ${t.soundOff}`}
          </button>
          <button type="button" className={styles.controlBtn}
            onClick={() => { void toggleFullscreen(); }}>
            {isFullscreen ? t.exitFullscreen : t.fullscreen}
          </button>
          <button type="button" className={styles.controlBtn}
            onClick={() => setLang(lang === "ar" ? "en" : "ar")}>
            {t.switchLang}
          </button>
        </div>
      </header>

      {phase.kind === "loading" && (
        <section className={styles.centerState} role="status">
          <p className={styles.centerTitle}>{t.loading}</p>
        </section>
      )}
      {phase.kind === "invalid" && (
        <section className={styles.centerState} role="alert">
          <p className={styles.centerTitle}>{t.invalidTitle}</p>
          <p className={styles.centerHint}>
            {queueErrorMessage("QUEUE_DISPLAY_INVALID", lang)}
          </p>
        </section>
      )}
      {phase.kind === "unavailable" && (
        <section className={styles.centerState} role="status">
          <p className={styles.centerTitle}>{t.unavailableTitle}</p>
          <p className={styles.centerHint}>{t.unavailableHint}</p>
        </section>
      )}
      {phase.kind === "error" && (
        <section className={styles.centerState} role="alert">
          <p className={styles.centerTitle}>{t.errorTitle}</p>
          <p className={styles.centerHint}>{t.errorHint}</p>
        </section>
      )}

      {payload && (
        <>
          {phase.kind === "ready" && phase.stale && (
            <p className={styles.staleBar} role="status">{t.stale}</p>
          )}
          {payload.lanes.length > 1 && (
            <nav className={styles.filterRow} aria-label={t.board}>
              <button type="button"
                className={filter === "all" ? styles.chipActive : styles.chip}
                aria-pressed={filter === "all"}
                onClick={() => setFilter("all")}>
                {t.all}
              </button>
              {payload.lanes.map((lane) => {
                const key = String(lane.barber_id ?? "unassigned");
                const name = (lang === "ar"
                  ? lane.barber_name || lane.barber_name_en
                  : lane.barber_name_en || lane.barber_name) || t.unassigned;
                return (
                  <button key={key} type="button"
                    className={filter === key ? styles.chipActive : styles.chip}
                    aria-pressed={filter === key}
                    onClick={() => setFilter(key)}>
                    {name}
                  </button>
                );
              })}
            </nav>
          )}

          {!hasAny && (
            <section className={styles.centerState} role="status">
              <p className={styles.centerTitle}>{t.empty}</p>
              <p className={styles.centerHint}>{t.emptyHint}</p>
            </section>
          )}

          {(serving.length > 0 || called.length > 0) && (
            <section className={styles.heroRow}>
              {called.map(({ entry, lane }) => (
                <article key={String(entry.entry_key)}
                  className={`${styles.heroCard} ${styles.heroCalled} ${
                    flashKeys.has(String(entry.entry_key)) ? styles.flash : ""}`}
                  aria-live="polite">
                  <p className={styles.heroLabel}>{t.nextCalled}</p>
                  <p className={styles.heroCode}>{entryLabel(entry)}</p>
                  <p className={styles.heroMeta}>
                    {[
                      (lang === "ar" ? lane.barber_name : lane.barber_name_en || lane.barber_name),
                      (lang === "ar" ? entry.service_names_ar : entry.service_names_en)
                        .join(" + "),
                      entry.party_size > 1 ? t.group(num(entry.party_size, lang)) : null,
                    ].filter(Boolean).join(" · ")}
                  </p>
                </article>
              ))}
              {serving.map(({ entry, lane }) => (
                <article key={String(entry.entry_key)}
                  className={`${styles.heroCard} ${styles.heroServing}`}>
                  <p className={styles.heroLabel}>{t.nowServing}</p>
                  <p className={styles.heroCode}>{entryLabel(entry)}</p>
                  <p className={styles.heroMeta}>
                    {[
                      (lang === "ar" ? lane.barber_name : lane.barber_name_en || lane.barber_name),
                      (lang === "ar" ? entry.service_names_ar : entry.service_names_en)
                        .join(" + "),
                      entry.party_size > 1 ? t.group(num(entry.party_size, lang)) : null,
                    ].filter(Boolean).join(" · ")}
                  </p>
                </article>
              ))}
            </section>
          )}

          <section className={styles.lanes}>
            {lanes.map((lane) => {
              const waiting = lane.entries.filter((e) => e.state === "waiting");
              const upcoming = lane.entries.filter((e) => e.state === "upcoming");
              if (waiting.length === 0 && upcoming.length === 0) return null;
              const laneName = (lang === "ar"
                ? lane.barber_name || lane.barber_name_en
                : lane.barber_name_en || lane.barber_name) || t.unassigned;
              return (
                <div key={String(lane.barber_id ?? "unassigned")}
                  className={styles.lane}>
                  <h2 className={styles.laneTitle}>{laneName}</h2>
                  {waiting.length > 0 && (
                    <>
                      <h3 className={styles.laneSub}>{t.waiting}</h3>
                      <ol className={styles.entryList}>
                        {waiting.map((entry) => (
                          <li key={String(entry.entry_key)}
                            className={styles.entryRow}>
                            <span className={styles.position}>
                              {entry.position !== null
                                ? num(entry.position, lang) : "·"}
                            </span>
                            <span className={styles.entryMain}>
                              <span className={styles.entryCode}>
                                {entryLabel(entry)}
                              </span>
                              <span className={styles.entryMeta}>
                                {[
                                  (lang === "ar"
                                    ? entry.service_names_ar
                                    : entry.service_names_en).join(" + "),
                                  entry.party_size > 1
                                    ? t.group(num(entry.party_size, lang)) : null,
                                ].filter(Boolean).join(" · ")}
                              </span>
                            </span>
                            <span className={styles.entryWait}>
                              {entry.position_ahead === 0
                                ? t.yourTurnSoon
                                : entry.estimated_wait_minutes !== null
                                  ? t.waitApprox(num(entry.estimated_wait_minutes, lang))
                                  : ""}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </>
                  )}
                  {upcoming.length > 0 && (
                    <>
                      <h3 className={styles.laneSub}>{t.upcoming}</h3>
                      <ol className={styles.entryList}>
                        {upcoming.map((entry) => (
                          <li key={String(entry.entry_key)}
                            className={`${styles.entryRow} ${styles.entryUpcoming}`}>
                            <span className={styles.position}>
                              {entry.position !== null
                                ? num(entry.position, lang) : "·"}
                            </span>
                            <span className={styles.entryMain}>
                              <span className={styles.entryCode}>
                                {entryLabel(entry)}
                              </span>
                              <span className={styles.entryMeta}>
                                {[
                                  (lang === "ar"
                                    ? entry.service_names_ar
                                    : entry.service_names_en).join(" + "),
                                  entry.party_size > 1
                                    ? t.group(num(entry.party_size, lang)) : null,
                                ].filter(Boolean).join(" · ")}
                              </span>
                            </span>
                            <span className={styles.entryTime}>
                              {timeLabel(entry.starts_at, tz, lang)}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </>
                  )}
                </div>
              );
            })}
          </section>
          <footer className={styles.footer}>
            <span>{t.approx}</span>
            <span dir="ltr">Menuun</span>
          </footer>
        </>
      )}
    </main>
  );
}
