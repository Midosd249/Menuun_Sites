// Presentational stars, server-safe (no "use client"): rendered by the
// public salon page (server) and by studio/review-ticket (client) alike.
import styles from "./batch8.module.css";
import { fmtDecimal, fmtNum } from "./format.mjs";
import type { Lang } from "./types";

export function Stars({ rating, lang }: { rating: number; lang: Lang }) {
  return (
    <span className={styles.stars} role="img"
      aria-label={lang === "ar" ? `${fmtDecimal(rating, lang)} من ${fmtNum(5, lang)} نجوم` : `${fmtDecimal(rating, lang)} out of ${fmtNum(5, lang)} stars`}>
      {[1, 2, 3, 4, 5].map((s) => (
        <span key={s} className={s <= Math.round(rating) ? undefined : styles.starOff} aria-hidden="true">★</span>
      ))}
    </span>
  );
}
