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
  detectNewCalls, displayLabel, isMissingQueueBackend, queueErrorMessage,
  queueSummary, sanitizeQueueDisplayPayload, sortDisplayLanes,
  type QueueDisplayEntry, type QueueDisplayPayload,
} from "@/lib/queue-display.mjs";
import { qrSvgDataUrl } from "@/lib/qr.mjs";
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
    stateServing: "يُخدم الآن", stateCalled: "يُنادى الآن",
    stateWaiting: "وصل وينتظر", stateUpcoming: "قادم",
    turnNo: (n: string) => `دورك رقم ${n}`,
    apptAt: (n: string) => `الموعد ${n}`,
    estStart: (n: string) => `البدء التقريبي ${n}`,
    aheadOfYou: (n: string) => `قبلك ${n}`,
    summaryServing: "يُخدم الآن", summaryCalled: "يُنادى",
    summaryWaiting: "منتظرون", summaryUpcoming: "قادم اليوم",
    nextTicker: "التالي", scanBook: "امسح للحجز أو متابعة دورك",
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
    stateServing: "Being served", stateCalled: "Being called",
    stateWaiting: "Arrived, waiting", stateUpcoming: "Upcoming",
    turnNo: (n: string) => `Your turn #${n}`,
    apptAt: (n: string) => `Appointment ${n}`,
    estStart: (n: string) => `Est. start ${n}`,
    aheadOfYou: (n: string) => `${n} ahead of you`,
    summaryServing: "Serving", summaryCalled: "Called",
    summaryWaiting: "Waiting", summaryUpcoming: "Coming today",
    nextTicker: "Next", scanBook: "Scan to book or follow your turn",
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

function stateLabel(state: QueueDisplayEntry["state"], t: typeof copy.ar) {
  return state === "serving" ? t.stateServing
    : state === "called" ? t.stateCalled
    : state === "waiting" ? t.stateWaiting : t.stateUpcoming;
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
  const mode = payload?.settings.display_mode ?? "code";
  const lanes = sortDisplayLanes(payload?.lanes ?? []).filter(
    (lane) => filter === "all" || String(lane.barber_id ?? "unassigned") === filter,
  );
  const summary = queueSummary(lanes);
  const bookingUrl = payload?.salon.slug
    ? `https://salon.menuun.com/s/${payload.salon.slug}` : null;
  const bookingQr = bookingUrl ? qrSvgDataUrl(bookingUrl, { size: 240 }) : "";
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


          {hasAny && (
            <section className={styles.summaryStrip} aria-label={t.board}>
              <span className={styles.summaryItem}>
                <strong>{num(summary.serving.length, lang)}</strong> {t.summaryServing}
              </span>
              <span className={`${styles.summaryItem} ${styles.summaryCalled}`}>
                <strong>{num(summary.called.length, lang)}</strong> {t.summaryCalled}
              </span>
              <span className={styles.summaryItem}>
                <strong>{num(summary.waitingCount, lang)}</strong> {t.summaryWaiting}
              </span>
              <span className={styles.summaryItem}>
                <strong>{num(summary.upcomingCount, lang)}</strong> {t.summaryUpcoming}
              </span>
            </section>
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
                  <p className={styles.heroCode}>{displayLabel(entry, mode)}</p>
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
                  <p className={styles.heroCode}>{displayLabel(entry, mode)}</p>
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
              const entries = lane.entries.filter(
                (e) => e.state === "waiting" || e.state === "upcoming");
              if (entries.length === 0) return null;
              const laneName = (lang === "ar"
                ? lane.barber_name || lane.barber_name_en
                : lane.barber_name_en || lane.barber_name) || t.unassigned;
              const laneWaiting = entries.filter((e) => e.state === "waiting").length;
              return (
                <div key={String(lane.barber_id ?? "unassigned")}
                  className={styles.lane}>
                  <div className={styles.laneHead}>
                    <h2 className={styles.laneTitle}>{laneName}</h2>
                    <span className={styles.laneCount}>
                      {num(entries.length, lang)} {lang === "ar" ? "في الدور" : "in queue"} · {num(laneWaiting, lang)} {t.summaryWaiting}
                    </span>
                  </div>
                  <ol className={styles.entryList}>
                    {entries.map((entry) => (
                      <li key={String(entry.entry_key)}
                        className={`${styles.entryRow} ${
                          entry.state === "waiting"
                            ? styles.entryWaiting : styles.entryUpcoming}`}>
                        <span className={styles.position} aria-label={
                          entry.position !== null
                            ? t.turnNo(num(entry.position, lang)) : undefined}>
                          {entry.position !== null
                            ? num(entry.position, lang) : "·"}
                        </span>
                        <span className={styles.entryMain}>
                          <span className={styles.entryCode}>
                            {displayLabel(entry, mode)}
                            <span className={`${styles.statePill} ${
                              entry.state === "waiting"
                                ? styles.pillWaiting : styles.pillUpcoming}`}>
                              {stateLabel(entry.state, t)}
                            </span>
                          </span>
                          <span className={styles.entryMeta}>
                            {[
                              (lang === "ar"
                                ? entry.service_names_ar
                                : entry.service_names_en).join(" + "),
                              entry.party_size > 1
                                ? t.group(num(entry.party_size, lang)) : null,
                              entry.position !== null
                                ? t.turnNo(num(entry.position, lang)) : null,
                            ].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                        <span className={styles.entrySide}>
                          <span className={styles.entryTime}>
                            {t.apptAt(timeLabel(entry.starts_at, tz, lang))}
                          </span>
                          <span className={styles.entryWait}>
                            {entry.state === "waiting"
                              ? entry.position_ahead === 0
                                ? t.yourTurnSoon
                                : entry.estimated_wait_minutes !== null
                                  ? t.waitApprox(num(entry.estimated_wait_minutes, lang))
                                  : ""
                              : entry.estimated_start_at
                                ? t.estStart(timeLabel(entry.estimated_start_at, tz, lang))
                                : ""}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>
              );
            })}
          </section>
          <footer className={styles.footer}>
            {summary.next ? (
              <p className={styles.ticker} aria-live="polite">
                <span className={styles.tickerLabel}>{t.nextTicker}</span>
                <strong>{displayLabel(summary.next.entry, mode)}</strong>
                <span>
                  {[
                    (lang === "ar"
                      ? summary.next.lane.barber_name
                      : summary.next.lane.barber_name_en || summary.next.lane.barber_name),
                    summary.next.entry.position !== null
                      ? t.turnNo(num(summary.next.entry.position, lang)) : null,
                    t.apptAt(timeLabel(summary.next.entry.starts_at, tz, lang)),
                  ].filter(Boolean).join(" · ")}
                </span>
              </p>
            ) : <span>{t.approx}</span>}
            {bookingQr ? (
              <span className={styles.qrBox}>
                {/* Locally generated QR to the salon booking page. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className={styles.qr} src={bookingQr} alt="" />
                <span>{t.scanBook}</span>
              </span>
            ) : <span dir="ltr">Menuun</span>}
          </footer>
        </>
      )}
    </main>
  );
}
