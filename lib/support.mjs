// Menuun support channel — single source of truth (readiness close,
// 2026-12-30). The published platform WhatsApp number is the owner's
// approved support line; NEXT_PUBLIC_PLATFORM_WHATSAPP overrides it
// when set to a valid number, so the number can rotate without a code
// change. Support hours are deliberately realistic for a one-person
// operation: Sunday–Thursday 09:00–21:00 Asia/Riyadh; messages outside
// those hours are answered on the next working day.

export const SUPPORT_WHATSAPP_DEFAULT = "966549598318";
export const SUPPORT_WHATSAPP_DISPLAY = "0549598318";

export const SUPPORT_HOURS = {
  ar: "الأحد–الخميس، 9 صباحاً–9 مساءً بتوقيت الرياض. الرسائل خارج هذه الساعات تُجاب في يوم العمل التالي.",
  en: "Sunday–Thursday, 9am–9pm Asia/Riyadh. Messages outside these hours are answered on the next working day.",
};

function normalize(raw) {
  if (typeof raw !== "string") return null;
  let digits = raw.replace(/[^\d]/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (/^05\d{8}$/.test(digits)) digits = `966${digits.slice(1)}`;
  if (!/^\d{9,15}$/.test(digits) || digits.startsWith("0")) return null;
  return digits;
}

export function supportWhatsAppNumber(envValue) {
  const raw =
    envValue !== undefined
      ? envValue
      : typeof process !== "undefined"
        ? process.env.NEXT_PUBLIC_PLATFORM_WHATSAPP
        : undefined;
  return normalize(raw) ?? SUPPORT_WHATSAPP_DEFAULT;
}

export function supportWhatsAppUrl(message, envValue) {
  const number = supportWhatsAppNumber(envValue);
  const text = typeof message === "string" ? message.trim() : "";
  return text
    ? `https://wa.me/${number}?text=${encodeURIComponent(text)}`
    : `https://wa.me/${number}`;
}

export function supportMessage(locale = "ar", context = "") {
  const suffix = context ? ` (${context})` : "";
  return locale === "en"
    ? `Hello Menuun support, I need help with my salon${suffix}.`
    : `مرحباً دعم Menuun، أحتاج مساعدة بخصوص صالوني${suffix}.`;
}

export const LEGAL_LINKS = [
  { href: "/privacy/", ar: "سياسة الخصوصية", en: "Privacy policy" },
  { href: "/terms/", ar: "شروط الاستخدام", en: "Terms of use" },
  { href: "/refunds/", ar: "سياسة الاسترداد والإلغاء", en: "Refund & cancellation policy" },
];
