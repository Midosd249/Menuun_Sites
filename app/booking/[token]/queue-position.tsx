"use client";

// Client turn tracking inside the existing manage link (no new
// credential): get_managed_queue_position returns only this client's
// own state / people ahead / wait estimate. The card renders only
// when the appointment is on today's board (or being called/served);
// pre-migration or on any error it renders nothing — the manage page
// keeps working exactly as before.

import { useEffect, useMemo, useRef, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import styles from "./manage.module.css";

type Lang = "ar" | "en";
type Position = {
  ok: true;
  state: string;
  position_ahead: number | null;
  estimated_wait_minutes: number | null;
  starts_at: string | null;
  code: string | null;
  party_size: number;
  specialist_names: string[];
};

const copy = {
  ar: {
    title: "دورك الآن",
    serving: "يُخدم الآن — استمتع بوقتك",
    called: "يُنادى عليك الآن — توجّه إلى المختص",
    waitingNext: "أنت التالي — استعد",
    waitingAhead: (n: number) => `قبلك ${n} في الدور`,
    upcoming: "موعدك اليوم في الدور",
    waitApprox: (n: number) => `الانتظار التقريبي ${n} دقيقة`,
    code: (code: string) => `كودك على شاشة الصالون: ${code}`,
    group: (n: number) => `مجموعة · ${n} أشخاص — دور واحد لكم جميعاً`,
  },
  en: {
    title: "Your turn",
    serving: "Being served now — enjoy",
    called: "You are being called now — head to your specialist",
    waitingNext: "You are next — get ready",
    waitingAhead: (n: number) => `${n} ahead of you in the queue`,
    upcoming: "Your appointment is in today's queue",
    waitApprox: (n: number) => `Approx. wait ${n} min`,
    code: (code: string) => `Your code on the salon screen: ${code}`,
    group: (n: number) => `Group · ${n} people — one turn for all of you`,
  },
};

export default function QueuePosition({
  token, lang,
}: {
  token: string;
  lang: Lang;
}) {
  const t = copy[lang];
  const [position, setPosition] = useState<Position | null>(null);
  const stoppedRef = useRef(false);
  const db = useMemo(() => {
    try { return createSupabaseBrowserClient(); } catch { return null; }
  }, []);

  useEffect(() => {
    if (!db || !token) return;
    let alive = true;
    const load = async () => {
      if (stoppedRef.current) return;
      const { data, error } = await db.rpc("get_managed_queue_position", {
        p_token: token,
      });
      if (!alive) return;
      if (error) {
        // Pre-migration (RPC missing) or transient: stay invisible.
        stoppedRef.current = true;
        return;
      }
      const result = data as Position | { ok: false };
      if (result && result.ok === true) setPosition(result as Position);
    };
    void load();
    const timer = window.setInterval(() => { void load(); }, 30_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [db, token]);

  if (!position) return null;
  const { state } = position;
  // Only today's live board states are worth a card; a future-day or
  // pending appointment keeps the manage page exactly as it was.
  const startsSoon = position.starts_at
    ? Math.abs(Date.parse(position.starts_at) - Date.now()) < 14 * 3600_000
    : false;
  if (state === "pending") return null;
  if (state === "upcoming" && position.position_ahead === null && !startsSoon) {
    return null;
  }

  const headline =
    state === "serving" ? t.serving
    : state === "called" ? t.called
    : state === "waiting"
      ? (position.position_ahead === 0
          ? t.waitingNext
          : t.waitingAhead(position.position_ahead ?? 0))
      : t.upcoming;

  return (
    <section
      className={styles.panel}
      aria-label={t.title}
      aria-live={state === "called" ? "polite" : undefined}
      style={state === "called"
        ? { borderColor: "#e8a100", boxShadow: "0 0 0 2px rgba(232,161,0,.45)" }
        : undefined}
    >
      <h2>{t.title}</h2>
      <p className={styles.panelHint} style={{ fontWeight: 800, fontSize: 18 }}>
        {headline}
      </p>
      {(state === "waiting" || state === "upcoming") &&
        position.estimated_wait_minutes !== null && (
        <p className={styles.panelHint}>
          {t.waitApprox(position.estimated_wait_minutes)}
        </p>
      )}
      {position.code && (
        <p className={styles.panelHint}>{t.code(position.code)}</p>
      )}
      {position.party_size > 1 && (
        <p className={styles.panelHint}>{t.group(position.party_size)}</p>
      )}
      {position.specialist_names.length > 0 && (
        <p className={styles.panelHint}>
          {position.specialist_names.join(" · ")}
        </p>
      )}
    </section>
  );
}
