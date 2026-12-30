"use client";

// Instant in-studio new-booking popup + tone, mounted for every studio
// tab (not only overview/appointments) so a booking is never missed
// while the studio is open.
//
// Detection (zero budget, no paid service): notifications Realtime is
// the instant path; a 15-second visible-tab poll of pending appointments
// created after mount is the fallback if the channel drops.
// (Appointments themselves left the Realtime publication in batch 2, so
// subscribing to them would never fire.) Both paths dedupe by
// appointment id, so the tone and popup fire exactly once per booking.
//
// The popup never blocks work: it is a dismissible corner card, queued
// when several bookings arrive, with confirm / open / close actions.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CalendarCheck, Check, X } from "lucide-react";
import { enqueueAlert } from "@/lib/alert-tones.mjs";
import {
  advancePollCursor, selectBookingAlert,
} from "@/lib/booking-alerts.mjs";
import { fmtSar } from "./batch8/format.mjs";
import { playAlertTone } from "@/app/components/tone-settings";
import { notificationInsertIsNewBooking } from "./notification-sound.mjs";
import {
  createAppointmentsAdapter, dayKeyInTz, dayLabel, timeLabel,
  type AppointmentRow, type Lang, type Specialist,
} from "./appointments-data";
import styles from "./new-booking-alerts.module.css";

export const STUDIO_TONE_KEY = "menuun-studio-tone";

// Column list + fallbacks live in lib/booking-alerts.mjs. It must never
// select customer_phone: batch 3 revoked that column from authenticated
// (RPC-only), so including it failed every fetch with 42501 and killed
// the popup and tone. A 42501 now retries with optional columns stripped.
const POLL_LIMIT = 20;

export default function NewBookingAlerts(props: {
  db: SupabaseClient;
  salonId: string;
  lang: Lang;
  tz: string;
  role?: string;
  specialists: Specialist[];
  onOpen: () => void;
  onChanged: () => void;
}) {
  const { db, salonId, lang, tz } = props;
  const ar = lang === "ar";
  const adapter = useMemo(
    () => createAppointmentsAdapter(db, salonId, props.role),
    [db, salonId, props.role]);
  const [queue, setQueue] = useState<AppointmentRow[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const seenRef = useRef<Set<string>>(new Set());
  const startedAtRef = useRef(new Date().toISOString());

  const t = ar ? {
    title: "حجز جديد",
    service: "الخدمة", client: "العميل", time: "الوقت",
    specialist: "المختص", price: "السعر", unassigned: "غير مُسند بعد",
    confirm: "تأكيد الحجز", open: "فتح الموعد", close: "إغلاق",
    confirming: "جارٍ التأكيد…",
    queued: (n: number) => `و${n} ${n === 1 ? "حجز آخر" : "حجوزات أخرى"} في الانتظار`,
    confirmError: "تعذر تأكيد الحجز. افتح الموعد وحاول من هناك.",
  } : {
    title: "New booking",
    service: "Service", client: "Client", time: "Time",
    specialist: "Specialist", price: "Price", unassigned: "Not assigned yet",
    confirm: "Confirm booking", open: "Open appointment", close: "Close",
    confirming: "Confirming…",
    queued: (n: number) => `and ${n} more booking${n === 1 ? "" : "s"} waiting`,
    confirmError: "Could not confirm. Open the appointment and try there.",
  };

  const announce = useCallback((row: AppointmentRow) => {
    if (!row?.id || row.status !== "pending") return;
    // Staff-created manual bookings are not "new requests" to announce.
    if (row.source && row.source !== "public_web") return;
    if (seenRef.current.has(row.id)) return;
    seenRef.current.add(row.id);
    // Dedupe already done via seenRef above; enqueueAlert's own queue
    // check is the second guard (passing seenRef here would reject the
    // very row we just marked seen).
    setQueue((prev) => enqueueAlert(prev, row));
    // Sound is best-effort (browser may still be locked); the popup is
    // the guarantee while the studio is open.
    void playAlertTone(STUDIO_TONE_KEY);
  }, []);

  const fetchAndAnnounce = useCallback(async (appointmentId: string) => {
    if (seenRef.current.has(appointmentId)) return;
    const { data } = await selectBookingAlert((columns) =>
      db.from("appointments").select(columns)
        .eq("salon_id", salonId).eq("id", appointmentId).maybeSingle());
    if (data) announce(data as unknown as AppointmentRow);
  }, [db, salonId, announce]);

  useEffect(() => {
    const channel = db.channel("new-booking-alerts-" + salonId)
      .on("postgres_changes",
        { event: "INSERT", schema: "public", table: "notifications", filter: "salon_id=eq." + salonId },
        (payload) => {
          if (notificationInsertIsNewBooking(payload, salonId)) {
            const row = payload.new as { appointment_id?: string };
            if (row.appointment_id) void fetchAndAnnounce(row.appointment_id);
          }
        })
      .subscribe();
    const poll = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const cursor = startedAtRef.current;
      void selectBookingAlert((columns) =>
        db.from("appointments").select(columns)
          .eq("salon_id", salonId).eq("status", "pending")
          .gt("created_at", cursor)
          .order("created_at", { ascending: true }).limit(POLL_LIMIT))
        .then(({ data, error: pollError }) => {
          if (pollError || !data) return;
          const rows = data as unknown as AppointmentRow[];
          // Full page: advance past it or bookings beyond the first
          // POLL_LIMIT would starve behind already-seen rows forever.
          startedAtRef.current = advancePollCursor(cursor, rows, POLL_LIMIT);
          for (const row of rows) announce(row);
        });
    }, 15000);
    return () => {
      window.clearInterval(poll);
      void db.removeChannel(channel);
    };
  }, [db, salonId, fetchAndAnnounce, announce]);

  const current = queue[0] || null;

  function dismiss(id: string) {
    setQueue((prev) => prev.filter((row) => row.id !== id));
    setError("");
  }

  async function confirm(row: AppointmentRow) {
    if (busyId) return;
    setBusyId(row.id);
    setError("");
    try {
      await adapter.transition(row.id, "confirmed");
      dismiss(row.id);
      props.onChanged();
    } catch {
      setError(t.confirmError);
    } finally {
      setBusyId(null);
    }
  }

  if (!current) return null;

  const specialist = props.specialists.find((s) => s.id === current.barber_id);
  const service = ar
    ? current.service_name_ar_snapshot || current.service_name_en_snapshot
    : current.service_name_en_snapshot || current.service_name_ar_snapshot;
  const when = `${dayLabel(dayKeyInTz(current.starts_at, tz), lang, tz, "short")} · ${timeLabel(current.starts_at, lang, tz)}`;

  return (
    <div className={styles.wrap} dir={ar ? "rtl" : "ltr"}>
      <section className={styles.card} role="alert" aria-live="assertive"
        aria-label={t.title}>
        <div className={styles.head}>
          <strong><CalendarCheck size={18} aria-hidden /> {t.title}</strong>
          <button type="button" className={styles.close} aria-label={t.close}
            onClick={() => dismiss(current.id)}>
            <X size={17} aria-hidden />
          </button>
        </div>
        <dl className={styles.details}>
          <div><dt>{t.client}</dt><dd>{current.customer_name}</dd></div>
          <div><dt>{t.service}</dt><dd>{service || "—"}</dd></div>
          <div><dt>{t.time}</dt><dd>{when}</dd></div>
          <div>
            <dt>{t.specialist}</dt>
            <dd>{specialist
              ? (ar ? specialist.display_name : specialist.display_name_en || specialist.display_name)
              : t.unassigned}</dd>
          </div>
          <div>
            <dt>{t.price}</dt>
            <dd>{current.price_sar_snapshot != null
              ? fmtSar(current.price_sar_snapshot, lang) : "—"}</dd>
          </div>
        </dl>
        {queue.length > 1 && (
          <p className={styles.queued} role="status">{t.queued(queue.length - 1)}</p>
        )}
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.actions}>
          <button type="button" className={styles.primary} disabled={busyId === current.id}
            onClick={() => void confirm(current)}>
            <Check size={16} aria-hidden />
            {busyId === current.id ? t.confirming : t.confirm}
          </button>
          <button type="button" className={styles.secondary}
            onClick={() => { dismiss(current.id); props.onOpen(); }}>
            {t.open}
          </button>
        </div>
      </section>
    </div>
  );
}
