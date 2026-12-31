// Specific, honest booking error copy (batch 7).
//
// Root-cause lesson: a missing private.hash_client_ip() made EVERY public
// booking fail with SQLSTATE 42883, and the old mapper collapsed it into a
// generic "try again" that hid the cause from the client and from us.
// Every known server code now maps to its own Arabic/English message, the
// rate-limit message carries the real wait, a taken slot offers the nearest
// alternatives (computed by the caller from freshly fetched slots), and
// network vs server failures are distinguished. Unknown codes still get a
// safe generic message — never the raw database text.

const MESSAGES = {
  conflict: {
    ar: "هذا الموعد لم يعد متاحاً — ربما حُجز للتو. اختر أحد الأوقات القريبة التالية أو حدّث الأوقات.",
    en: "That time is no longer available — it may have just been booked. Pick one of the nearby times below or refresh.",
  },
  outside_hours: {
    ar: "الوقت المختار خارج ساعات عمل الصالون أو لم يعد صالحاً. اختر وقتاً آخر من الأوقات المتاحة.",
    en: "That time is outside the salon's working hours or no longer valid. Choose another available time.",
  },
  salon_unavailable: {
    ar: "الحجز الإلكتروني غير متاح لهذا الصالون حالياً. تواصل مع الصالون مباشرة لحجز موعدك.",
    en: "Online booking is not available for this salon right now. Please contact the salon directly to book.",
  },
  service_unavailable: {
    ar: "الخدمة المختارة لم تعد متاحة. حدّث الصفحة واختر خدمة أخرى.",
    en: "The selected service is no longer available. Refresh the page and choose another service.",
  },
  barber_unavailable: {
    ar: "مقدم الخدمة المختار لم يعد متاحاً لهذه الخدمة. اختر مقدم خدمة آخر أو «أقرب موعد متاح».",
    en: "The selected specialist is no longer available for this service. Choose another specialist or “any available”.",
  },
  invalid_name: {
    ar: "تحقق من الاسم: اكتبه من حرفين إلى 120 حرفاً ثم حاول مرة أخرى.",
    en: "Check the name: it must be between 2 and 120 characters, then try again.",
  },
  invalid_phone: {
    ar: "رقم الجوال غير صحيح. اكتبه بصيغة مثل 05xxxxxxxx أو مع مفتاح الدولة ‎+966‎ ثم حاول مرة أخرى.",
    en: "That phone number is not valid. Use a format like 05xxxxxxxx or include the country code (+966), then try again.",
  },
  note_too_long: {
    ar: "الملاحظات طويلة جداً (الحد 1000 حرف). اختصرها وحاول مرة أخرى.",
    en: "The note is too long (1,000 characters maximum). Shorten it and try again.",
  },
  invalid_request: {
    ar: "بعض بيانات الحجز ناقصة أو غير صحيحة. راجع الخدمة والموعد والاسم والجوال ثم حاول مرة أخرى.",
    en: "Some booking details are missing or invalid. Review the service, time, name and phone, then try again.",
  },
  subscription_inactive: {
    ar: "الحجز الإلكتروني متوقف مؤقتاً لهذا الصالون. تواصل مع الصالون مباشرة لحجز موعدك.",
    en: "Online booking is temporarily paused for this salon. Please contact the salon directly to book.",
  },
  network: {
    ar: "تعذّر تأكيد الاتصال بالخادم. قد يكون طلبك وصل فعلاً — انتظر لحظة وحدّث الأوقات للتحقق قبل إعادة المحاولة حتى لا يتكرر الحجز، وتأكد من اتصالك بالإنترنت.",
    en: "We could not confirm the connection. Your request may already have arrived — wait a moment and refresh the times to check before retrying, so you do not book twice, and check your internet connection.",
  },
  idempotency: {
    ar: "هذا الطلب سبق إرساله أو تغيّرت بياناته. حدّث الأوقات واختر وقتاً ثم أرسل من جديد.",
    en: "This request was already sent or its details changed. Refresh the times, pick a time, and submit again.",
  },
  server: {
    ar: "حدث خطأ أثناء إرسال طلبك. حدّث الأوقات أولاً للتحقق مما إذا كان الموعد سُجّل، ثم حاول مرة أخرى بعد قليل إن لم يكن مسجلاً، وإن تكرر الخطأ تواصل مع الصالون مباشرة.",
    en: "Something went wrong while sending your request. Refresh the times first to check whether the appointment was recorded, then retry shortly if it was not; if it repeats, contact the salon directly.",
  },
};

export function rateLimitMessage(retryAfterSeconds, english) {
  const seconds = Number(retryAfterSeconds);
  if (Number.isFinite(seconds) && seconds > 0) {
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    return english
      ? `Too many booking requests right now. Please wait about ${minutes} minute${minutes === 1 ? "" : "s"} and try again, or contact the salon directly.`
      : `وصلت طلبات حجز كثيرة مؤخراً. انتظر نحو ${minutes} ${minutes === 1 ? "دقيقة" : minutes === 2 ? "دقيقتين" : "دقائق"} ثم حاول مرة أخرى، أو تواصل مع الصالون مباشرة.`;
  }
  return english
    ? "Too many booking requests right now. Please wait a while and try again, or contact the salon directly."
    : "وصلت طلبات حجز كثيرة مؤخراً. انتظر قليلاً وحاول مرة أخرى، أو تواصل مع الصالون مباشرة.";
}

// Parse retry_after_seconds out of a Postgres DETAIL payload (json text)
// or a PostgREST error's details/hint fields. Returns null when absent.
export function parseRetryAfterSeconds(error) {
  const candidates = [error?.details, error?.detail, error?.hint, error?.message];
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !candidate) continue;
    const match = candidate.match(/retry_after_seconds\D+(\d{1,7})/);
    if (match) return Number(match[1]);
  }
  return null;
}

const CODE_KINDS = [
  [/APPOINTMENT_CONFLICT|SLOT_TAKEN|exclusion_violation/i, "conflict"],
  [/OUTSIDE_BUSINESS_HOURS|INVALID_APPOINTMENT_TIME|INVALID_AVAILABILITY_DATE/i, "outside_hours"],
  [/SALON_NOT_AVAILABLE|INVALID_SALON/i, "salon_unavailable"],
  [/SERVICE_NOT_AVAILABLE|INVALID_SERVICE_SET/i, "service_unavailable"],
  [/IDEMPOTENCY_/i, "idempotency"],
  [/BARBER_NOT_AVAILABLE|BARBER_DOES_NOT_OFFER_SERVICE/i, "barber_unavailable"],
  [/INVALID_CUSTOMER_NAME/i, "invalid_name"],
  [/INVALID_CUSTOMER_PHONE/i, "invalid_phone"],
  [/CUSTOMER_NOTE_TOO_LONG|NOTE_TOO_LONG/i, "note_too_long"],
  [/SALON_SUBSCRIPTION_INACTIVE/i, "subscription_inactive"],
  [/BOOKING_RATE_LIMITED/i, "rate_limited"],
];

// Classify a Supabase/PostgREST error (or a thrown fetch failure) into a
// stable kind. SQLSTATE 23P01 = exclusion violation (slot conflict).
export function bookingErrorKind(error) {
  if (!error) return "server";
  const message = String(error.message ?? error ?? "");
  const code = String(error.code ?? "");
  if (/failed to fetch|networkerror|load failed|fetch failed|network request failed/i.test(message)) {
    return "network";
  }
  if (code === "23P01") return "conflict";
  for (const [pattern, kind] of CODE_KINDS) {
    if (pattern.test(message)) return kind;
  }
  if (code === "22023" || code === "P0002") return "invalid_request";
  return "server";
}

export function bookingErrorMessage(error, english) {
  const kind = bookingErrorKind(error);
  if (kind === "rate_limited") {
    return { kind, text: rateLimitMessage(parseRetryAfterSeconds(error), english) };
  }
  const entry = MESSAGES[kind] ?? MESSAGES.server;
  return { kind, text: english ? entry.en : entry.ar };
}

// Nearest alternatives to a taken slot: the closest available starts on
// either side, soonest first, at most `limit`. Pure and testable.
export function nearestAlternativeSlots(slots, wantedStartsAt, limit = 3) {
  const wanted = Date.parse(wantedStartsAt);
  const seen = new Set();
  return (Array.isArray(slots) ? slots : [])
    .filter((slot) => slot && typeof slot.starts_at === "string"
      && slot.starts_at !== wantedStartsAt
      && !seen.has(slot.starts_at) && seen.add(slot.starts_at)
      && Date.parse(slot.starts_at) > Date.now() - 60_000)
    .sort((a, b) => Math.abs(Date.parse(a.starts_at) - wanted)
      - Math.abs(Date.parse(b.starts_at) - wanted))
    .slice(0, limit)
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
}
