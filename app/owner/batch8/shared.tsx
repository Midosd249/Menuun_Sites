"use client";
import type { ReactNode } from "react";
import styles from "./batch8.module.css";
import type { Batch8State, Lang } from "./types";
// Formatters + Stars live in server-safe modules (the public salon page
// renders reviews on the server); re-exported here for client consumers.
export { fmtSar, fmtNum, fmtDecimal, fmtPct, fmtDate } from "./format.mjs";
export { Stars } from "./stars";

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
