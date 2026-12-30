"use client";
import type { ReactNode } from "react";
import styles from "./batch8.module.css";
import type { Batch8State, Lang } from "./types";

export const fmtSar = (n: number, lang: Lang) =>
  new Intl.NumberFormat(lang === "ar" ? "ar-SA" : "en-SA", {
    style: "currency", currency: "SAR", maximumFractionDigits: n % 1 ? 2 : 0,
  }).format(n);
export const fmtNum = (n: number, lang: Lang) =>
  new Intl.NumberFormat(lang === "ar" ? "ar-SA" : "en-SA").format(n);
export const fmtDecimal = (n: number, lang: Lang) =>
  new Intl.NumberFormat(lang === "ar" ? "ar-SA" : "en-SA",
    { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n);
/* Percent value already in percent units (16.36 -> ١٦٫٤٪), one decimal. */
export const fmtPct = (n: number, lang: Lang) =>
  new Intl.NumberFormat(lang === "ar" ? "ar-SA" : "en-SA",
    { maximumFractionDigits: 1 }).format(n) + (lang === "ar" ? "٪" : "%");
/* Gregorian date in the UI language (reports/reviews are Gregorian). */
export const fmtDate = (iso: string, lang: Lang) => {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-SA-u-ca-gregory" : "en-GB",
    { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(d);
};

export function Stars({ rating, lang }: { rating: number; lang: Lang }) {
  return (
    <span className={styles.stars} role="img"
      aria-label={lang === "ar" ? `${rating} من 5 نجوم` : `${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((s) => (
        <span key={s} className={s <= Math.round(rating) ? undefined : styles.starOff} aria-hidden="true">★</span>
      ))}
    </span>
  );
}

export function StateBlock({ state, lang, emptyTitle, emptyText, onRetry }: {
  state: Exclude<Batch8State, "ready">; lang: Lang;
  emptyTitle?: string; emptyText?: string; onRetry?: () => void;
}) {
  if (state === "loading") {
    return (
      <div className={styles.skeleton} role="status" aria-label={lang === "ar" ? "جارٍ التحميل" : "Loading"}>
        <div className={styles.sk} /><div className={styles.sk} /><div className={styles.sk} />
      </div>
    );
  }
  const isError = state === "error";
  return (
    <div className={styles.state} role={isError ? "alert" : undefined}>
      <div className={styles.stateIcon} aria-hidden="true">{isError ? "⚠" : "✳"}</div>
      <h3>{isError
        ? (lang === "ar" ? "تعذّر تحميل البيانات" : "Could not load this data")
        : emptyTitle || (lang === "ar" ? "لا شيء هنا بعد" : "Nothing here yet")}</h3>
      <p>{isError
        ? (lang === "ar" ? "لم يتغيّر شيء في بياناتك. تحقق من الاتصال ثم أعد المحاولة." : "Nothing in your data changed. Check your connection and try again.")
        : emptyText || ""}</p>
      {isError && onRetry && (
        <button type="button" className={styles.btn} onClick={onRetry}>
          {lang === "ar" ? "إعادة المحاولة" : "Try again"}
        </button>
      )}
    </div>
  );
}

export function SectionHead({ eyebrow, title, lead, action }: {
  eyebrow: string; title: string; lead: string; action?: ReactNode;
}) {
  return (
    <div className={styles.head}>
      <div>
        <p className={styles.eyebrow}>{eyebrow}</p>
        <h2>{title}</h2>
        <p>{lead}</p>
      </div>
      {action}
    </div>
  );
}

export function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
