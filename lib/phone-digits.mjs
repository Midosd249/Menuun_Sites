// Arabic-Indic (٠-٩) and Extended Arabic-Indic (۰-۹) digits -> Latin.
// Many Arabic keyboards produce them; stripping non-[0-9] used to turn
// a perfectly valid ٠٥٥٥… number into an empty string (audit M1).
export function latinDigits(value) {
  return String(value ?? "").replace(/[٠-٩۰-۹]/g, (ch) => {
    const code = ch.charCodeAt(0);
    return String(code >= 0x6f0 ? code - 0x6f0 : code - 0x660);
  });
}
export function phoneDigits(value) {
  return latinDigits(value).replace(/\D/g, "");
}
