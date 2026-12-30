// One numeral system per language on the public salon page (all
// templates): Arabic renders Arabic-Indic digits (٠١٢٣) with ر.س.,
// English renders Latin digits with SAR. Before this module the page
// mixed systems — prices were always ar-SA (Arabic digits + ر.س. even
// on the English page) while durations, hours and list numbering were
// raw Latin digits on the Arabic page (independent reviews 2026-12-30).
// Identifiers are exempt by design: phone numbers and booking codes
// stay Latin in both languages, as Saudi users dial/read them that way.
// Pure and server-safe: no "use client", React or browser APIs (the
// public page is a server component; see batch8/format.mjs lesson).

export const publicLocale = (lang) => (lang === "en" ? "en-SA" : "ar-SA");

export const fmtPublicNum = (n, lang) =>
  new Intl.NumberFormat(publicLocale(lang)).format(n);

export const fmtPublicMoney = (value, currency, lang) => {
  try {
    return new Intl.NumberFormat(publicLocale(lang), {
      style: "currency", currency, maximumFractionDigits: 0,
    }).format(value);
  } catch {
    return `${fmtPublicNum(value, lang)} ${currency}`;
  }
};

/* Two-digit list numbering in the page's numeral system: ٠١ / 01. */
export const fmtPublicIndex = (n, lang) =>
  new Intl.NumberFormat(publicLocale(lang), { minimumIntegerDigits: 2 }).format(n);

/* Stored "HH:MM[:SS]" opening-hours clock -> ٩:٠٠ / 09:00.
   Malformed input passes through trimmed rather than inventing a time. */
export const fmtPublicClock = (value, lang) => {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(value ?? "").trim());
  if (!match) return String(value ?? "").trim() || "—";
  const hour = new Intl.NumberFormat(publicLocale(lang),
    { minimumIntegerDigits: 2, useGrouping: false }).format(Number(match[1]));
  const minute = new Intl.NumberFormat(publicLocale(lang),
    { minimumIntegerDigits: 2, useGrouping: false }).format(Number(match[2]));
  return `${hour}:${minute}`;
};

/* Gregorian calendar date in the UI language (matches reviews fmtDate). */
export const fmtPublicDate = (isoDate, lang) => {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (!isoDate || Number.isNaN(d.getTime())) return String(isoDate ?? "");
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "ar-SA-u-ca-gregory",
    { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(d);
};
