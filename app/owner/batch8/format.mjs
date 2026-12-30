// Pure batch-8 formatters, deliberately NOT a client module: the public
// salon page is a server component and renders verified reviews with
// fmtDate/fmtNum/fmtDecimal. When these lived in shared.tsx ("use client"),
// calling them from the server threw and the whole salon page crashed as
// soon as one verified review existed (audit 2026-12-30, critical #1).
// Keep this file free of "use client", React and browser APIs.

export const fmtSar = (n, lang) =>
  new Intl.NumberFormat(lang === "ar" ? "ar-SA" : "en-SA", {
    style: "currency", currency: "SAR",
    minimumFractionDigits: n % 1 ? 2 : 0,
    maximumFractionDigits: n % 1 ? 2 : 0,
  }).format(n);
export const fmtNum = (n, lang) =>
  new Intl.NumberFormat(lang === "ar" ? "ar-SA" : "en-SA").format(n);
export const fmtDecimal = (n, lang) =>
  new Intl.NumberFormat(lang === "ar" ? "ar-SA" : "en-SA",
    { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n);
/* Percent value already in percent units (16.36 -> ١٦٫٤٪), one decimal. */
export const fmtPct = (n, lang) =>
  new Intl.NumberFormat(lang === "ar" ? "ar-SA" : "en-SA",
    { maximumFractionDigits: 1 }).format(n) + (lang === "ar" ? "٪" : "%");
/* Gregorian date in the UI language (reports/reviews are Gregorian). */
export const fmtDate = (iso, lang) => {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-SA-u-ca-gregory" : "en-GB",
    { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(d);
};

/* Arabic appointment count with correct plural forms:
   0 لا مواعيد · 1 موعد واحد · 2 موعدان · 3-10 مواعيد · 11+ موعداً.
   (Was `${n} موعد` for everything except 1: "4 موعد".) */
export const appointmentsCountAr = (n) => {
  const count = Math.max(0, Math.trunc(Number(n) || 0));
  if (count === 0) return "لا مواعيد";
  if (count === 1) return "موعد واحد";
  if (count === 2) return "موعدان";
  if (count <= 10) return `${count} مواعيد`;
  return `${count} موعداً`;
};
