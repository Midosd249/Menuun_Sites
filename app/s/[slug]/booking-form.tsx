"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import styles from "./public-salon.module.css";
import { emptyStateMessage } from "@/lib/public-salon-cta.mjs";
import { bookingErrorMessage, nearestAlternativeSlots } from "@/lib/booking-errors.mjs";
import { latinDigits } from "@/lib/phone-digits.mjs";
import { fmtPublicDate, fmtPublicNum } from "@/lib/public-numbers.mjs";
import {
  buildAppointmentIcs, buildManageLink, isManageTokenShape,
} from "@/lib/manage-link.mjs";
import {
  GROUP_MAX, GROUP_MIN, formatGroupTimeRange, modeLabel, modeUsedLabel,
  newIdempotencyKey, parseGroupSlots, validateGroupInput,
  type GroupSlot,
} from "@/lib/group-booking.mjs";

type Service = { id: string; name_ar: string; name_en?: string; price_sar: number; duration_minutes: number };
type Barber = { id: string; display_name: string };

type Slot = { starts_at: string; barber_id: string; barber_name: string };
type Props = {
  slug: string; services: Service[]; barbers: Barber[]; timezone: string;
  language?: "ar" | "en"; hasContact?: boolean;
  // Batch 4: announced before booking when the salon's policy columns
  // exist; null (pre-migration) shows nothing rather than a guess.
  salonName?: string; currency?: string;
  cancelNoticeHours?: number | null; rescheduleNoticeHours?: number | null;
  // Guarded manual deposit (readiness close): null/disabled = no
  // deposit. When enabled, a public booking is held awaiting the
  // salon's one-tap confirmation of a transfer made directly to the
  // salon; the hold auto-cancels at the deadline.
  deposit?: {
    enabled: boolean; amountSar: number; holdHours: number;
    instructions: string;
  } | null;
  /** Controlled selection from the service cards (in-place, no reload). */
  selectedServiceId?: string;
  onServiceChange?: (id: string) => void;
};

type Confirmation = {
  appointmentId: string; bookingCode: string | null;
  manageToken: string | null;
  startsAt: string; serviceName: string; specialistName: string;
  durationMinutes: number; priceSar: number;
};

/** request_salon_appointment historically returned the appointment uuid;
 *  batch 4 returns the manage token once. Accept exactly those two
 *  shapes — no manage_link/manage_url/token aliases: a link is only
 *  ever built locally from a well-shaped token on our own origin. */
function parseBookingResult(data: unknown): {
  appointmentId: string; bookingCode: string | null;
  manageToken: string | null;
} {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof data === "string") {
    return uuid.test(data)
      ? { appointmentId: data, bookingCode: null, manageToken: null }
      : { appointmentId: "", bookingCode: null, manageToken: null };
  }
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
  if (row && typeof row === "object") {
    const appointmentId = typeof row.appointment_id === "string" ? row.appointment_id : "";
    const bookingCode = typeof row.booking_code === "string" && row.booking_code.trim()
      ? row.booking_code : null;
    const manageToken = isManageTokenShape(row.manage_token)
      ? (row.manage_token as string) : null;
    return { appointmentId, bookingCode, manageToken };
  }
  return { appointmentId: "", bookingCode: null, manageToken: null };
}

function manageUrlOf(c: Confirmation): string | null {
  if (!c.manageToken) return null;
  return buildManageLink(window.location.origin, c.manageToken);
}

// RFC 5545 calendar file via lib/manage-link.mjs (escaping + 75-byte
// folding). The manage link is deliberately NOT inside: calendar
// files get forwarded, and the link holder can manage the booking.
function downloadIcs(c: Confirmation, salonName: string, english: boolean) {
  const ics = buildAppointmentIcs({
    startsAt: c.startsAt,
    durationMinutes: c.durationMinutes,
    serviceName: c.serviceName,
    salonName,
    specialistName: c.specialistName,
    bookingCode: c.bookingCode,
    appointmentId: c.appointmentId,
    english,
  });
  const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  const a = document.createElement("a");
  a.href = url; a.download = "menuun-appointment.ics"; a.click();
  URL.revokeObjectURL(url);
}

function dateInZone(timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day");
}

function localDateTime(value: string, timeZone: string, language: "ar" | "en") {
  return new Intl.DateTimeFormat(language === "en" ? "en-US" : "ar-SA-u-ca-gregory", {
    timeZone, weekday: "short", day: "numeric", month: "short",
    hour: "numeric", minute: "2-digit",
  }).format(new Date(value));
}

export default function PublicBookingForm({ slug, services, barbers, timezone, language = "ar", hasContact = false, salonName = "", currency = "SAR", cancelNoticeHours = null, rescheduleNoticeHours = null, deposit = null, selectedServiceId, onServiceChange }: Props) {
  const english = language === "en";
  const num = (n: number) => fmtPublicNum(n, language);
  const today = useMemo(() => dateInZone(timezone || "Asia/Riyadh"), [timezone]);
  const maxDate = useMemo(() => {
    const date = new Date(today + "T12:00:00Z");
    date.setUTCDate(date.getUTCDate() + 90);
    return date.toISOString().slice(0, 10);
  }, [today]);
  const [ownServiceId, setOwnServiceId] = useState(services[0]?.id ?? "");
  const serviceId = selectedServiceId ?? ownServiceId;
  const setServiceId = (id:string) => { setOwnServiceId(id); onServiceChange?.(id); };
  const [barberId, setBarberId] = useState("");
  const [date, setDate] = useState(today);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [selectedSlot, setSelectedSlot] = useState("");
  const [loadingSlots, setLoadingSlots] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [appointmentId, setAppointmentId] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [copied, setCopied] = useState(false);
  const [alternatives, setAlternatives] = useState<Slot[]>([]);
  // Group booking: one responsible person, 2..6 people, one service
  // each, one manage link. Slots are real plans from the server.
  const [groupMode, setGroupMode] = useState(false);
  const [participants, setParticipants] = useState<
    Array<{ service_id: string; label: string }>>([]);
  const [groupTiming, setGroupTiming] = useState("fastest");
  const [groupSlots, setGroupSlots] = useState<GroupSlot[]>([]);
  const [groupSlot, setGroupSlot] = useState<GroupSlot | null>(null);
  const [groupUnavailable, setGroupUnavailable] = useState(false);
  const [groupSummary, setGroupSummary] = useState<string>("");
  const [groupPeople, setGroupPeople] = useState<Array<{
    label: string; service: string; barber: string;
    startsAt: string; price: number;
  }>>([]);
  const idempotencyRef = useRef("");
  const effectiveParticipants = participants.length
    ? participants
    : [{ service_id: serviceId, label: "" },
       { service_id: serviceId, label: "" }];

  // Slots are fetched only once the booking section approaches the
  // viewport (or is focused / deep-linked): a visitor who only reads
  // the menu never pays for the availability RPC, and availability
  // is fresher when they do reach it. Never cached server-side.
  const sectionRef = useRef<HTMLElement | null>(null);
  const [nearBooking, setNearBooking] = useState(false);
  useEffect(() => {
    if (nearBooking) return;
    if (window.location.hash === "#booking" || !("IntersectionObserver" in window)) {
      setNearBooking(true);
      return;
    }
    const el = sectionRef.current;
    if (!el) { setNearBooking(true); return; }
    const observer = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting)) setNearBooking(true); },
      { rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [nearBooking]);
  const slotsCache = useRef(new Map<string,{at:number;slots:Slot[]}>());
  const englishRef = useRef(english); englishRef.current = english;
  useEffect(() => {
    if (!nearBooking) return;
    if (!serviceId || !date) { setLoadingSlots(false); return; }
    const key = [slug,serviceId,date,barberId].join("|");
    const cached = slotsCache.current.get(key);
    if (cached && Date.now() - cached.at < 45000) {
      setSlots(cached.slots); setLoadingSlots(false); return;
    }
    const controller = new AbortController();
    setLoadingSlots(true);
    const db = createSupabaseBrowserClient();
    Promise.resolve(db.rpc("get_public_booking_slots", {
      p_salon_slug: slug,
      p_service_id: serviceId,
      p_date: date,
      p_barber_id: barberId || null,
    }).abortSignal(controller.signal)).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error) {
        setSlots([]);
        setNotice({ kind: "error", text: englishRef.current ? "Could not load available times. Try refreshing the date." : "تعذّر تحميل المواعيد المتاحة. حاول تحديث اليوم." });
      } else {
        const fresh = (data ?? []) as Slot[];
        slotsCache.current.set(key,{at:Date.now(),slots:fresh});
        setSlots(fresh);
      }
      setLoadingSlots(false);
    }).catch(()=>{ if (!controller.signal.aborted) setLoadingSlots(false); });
    return () => controller.abort();
    // Language is deliberately NOT a dependency: switching language
    // must never refetch slots or lose the chosen time/form state.
  }, [slug, serviceId, date, barberId, nearBooking]);

  const participantsKey = effectiveParticipants
    .map((person) => person.service_id).join(",");
  useEffect(() => {
    if (!nearBooking || !groupMode || !date) return;
    if (validateGroupInput(effectiveParticipants)) return;
    const controller = new AbortController();
    setLoadingSlots(true);
    const db = createSupabaseBrowserClient();
    Promise.resolve(db.rpc("get_public_group_slots", {
      p_salon_slug: slug,
      p_participants: effectiveParticipants.map((person) => ({
        service_id: person.service_id,
        label: person.label.trim() || null,
      })),
      p_mode: groupTiming,
      p_date: date,
      p_barber_id: groupTiming === "parallel" ? null : (barberId || null),
    }).abortSignal(controller.signal)).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error) {
        setGroupSlots([]);
        // Pre-migration salons: say so honestly, single booking stays.
        if (error.code === "PGRST202") setGroupUnavailable(true);
        else setNotice({ kind: "error", text: englishRef.current
          ? "Could not load group times. Try another date."
          : "تعذّر تحميل أوقات الحجز الجماعي. جرّب تاريخًا آخر." });
      } else {
        setGroupUnavailable(false);
        setGroupSlots(parseGroupSlots(data));
      }
      setLoadingSlots(false);
    }).catch(() => { if (!controller.signal.aborted) setLoadingSlots(false); });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupMode, slug, date, groupTiming, barberId, participantsKey, nearBooking]);

  // Clear the chosen slot only when the slot universe changes.
  const slotUniverse = useRef("");
  useEffect(()=>{
    const key=[serviceId,date,barberId].join("|");
    if (slotUniverse.current && slotUniverse.current!==key) {
      setSelectedSlot(""); setAlternatives([]);
    }
    slotUniverse.current=key;
  },[serviceId,date,barberId]);

  const uniqueSlots = useMemo(() => {
    const seen = new Set<string>();
    return slots.filter((slot) => {
      if (seen.has(slot.starts_at)) return false;
      seen.add(slot.starts_at);
      return true;
    });
  }, [slots]);

  const submittingRef = useRef(false);
  const successRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(()=>{
    if (notice?.kind !== "success") return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const id = window.setTimeout(()=>{
      successRef.current?.scrollIntoView({behavior:reduced?"auto":"smooth",block:"start"});
      successRef.current?.focus({preventScroll:true});
    }, 30);
    return ()=>window.clearTimeout(id);
  },[notice?.kind]);
  useEffect(()=>{
    if (notice?.kind !== "error") return;
    errorRef.current?.scrollIntoView({behavior:"smooth",block:"center"});
  },[notice]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submittingRef.current) return; // synchronous double-submit guard
    if (groupMode) {
      if (!groupSlot) {
        setNotice({ kind: "error", text: english
          ? "Choose a group time first."
          : "اختر وقت الحجز الجماعي أولًا." });
        return;
      }
      const formElement = event.currentTarget;
      const form = new FormData(formElement);
      const name = String(form.get("customer_name") ?? "").trim();
      const phone = latinDigits(String(form.get("customer_phone") ?? "").trim());
      const note = String(form.get("customer_note") ?? "").trim();
      if (name.length < 2 || name.length > 120
          || phone.replace(/[^0-9+]/g, "").length < 8
          || phone.replace(/[^0-9+]/g, "").length > 16
          || note.length > 1000) {
        setNotice({ kind: "error", text: english
          ? "Check your name, phone and notes, then try again."
          : "راجع الاسم ورقم الجوال والملاحظات ثم حاول مجددًا." });
        return;
      }
      if (!idempotencyRef.current) {
        idempotencyRef.current = newIdempotencyKey();
      }
      submittingRef.current = true;
      setSubmitting(true);
      setNotice(null);
      const db = createSupabaseBrowserClient();
      const { data, error } = await db.rpc("request_group_appointment", {
        p_salon_slug: slug,
        p_participants: effectiveParticipants.map((person) => ({
          service_id: person.service_id,
          label: person.label.trim() || null,
        })),
        p_mode: groupTiming,
        p_barber_id: groupTiming === "parallel" ? null : (barberId || null),
        p_customer_name: name,
        p_customer_phone: phone,
        p_starts_at: groupSlot.startsAt,
        p_customer_note: note || null,
        p_idempotency_key: idempotencyRef.current,
      });
      submittingRef.current = false;
      setSubmitting(false);
      if (error || !data) {
        const failure = bookingErrorMessage(
          error ?? { message: "BOOKING_FAILED" }, english);
        if (failure.kind === "idempotency") idempotencyRef.current = "";
        setNotice({ kind: "error", text: failure.text });
        setGroupSlot(null);
        return;
      }
      fetch("/api/push/dispatch", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug }), keepalive: true,
      }).catch(() => {});
      const row = data as Record<string, unknown>;
      const parsed = parseBookingResult(row);
      setAppointmentId(parsed.appointmentId);
      setGroupSummary(english
        ? `Group booking for ${num(effectiveParticipants.length)} people · ${modeUsedLabel(String(row.mode_used ?? ""), "en")} · total ${num(Number(row.total_price_sar ?? groupSlot.totalPrice))} ${currency}`
        : `حجز جماعي لـ${num(effectiveParticipants.length)} أشخاص · ${modeUsedLabel(String(row.mode_used ?? ""), "ar")} · الإجمالي ${num(Number(row.total_price_sar ?? groupSlot.totalPrice))} ${currency === 'SAR' ? 'ر.س' : currency}`);
      const responseStarts = typeof row.starts_at === "string"
        ? row.starts_at : groupSlot.startsAt;
      const responseEnds = typeof row.ends_at === "string"
        ? row.ends_at : groupSlot.endsAt;
      const responsePeople = Array.isArray(row.participants)
        ? row.participants as Array<Record<string, unknown>> : [];
      setGroupPeople(responsePeople.map((person, index) => {
        const service = services.find(
          (item) => item.id === person.service_id);
        return {
          label: String(person.label || (index === 0
            ? (english ? "You" : "أنت")
            : `${english ? "Person" : "الشخص"} ${index + 1}`)),
          service: String(english
            ? (person.service_name_en || service?.name_en
               || service?.name_ar || "")
            : (person.service_name_ar || service?.name_ar || "")),
          barber: String(person.barber_name || ""),
          startsAt: String(person.starts_at || responseStarts),
          price: Number(person.price_sar ?? service?.price_sar ?? 0),
        };
      }));
      setConfirmation({
        ...parsed,
        startsAt: responseStarts,
        serviceName: english ? "Group booking" : "حجز جماعي",
        specialistName: "",
        durationMinutes: Math.max(15, Math.round(
          (new Date(responseEnds).getTime()
           - new Date(responseStarts).getTime()) / 60000)),
        priceSar: Number(row.total_price_sar ?? groupSlot.totalPrice),
      });
      idempotencyRef.current = "";
      setCopied(false);
      setNotice({ kind: "success", text: english
        ? "Your group request was sent and is awaiting salon confirmation. One link manages everyone."
        : "وصل طلب الحجز الجماعي بنجاح بانتظار تأكيد الصالون. رابط واحد يدير الجميع." });
      setGroupSlot(null);
      formElement.reset();
      return;
    }
    if (!serviceId || !selectedSlot) {
      setNotice({ kind: "error", text: english ? "Choose a service and time first." : "اختر الخدمة والموعد أولًا." });
      return;
    }
    const slot = slots.find((item) => item.starts_at === selectedSlot);
    if (!slot) {
      setNotice({ kind: "error", text: english ? "Refresh the available times and choose one." : "حدّث المواعيد واختر وقتًا متاحًا." });
      return;
    }
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const name = String(form.get("customer_name") ?? "").trim();
    const phone = latinDigits(String(form.get("customer_phone") ?? "").trim());
    const note = String(form.get("customer_note") ?? "").trim();
    if (name.length < 2 || name.length > 120) {
      setNotice({ kind: "error", text: english ? `Enter a name between ${num(2)} and ${num(120)} characters.` : `اكتب الاسم من حرفين إلى ${num(120)} حرفًا.` });
      return;
    }
    if (phone.replace(/[^0-9+]/g, "").length < 8 || phone.replace(/[^0-9+]/g, "").length > 16) {
      setNotice({ kind: "error", text: english ? "Enter a valid phone number, including country code if needed." : "أدخل رقم جوال صحيحًا مع مفتاح الدولة عند الحاجة." });
      return;
    }
    if (note.length > 1000) {
      setNotice({ kind: "error", text: english ? `Notes must be ${num(1000)} characters or fewer.` : `الملاحظات يجب ألا تتجاوز ${num(1000)} حرف.` });
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setNotice(null);
    const db = createSupabaseBrowserClient();
    const bookingArgs = {
      p_salon_slug: slug,
      p_service_id: serviceId,
      p_barber_id: slot.barber_id,
      p_customer_name: name,
      p_customer_phone: phone,
      p_starts_at: slot.starts_at,
      p_customer_note: note || null,
    };
    // Batch 4: the *_with_manage_link variant returns the private
    // manage token once. Fall back to the legacy uuid RPC ONLY when
    // PostgREST itself cannot find that function (PGRST202). Batch 7
    // lesson: SQLSTATE 42883 from INSIDE the function (a missing
    // private helper) must not trigger the fallback — it hid the real
    // cause behind a second identical failure and a generic message.
    let result;
    try {
      // No client timeout on creation: aborting a committed booking
      // would invite a duplicate resubmit (no idempotency key yet).
      result = await db.rpc(
        "request_salon_appointment_with_manage_link", bookingArgs);
    } catch (thrown) {
      result = { data: null, error: thrown as { message?: string; code?: string } };
    }
    let { data, error } = result;
    if (error && error.code === "PGRST202") {
      ({ data, error } = await db.rpc("request_salon_appointment", bookingArgs));
    }
    submittingRef.current = false;
    setSubmitting(false);
    slotsCache.current.clear(); // availability changed either way
    if (error || !data) {
      const failure = bookingErrorMessage(error ?? { message: "BOOKING_FAILED" }, english);
      setNotice({ kind: "error", text: failure.text });
      setSelectedSlot("");
      const refreshed = await db.rpc("get_public_booking_slots", {
        p_salon_slug: slug, p_service_id: serviceId, p_date: date, p_barber_id: barberId || null,
      });
      if (!refreshed.error) {
        const fresh = (refreshed.data ?? []) as Slot[];
        setSlots(fresh);
        setAlternatives(
          failure.kind === "conflict" || failure.kind === "outside_hours"
            ? nearestAlternativeSlots(fresh, slot.starts_at, 3)
            : []);
      } else {
        setAlternatives([]);
      }
      return;
    }
    setAlternatives([]);
    // Batch 7: ping Push dispatch so the salon is notified even while
    // the studio is closed. Fire-and-forget; booking already succeeded.
    fetch("/api/push/dispatch", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug }), keepalive: true,
    }).catch(() => {});
    const parsed = parseBookingResult(data);
    const chosenService = services.find((service) => service.id === serviceId);
    setAppointmentId(parsed.appointmentId);
    setConfirmation({
      ...parsed,
      startsAt: slot.starts_at,
      serviceName: chosenService
        ? (english ? chosenService.name_en || chosenService.name_ar : chosenService.name_ar)
        : "",
      specialistName: slot.barber_name || "",
      durationMinutes: chosenService?.duration_minutes || 30,
      priceSar: Number(chosenService?.price_sar || 0),
    });
    setCopied(false);
    setNotice({ kind: "success", text: english ? "Your request was sent and is awaiting salon confirmation." : "وصل طلبك بنجاح. حالة الطلب: بانتظار تأكيد الصالون." });
    setSelectedSlot("");
    formElement.reset();
  }

  const selectedService = services.find((service) => service.id === serviceId) || null;
  const money = (value: number) => {
    try {
      return new Intl.NumberFormat(english ? "en-SA" : "ar-SA", {
        style: "currency", currency,
        minimumFractionDigits: value % 1 ? 2 : 0,
        maximumFractionDigits: value % 1 ? 2 : 0,
      }).format(value);
    } catch { return `${value} ${currency}`; }
  };
  const confirmManageUrl = confirmation ? manageUrlOf(confirmation) : null;
  const shareText = confirmation
    ? (english
        ? `My appointment${salonName ? ` at ${salonName}` : ""}: ${confirmation.serviceName}, ${localDateTime(confirmation.startsAt, timezone || "Asia/Riyadh", language)}.${confirmManageUrl ? ` Manage it here: ${confirmManageUrl}` : ""}`
        : `موعدي${salonName ? ` لدى ${salonName}` : ""}: ${confirmation.serviceName}، ${localDateTime(confirmation.startsAt, timezone || "Asia/Riyadh", language)}.${confirmManageUrl ? ` إدارة الموعد: ${confirmManageUrl}` : ""}`)
    : "";

  if (!services.length) {
    return <section ref={sectionRef} className={styles.bookingSection} id="booking"><p className={styles.eyebrow}>{english ? "BOOKING" : "الحجز المباشر"}</p><h2>{english ? "Booking is not available yet." : "الحجز غير متاح حاليًا."}</h2><p className={styles.bookingHint}>{emptyStateMessage("booking", english, hasContact)}</p></section>;
  }

  return <section ref={sectionRef} onFocus={() => setNearBooking(true)} className={styles.bookingSection} id="booking">
    <div className={styles.sectionHeading}>
      <div><p className={styles.eyebrow}>{english ? "BOOKING" : "الحجز المباشر"}</p><h2>{english ? "Your next appointment, made simple." : "موعدك القادم، بخطوات بسيطة."}</h2></div>
      <p>{english ? "Choose a service and a convenient time. The salon will review your request." : "اختر الخدمة والوقت المناسب. سيصل طلبك إلى الصالون بانتظار التأكيد."}</p>
    </div>
    {notice?.kind === "success" ? <div ref={successRef} tabIndex={-1} className={styles.bookingSuccess} role="status" style={{scrollMarginTop:96}}>
      <span className={styles.successMark}>✓</span><h3>{english ? "Booking request sent" : "تم إرسال طلب الحجز"}</h3><p>{notice.text}</p>
      {confirmation && <div className={styles.confirmSummary}>
        <strong>{confirmation.serviceName}</strong>
        {groupSummary && <span>{groupSummary}</span>}
        {groupPeople.length > 0 && (
          <ul className={styles.groupConfirmList}>
            {groupPeople.map((person, index) => (
              <li key={index}>
                <strong>{person.label}</strong>
                {" · "}{person.service}
                {person.barber ? ` · ${person.barber}` : ""}
                {" · "}{localDateTime(person.startsAt, timezone || "Asia/Riyadh", language)}
                {" · "}{person.price > 0 ? money(person.price)
                  : (english ? "Price at the salon" : "السعر عند الصالون")}
              </li>
            ))}
          </ul>
        )}
        <span>{localDateTime(confirmation.startsAt, timezone || "Asia/Riyadh", language)}{confirmation.specialistName ? ` · ${confirmation.specialistName}` : ""}</span>
        <span>{num(confirmation.durationMinutes)} {english ? "min" : "دقيقة"}{confirmation.priceSar > 0 ? ` · ${money(confirmation.priceSar)}` : ""}</span>
        {(confirmation.bookingCode || appointmentId) && <small>{english ? "Booking code: " : "رقم الحجز: "}{confirmation.bookingCode || appointmentId.slice(0, 8).toUpperCase()}</small>}
      </div>}
      {deposit?.enabled && (
        <p className={styles.policyLine} role="note">
          {english
            ? `Next step — deposit: transfer ${money(deposit.amountSar)} directly to the salon within ${num(deposit.holdHours)} hours and send them the transfer notice on WhatsApp. Your slot is held until then; it is confirmed once the salon confirms receipt, and auto-cancels if the deadline passes.`
            : `الخطوة التالية — العربون: حوّل ${money(deposit.amountSar)} إلى الصالون نفسه مباشرة خلال ${num(deposit.holdHours)} ساعة وأرسل له إشعار التحويل عبر واتساب. موعدك محجوز حتى ذلك الحين؛ يثبت عند تأكيد الصالون الاستلام، ويُلغى تلقائياً إن انتهت المهلة.`}
          {deposit.instructions ? <>{" "}{deposit.instructions}</> : null}
        </p>
      )}
      {confirmManageUrl ? <div className={styles.manageLinkBox}>
        <h4>{english ? "Your private manage link" : "رابط إدارة موعدك الخاص"}</h4>
        <p>{english
          ? "Keep this link: with it you can view, reschedule or cancel your appointment anytime, without an account. Anyone holding the link can manage the appointment, so do not share it publicly."
          : "احتفظ بهذا الرابط: به تستطيع عرض موعدك وإعادة جدولته أو إلغاءه في أي وقت دون حساب. من يملك الرابط يستطيع إدارة الموعد، فلا تنشره."}</p>
        <div className={styles.manageLinkRow}>
          <input type="text" readOnly value={confirmManageUrl} dir="ltr"
            aria-label={english ? "Manage link" : "رابط إدارة الموعد"}
            onFocus={(event) => event.target.select()} />
        </div>
        <div className={styles.manageActions}>
          <a className={styles.primaryButton} href={confirmManageUrl} rel="noreferrer">{english ? "Open my appointment" : "فتح موعدي"}</a>
          <button type="button" className={styles.secondaryButton} onClick={async () => {
            try { await navigator.clipboard.writeText(confirmManageUrl); setCopied(true); }
            catch { setCopied(false); }
          }}>{copied ? (english ? "Link copied ✓" : "نُسخ الرابط ✓") : (english ? "Copy link" : "نسخ الرابط")}</button>
          <a className={styles.secondaryButton} target="_blank" rel="noreferrer noopener"
            href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}>
            {english ? "Save for yourself on WhatsApp" : "حفظ لنفسك عبر واتساب"}
          </a>
          <button type="button" className={styles.secondaryButton}
            onClick={() => confirmation && downloadIcs(confirmation, salonName || slug, english)}>
            {english ? "Add to calendar (.ics)" : "إضافة إلى التقويم"}
          </button>
          {typeof navigator !== "undefined" && "share" in navigator && (
            <button type="button" className={styles.secondaryButton} onClick={() => {
              void navigator.share({ title: english ? "My appointment" : "موعدي", text: shareText, url: confirmManageUrl }).catch(() => {});
            }}>{english ? "Save for yourself…" : "حفظ لنفسك…"}</button>
          )}
          <p className={styles.shareWarning} role="note">
            {english
              ? "Saving sends the link to yourself. Warning: anyone you forward it to can view, reschedule or cancel this appointment — treat it like a key."
              : "الحفظ يرسل الرابط إليك أنت. تنبيه: من ترسل إليه هذا الرابط يستطيع عرض موعدك وإعادة جدولته أو إلغاءه — عامله كمفتاح."}
          </p>
        </div>
      </div> : <p className={styles.bookingHint}>{english
        ? "The salon can send you a private link to manage this appointment; keep your booking code meanwhile."
        : "يمكن للصالون إرسال رابط خاص لإدارة هذا الموعد؛ احتفظ برقم الحجز حتى يصلك."}</p>}
      <button type="button" className={styles.secondaryButton} onClick={() => { setNotice(null); setAppointmentId(""); setConfirmation(null); slotsCache.current.clear(); setDate(today); window.setTimeout(()=>document.getElementById("booking-service")?.focus({preventScroll:false}),50); }}>{english ? "Request another appointment" : "طلب موعد آخر"}</button>
    </div> : <form className={styles.bookingForm} onSubmit={submit} aria-busy={submitting || loadingSlots}>
      <div className={styles.groupToggle} role="group"
        aria-label={english ? "Booking type" : "نوع الحجز"}>
        <button type="button" aria-pressed={!groupMode}
          className={!groupMode ? styles.slotSelected : styles.slotButton}
          onClick={() => { setGroupMode(false); setGroupSlot(null); }}>
          {english ? "Just me" : "لي وحدي"}
        </button>
        <button type="button" aria-pressed={groupMode}
          className={groupMode ? styles.slotSelected : styles.slotButton}
          onClick={() => {
            setGroupMode(true);
            if (!participants.length) {
              setParticipants([
                { service_id: serviceId, label: "" },
                { service_id: serviceId, label: "" }]);
            }
          }}>
          {english ? "Group (family)" : "حجز جماعي (عائلة)"}
        </button>
      </div>
      {groupMode && (
        <div className={styles.groupEditor}>
          <p className={styles.bookingHint}>{english
            ? "Book for yourself and your children or family together: one name, one phone, one manage link. Each person gets their own service."
            : "احجز لك ولأطفالك أو عائلتك معاً: اسم واحد وجوال واحد ورابط إدارة واحد، ولكل شخص خدمته."}
            {" "}{english
              ? `${num(effectiveParticipants.length)} of up to ${num(GROUP_MAX)} people.`
              : `حالياً ${num(effectiveParticipants.length)} من حد أقصى ${num(GROUP_MAX)} أشخاص.`}</p>
          {effectiveParticipants.map((person, index) => (
            <div key={index} className={styles.groupPerson}>
              <strong>{index === 0
                ? (english ? "You" : "أنت")
                : `${english ? "Person" : "الشخص"} ${num(index + 1)}`}</strong>
              <label>{english ? "Service" : "الخدمة"}
                <select value={person.service_id} disabled={submitting}
                  aria-label={english
                    ? `Service for person ${index + 1}`
                    : `خدمة الشخص ${num(index + 1)}`}
                  onChange={(event) => {
                    const next = [...effectiveParticipants];
                    next[index] = { ...next[index],
                      service_id: event.target.value };
                    setParticipants(next); setGroupSlot(null);
                  }}>
                  {services.map((service) => (
                    <option key={service.id} value={service.id}>
                      {english ? (service.name_en || service.name_ar)
                        : service.name_ar}
                      {" · "}{num(service.duration_minutes)}
                      {english ? " min" : " دقيقة"}
                      {Number(service.price_sar) > 0
                        ? ` · ${money(Number(service.price_sar))}`
                        : (english ? " · price at the salon"
                           : " · السعر عند الصالون")}
                    </option>))}
                </select></label>
              <label>{english ? "Label (optional)" : "اسم مختصر (اختياري)"}
                <input value={person.label} maxLength={60}
                  aria-label={english
                    ? `Label for person ${index + 1}`
                    : `اسم مختصر للشخص ${num(index + 1)}`}
                  placeholder={index === 0
                    ? (english ? "e.g. You" : "مثال: أنت")
                    : (english ? "e.g. my son" : "مثال: ابني")}
                  onChange={(event) => {
                    const next = [...effectiveParticipants];
                    next[index] = { ...next[index],
                      label: event.target.value };
                    setParticipants(next);
                  }} /></label>
              {effectiveParticipants.length > GROUP_MIN && (
                <button type="button" className={styles.secondaryButton}
                  aria-label={english
                    ? `Remove person ${index + 1}`
                    : `حذف الشخص ${num(index + 1)}`}
                  onClick={() => {
                    setParticipants(effectiveParticipants
                      .filter((_, i) => i !== index));
                    setGroupSlot(null);
                  }}>
                  {english ? "Remove" : "حذف"}
                </button>)}
            </div>
          ))}
          <div className={styles.manageActions}>
            {effectiveParticipants.length < GROUP_MAX && (
              <button type="button" className={styles.secondaryButton}
                onClick={() => {
                  setParticipants([...effectiveParticipants,
                    { service_id: serviceId, label: "" }]);
                  setGroupSlot(null);
                }}>
                {english ? "+ Add a person" : "+ إضافة شخص"}
              </button>)}
            {effectiveParticipants.length >= GROUP_MAX && (
              <span className={styles.bookingHint} role="note">{english
                ? `Maximum ${num(GROUP_MAX)} people per group booking.`
                : `الحد الأقصى ${num(GROUP_MAX)} أشخاص في الحجز الجماعي.`}</span>
            )}
            <button type="button" className={styles.secondaryButton}
              onClick={() => {
                setParticipants(effectiveParticipants.map((person) => ({
                  ...person,
                  service_id: effectiveParticipants[0].service_id })));
                setGroupSlot(null);
              }}>
              {english ? "Same service for everyone"
                : "نفس الخدمة للجميع"}
            </button>
          </div>
          <fieldset className={styles.groupModes}>
            <legend>{english ? "How should we schedule you?"
              : "كيف نرتّب مواعيدكم؟"}</legend>
            {["parallel", "sequential", "fastest"].map((mode) => (
              <label key={mode}>
                <input type="radio" name="group_timing" value={mode}
                  checked={groupTiming === mode}
                  onChange={() => { setGroupTiming(mode); setGroupSlot(null); }} />
                {modeLabel(mode, english ? "en" : "ar")}
                <small>{mode === "parallel"
                  ? (english ? "Different specialists, same start"
                    : "مختصون مختلفون، بداية واحدة")
                  : mode === "sequential"
                    ? (english ? "Same specialist, back to back"
                      : "نفس المختص، واحداً بعد الآخر")
                    : (english ? "Whichever finishes sooner"
                      : "ما ينتهي أسرع")}</small>
              </label>
            ))}
          </fieldset>
          <p className={styles.selectionSummary} role="status">
            <strong>{english ? "Group total" : "إجمالي المجموعة"}:{" "}
              {money(effectiveParticipants.reduce((sum, person) => {
                const found = services.find(
                  (service) => service.id === person.service_id);
                return sum + Number(found?.price_sar ?? 0);
              }, 0))}</strong>
            {effectiveParticipants.some((person) => {
              const found = services.find(
                (service) => service.id === person.service_id);
              return !found || Number(found.price_sar) <= 0;
            }) && <span>{english
              ? "Plus services priced at the salon."
              : "إضافة إلى خدمات سعرها عند الصالون."}</span>}
            {deposit?.enabled && <span>{english
              ? `One deposit of ${money(deposit.amountSar)} for the whole group.`
              : `عربون واحد بقيمة ${money(deposit.amountSar)} للمجموعة كلها.`}</span>}
          </p>
          {groupUnavailable && (
            <p className={styles.bookingHint} role="note">{english
              ? "Group booking is not available at this salon yet. You can still book individually."
              : "الحجز الجماعي غير متاح في هذا الصالون بعد. يمكنك الحجز فردياً."}</p>
          )}
        </div>
      )}
      <div className={styles.bookingFields}>
        <label>{english ? "Date" : "التاريخ"}<input type="date" disabled={submitting} value={date} min={today} max={maxDate} onChange={(event) => setDate(event.target.value)} required /></label>
        {!groupMode && <label>{english ? "Service" : "الخدمة"}<select id="booking-service" value={serviceId} disabled={submitting} onChange={(event) => setServiceId(event.target.value)} required>{services.map((service) => <option key={service.id} value={service.id}>{english ? (service.name_en || service.name_ar) : service.name_ar} · {num(service.duration_minutes)} {english ? "min" : "دقيقة"}{Number(service.price_sar) > 0 ? ` · ${money(Number(service.price_sar))}` : (english ? " · price at the salon" : " · السعر عند الصالون")}</option>)}</select></label>}
        {(!groupMode || groupTiming !== "parallel") && <label>{english ? "Barber" : "مقدم الخدمة"}<select value={barberId} disabled={submitting} onChange={(event) => setBarberId(event.target.value)}><option value="">{english ? "Any available barber" : "أقرب موعد متاح"}</option>{barbers.map((barber) => <option key={barber.id} value={barber.id}>{barber.display_name}</option>)}</select></label>}
      </div>
      {!groupMode && selectedService && <div className={styles.selectionSummary} role="status">
        <strong>{english ? (selectedService.name_en || selectedService.name_ar) : selectedService.name_ar}</strong>
        <span>◷ {num(selectedService.duration_minutes)} {english ? "min" : "دقيقة"}</span>
        <span className={styles.selectionPrice}>{Number(selectedService.price_sar) > 0
          ? money(Number(selectedService.price_sar))
          : (english ? "Ask the salon for the price" : "السعر عند الصالون")}</span>
        {selectedSlot && <span>{localDateTime(selectedSlot, timezone || "Asia/Riyadh", language)}</span>}
      </div>}
      {groupMode ? (
      <div className={styles.slotBlock}><div className={styles.slotHeading}><h3>{english ? "Group times" : "أوقات المجموعة"}</h3><span>{fmtPublicDate(date, language)}</span></div>
        {loadingSlots && !groupSlots.length
          ? <p className={styles.bookingHint} role="status">{english ? "Loading group times..." : "جارٍ تحميل أوقات المجموعة..."}</p>
          : groupSlots.length ? (
            <div className={styles.slotGrid} aria-busy={loadingSlots}>
              {groupSlots.map((slot) => (
                <button key={slot.startsAt + (slot.modeUsed ?? "")} type="button"
                  className={groupSlot?.startsAt === slot.startsAt
                    ? styles.slotSelected : styles.slotButton}
                  aria-pressed={groupSlot?.startsAt === slot.startsAt}
                  onClick={() => setGroupSlot(slot)}>
                  <strong>{formatGroupTimeRange(
                    slot.startsAt, slot.endsAt,
                    english ? "en" : "ar", timezone || "Asia/Riyadh")}</strong>
                  <small>{modeUsedLabel(slot.modeUsed ?? "", english ? "en" : "ar")}</small>
                  <small>{money(slot.totalPrice)}</small>
                </button>))}
            </div>)
          : <p className={styles.bookingHint}>{english
              ? "No group time fits that day. Try another date or timing."
              : "لا يوجد وقت يناسب المجموعة في هذا اليوم. جرّب تاريخًا أو ترتيبًا آخر."}</p>}
      </div>
      ) : (
      <div className={styles.slotBlock}><div className={styles.slotHeading}><h3>{english ? "Available times" : "الأوقات المتاحة"}</h3><span>{fmtPublicDate(date, language)}</span></div>
        {loadingSlots && !uniqueSlots.length ? <div role="status" aria-label={english ? "Loading available times" : "جارٍ تحميل المواعيد"}><p className={styles.bookingHint}>{english ? "Loading available times..." : "جارٍ تحميل المواعيد..."}</p><div className={styles.slotGrid} aria-hidden="true">{[0,1,2,3,4,5].map(i=><span key={i} className={styles.slotSkeleton} />)}</div></div>
          : uniqueSlots.length ? <div className={styles.slotGrid} style={loadingSlots?{opacity:.45,pointerEvents:"none"}:undefined} aria-busy={loadingSlots}>{uniqueSlots.map((slot) => <button key={slot.starts_at} type="button" className={selectedSlot === slot.starts_at ? styles.slotSelected : styles.slotButton} onClick={() => setSelectedSlot(slot.starts_at)} aria-pressed={selectedSlot === slot.starts_at}><strong>{localDateTime(slot.starts_at, timezone || "Asia/Riyadh", language).split(english ? ", " : "، ").slice(-1)[0]}</strong><small>{slot.barber_name}</small></button>)}</div>
          : <p className={styles.bookingHint}>{english ? "No appointments available that day. Try another date." : "لا توجد مواعيد متاحة في هذا اليوم. جرّب تاريخًا آخر."}</p>}
      </div>
      )}
      <div className={styles.bookingFields}>
        <label>{english ? (groupMode ? "Your name (responsible)" : "Full name") : (groupMode ? "اسمك (المسؤول عن الحجز)" : "الاسم الكامل")}<input name="customer_name" autoComplete="name" minLength={2} maxLength={120} required /></label>
        <label>{english ? "Phone number" : "رقم الجوال"}<input name="customer_phone" type="tel" autoComplete="tel" inputMode="tel" minLength={8} maxLength={24} placeholder="+966 5X XXX XXXX" required /></label>
        <label className={styles.noteField}>{english ? "Notes (optional)" : "ملاحظات (اختياري)"}<textarea name="customer_note" maxLength={1000} rows={3} placeholder={english ? "Anything that will help us prepare for your visit" : "أي تفاصيل تساعدنا على تجهيز زيارتك"} /></label>
      </div>
      {notice?.kind === "error" && <p ref={errorRef} className={styles.bookingError} role="alert">{notice.text}</p>}
      {alternatives.length > 0 && (
        <div className={styles.alternatives} role="group"
          aria-label={english ? "Nearby available times" : "أوقات قريبة متاحة"}>
          <span>{english ? "Nearby available:" : "أوقات قريبة متاحة:"}</span>
          {alternatives.map((alt) => (
            <button key={alt.starts_at + alt.barber_id} type="button"
              className={styles.alternativeButton}
              onClick={() => { setSelectedSlot(alt.starts_at); setAlternatives([]); setNotice(null); }}>
              {localDateTime(alt.starts_at, timezone || "Asia/Riyadh", language)}
              {alt.barber_name ? ` · ${alt.barber_name}` : ""}
            </button>
          ))}
        </div>
      )}
      {deposit?.enabled && (
        <p className={styles.policyLine} role="note">
          {english
            ? `This salon requires a deposit of ${money(deposit.amountSar)} to hold your slot. After submitting, transfer the deposit directly to the salon (not to Menuun) within ${num(deposit.holdHours)} hours and send them the notice; your appointment is confirmed once the salon confirms receipt. If the deadline passes without confirmation, the hold is cancelled automatically and the slot is released.`
            : `هذا الصالون يطلب عربوناً بقيمة ${money(deposit.amountSar)} لحجز موعدك. بعد إرسال الطلب حوّل العربون إلى الصالون نفسه مباشرة (لا إلى منصة Menuun) خلال ${num(deposit.holdHours)} ساعة وأرسل له إشعار التحويل؛ يثبت موعدك عند تأكيد الصالون الاستلام، وإن انتهت المهلة دون تأكيد يُلغى الحجز تلقائياً ويتحرر الموعد.`}
          {deposit.instructions ? <>{" "}{deposit.instructions}</> : null}
        </p>
      )}
      <p className={styles.bookingDisclaimer}>
        {english
          ? <>By submitting, you agree that the salon receives your name and mobile number to manage this appointment, under the <a href="/privacy/?lang=en" target="_blank" rel="noopener noreferrer">privacy policy</a> and <a href="/terms/?lang=en" target="_blank" rel="noopener noreferrer">terms of use</a>. We do not sell your data.</>
          : <>بإرسال الحجز توافق على وصول اسمك ورقم جوالك إلى الصالون لإدارة موعدك، وفق <a href="/privacy/" target="_blank" rel="noopener noreferrer">سياسة الخصوصية</a> و<a href="/terms/" target="_blank" rel="noopener noreferrer">شروط الاستخدام</a>. لا نبيع بياناتك.</>}
      </p>
      <button type="submit" className={styles.bookingSubmit} disabled={submitting || loadingSlots || (groupMode ? !groupSlot : !selectedSlot)}>{submitting ? <><span className={styles.spinner} aria-hidden="true" />{english ? "Sending request..." : "جارٍ إرسال الطلب..."}</> : english ? "Submit booking request ↙" : "تأكيد طلب الموعد ↙"}</button>
      {(cancelNoticeHours != null || rescheduleNoticeHours != null) && (
        <p className={styles.policyLine} role="note">
          {english
            ? `Cancellation policy: you can cancel${cancelNoticeHours != null ? ` up to ${num(cancelNoticeHours)} hours` : ""} and reschedule${rescheduleNoticeHours != null ? ` up to ${num(rescheduleNoticeHours)} hours` : ""} before your appointment from your private manage link, which you receive right after booking.`
            : `سياسة الإلغاء والتغيير: يمكنك الإلغاء${cancelNoticeHours != null ? ` حتى ${num(cancelNoticeHours)} ساعات` : ""} وإعادة الجدولة${rescheduleNoticeHours != null ? ` حتى ${num(rescheduleNoticeHours)} ساعات` : ""} قبل موعدك، من رابط إدارتك الخاص الذي يصلك فور إتمام الحجز.`}
        </p>
      )}
      <p className={styles.bookingDisclaimer}>{english ? `Submitting a request does not automatically confirm the appointment. The salon must review and confirm it; unconfirmed requests expire automatically after ${num(24)} hours.` : `إرسال الطلب لا يعني تأكيد الموعد تلقائيًا؛ سيظهر للصالون بانتظار المراجعة والتأكيد، وينتهي الطلب غير المؤكد تلقائياً بعد ${num(24)} ساعة.`}</p>
    </form>}
  </section>;
}
