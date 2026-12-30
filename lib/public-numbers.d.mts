export type PublicLang = "ar" | "en";
export function publicLocale(lang: PublicLang): string;
export function fmtPublicNum(n: number, lang: PublicLang): string;
export function fmtPublicMoney(value: number, currency: string, lang: PublicLang): string;
export function fmtPublicIndex(n: number, lang: PublicLang): string;
export function fmtPublicClock(value: string | null | undefined, lang: PublicLang): string;
export function fmtPublicDate(isoDate: string, lang: PublicLang): string;
