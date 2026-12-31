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
import { CalendarCheck, CalendarClock, CalendarX2, Check, X } from "lucide-react";
import { enqueueAlert } from "@/lib/alert-tones.mjs";
import {
  advancePollCursor, selectBookingAlert,
} from "@/lib/booking-alerts.mjs";
import { fmtSar } from "./batch8/format.mjs";
import { playAlertTone } from "@/app/components/tone-settings";
import { notificationInsertAlert } from "./notification-sound.mjs";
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
  type AlertItem = {
    id: string; // notification id (dedupe key); poll fallback: appt id
    variant: "booking" | "cancelled" | "rescheduled";
    row: AppointmentRow;
    oldStartsAt?: string | null;
    newStartsAt?: string | null;
  };
  const [queue, setQueue] = useState<AlertItem[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const seenRef = useRef<Set<string>>(new Set());
  const startedAtRef = useRef(new Date().toISOString());

  const t = ar ? {
    title: "حجز جديد",
    titleCancelled: "ألغى العميل موعده",
    titleRescheduled: "غيّر العميل موعده",
    wasTime: "الوقت السابق", newTime: "الوقت الجديد",
    service: "الخدمة", client: "العميل", time: "الوقت",
    specialist: "المختص", price: "السعر", unassigned: "غير مُسند بعد",
    confirm: "تأكيد الحجز", confirmGroup: "تأكيد المجموعة كلها", open: "فتح الموعد", close: "إغلاق",
    confirming: "جارٍ التأكيد…",
    queued: (n: number) => `و${n} ${n === 1 ? "حجز آخر" : "حجوزات أخرى"} في الانتظار`,
    confirmError: "تعذر تأكيد الحجز. افتح الموعد وحاول من هناك.",
  } : {
    title: "New booking",
    titleCancelled: "Client cancelled",
    titleRescheduled: "Client rescheduled",
    wasTime: "Previous time", newTime: "New time",
    service: "Service", client: "Client", time: "Time",
    specialist: "Specialist", price: "Price", unassigned: "Not assigned yet",
    confirm: "Confirm booking", confirmGroup: "Confirm whole group", open: "Open appointment", close: "Close",
    confirming: "Confirming…",
    queued: (n: number) => `and ${n} more booking${n === 1 ? "" : "s"} waiting`,
    confirmError: "Could not confirm. Open the appointment and try there.",
  };

  const announce = useCallback((item: AlertItem) => {
    const row = item.row;
    if (!row?.id) return;
    if (item.variant === "booking") {
      if (row.status !== "pending") return;
      // Staff-created manual bookings are not "new requests".
      if (row.source && row.source !== "public_web") return;
    }
    // Dedupe by NOTIFICATION id: booking, cancel and reschedule for
    // the same appointment each alert exactly once.
    if (seenRef.current.has(item.id)) return;
    seenRef.current.add(item.id);
    setQueue((prev) => enqueueAlert(prev, item));
    void playAlertTone(STUDIO_TONE_KEY, item.variant);
  }, []);

  const announceBookingRow = useCallback((row: AppointmentRow) => {
    announce({ id: "appt:" + row.id, variant: "booking", row });
  }, [announce]);

  const fetchAndAnnounce = useCallback(async (alert: {
    variant: AlertItem["variant"]; notificationId: string;
    appointmentId: string; payload: Record<string, unknown>;
  }) => {
    if (seenRef.current.has(alert.notificationId)) return;
    const { data } = await selectBookingAlert((columns) =>
      db.from("appointments").select(columns)
        .eq("salon_id", salonId).eq("id", alert.appointmentId).maybeSingle());
    if (data) {
      announce({
        id: alert.notificationId,
        variant: alert.variant,
        row: data as unknown as AppointmentRow,
        oldStartsAt: typeof alert.payload.old_starts_at === "string"
          ? alert.payload.old_starts_at : null,
        newStartsAt: typeof alert.payload.new_starts_at === "string"
          ? alert.payload.new_starts_at : null,
      });
    }
  }, [db, salonId, announce]);

  useEffect(() => {
    const channel = db.channel("new-booking-alerts-" + salonId)
      .on("postgres_changes",
        { event: "INSERT", schema: "public", table: "notifications", filter: "salon_id=eq." + salonId },
        (payload) => {
          const alert = notificationInsertAlert(payload, salonId);
          if (alert) void fetchAndAnnounce(alert as never);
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
          for (const row of rows) announceBookingRow(row);
        });
      // Fallback for client cancel/reschedule if Realtime drops:
      // notifications created after mount, deduped by notification id.
      void db.from("notifications")
        .select("id,kind,appointment_id,payload,created_at")
        .eq("salon_id", salonId)
        .in("kind", ["appointment_client_cancelled",
                     "appointment_client_rescheduled"])
        .gt("created_at", startedAtRef.current)
        .order("created_at", { ascending: true }).limit(POLL_LIMIT)
        .then(({ data }) => {
          for (const n of (data || []) as Record<string, unknown>[]) {
            const alert = notificationInsertAlert(
              { new: { ...n, salon_id: salonId } }, salonId);
            if (alert) void fetchAndAnnounce(alert as never);
          }
        });
    }, 15000);
    return () => {
      window.clearInterval(poll);
      void db.removeChannel(channel);
    };
  }, [db, salonId, fetchAndAnnounce, announceBookingRow]);

  const current = queue[0] || null;

  function dismiss(id: string) {
    setQueue((prev) => prev.filter((row) => row.id !== id));
    setError("");
  }

  async function confirm(item: AlertItem) {
    const row = item.row;
    if (busyId) return;
    setBusyId(item.id);
    setError("");
    try {
      if (row.group_id) {
        await adapter.transitionGroup(row.group_id, "confirmed");
      } else {
        await adapter.transition(row.id, "confirmed");
      }
      dismiss(item.id);
      props.onChanged();
    } catch {
      setError(t.confirmError);
    } finally {
      setBusyId(null);
    }
  }

  if (!current) return null;

  const row = current.row;
  const specialist = props.specialists.find((s) => s.id === row.barber_id);
  const service = ar
    ? row.service_name_ar_snapshot || row.service_name_en_snapshot
    : row.service_name_en_snapshot || row.service_name_ar_snapshot;
  const fmtWhen = (iso: string) =>
    `${dayLabel(dayKeyInTz(iso, tz), lang, tz, "short")} · ${timeLabel(iso, lang, tz)}`;
  const when = fmtWhen(row.starts_at);
  const title = current.variant === "cancelled" ? t.titleCancelled
    : current.variant === "rescheduled" ? t.titleRescheduled : t.title;
  const TitleIcon = current.variant === "cancelled" ? CalendarX2
    : current.variant === "rescheduled" ? CalendarClock : CalendarCheck;

  return (
    <div className={styles.wrap} dir={ar ? "rtl" : "ltr"}>
      <section className={styles.card} role="alert" aria-live="assertive"
        aria-label={title}>
        <div className={styles.head}>
          <strong><TitleIcon size={18} aria-hidden /> {title}</strong>
          <button type="button" className={styles.close} aria-label={t.close}
            onClick={() => dismiss(current.id)}>
            <X size={17} aria-hidden />
          </button>
        </div>
        <dl className={styles.details}>
          <div><dt>{t.client}</dt><dd>{row.customer_name}</dd></div>
          <div><dt>{t.service}</dt><dd>{service || "—"}</dd></div>
          {current.variant === "rescheduled" && current.oldStartsAt ? <>
          <div><dt>{t.wasTime}</dt><dd>{fmtWhen(current.oldStartsAt)}</dd></div>
          <div><dt>{t.newTime}</dt><dd>{fmtWhen(current.newStartsAt || row.starts_at)}</dd></div>
        </> : <div><dt>{t.time}</dt><dd>{when}</dd></div>}
          <div>
            <dt>{t.specialist}</dt>
            <dd>{specialist
              ? (ar ? specialist.display_name : specialist.display_name_en || specialist.display_name)
              : t.unassigned}</dd>
          </div>
          <div>
            <dt>{t.price}</dt>
            <dd>{row.price_sar_snapshot != null
              ? fmtSar(row.price_sar_snapshot, lang) : "—"}</dd>
          </div>
        </dl>
        {queue.length > 1 && (
          <p className={styles.queued} role="status">{t.queued(queue.length - 1)}</p>
        )}
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.actions}>
          {current.variant === "booking" && (
            <button type="button" className={styles.primary} disabled={busyId === current.id}
              onClick={() => void confirm(current)}>
              <Check size={16} aria-hidden />
              {busyId === current.id ? t.confirming : row.group_id ? t.confirmGroup : t.confirm}
            </button>
          )}
          <button type="button" className={styles.secondary}
            onClick={() => { dismiss(current.id); props.onOpen(); }}>
            {t.open}
          </button>
        </div>
      </section>
    </div>
  );
}
