// Public verified reviews (batch 8), fed by get_public_salon_reviews.
// The database enforces the rules: average only from 3 visible reviews,
// hidden count always disclosed, no deletion. This component renders
// exactly what the RPC returned — nothing fabricated.
import styles from "./batch8.module.css";
import { fmtDate, fmtDecimal, fmtNum } from "./format.mjs";
import { Stars } from "./stars";
import type { Lang } from "./types";

type AnyRow = Record<string, any>;

export function PublicReviews({ lang, data, variant }: { lang: Lang; data: AnyRow | null; variant?: "majlis" }) {
  const ar = lang === "ar";
  const summary = data?.summary || {};
  const reviews: AnyRow[] = data?.reviews || [];
  const visible = Number(summary.visible_count || 0);
  const hidden = Number(summary.hidden_count || 0);
  const total = Number(summary.total_count || visible + hidden);
  const average = summary.average_rating == null ? null : Number(summary.average_rating);
  const threshold = Number(summary.average_threshold || 3);
  return (
    <div className={`${styles.root} ${styles.publicPanel}${variant === "majlis" ? ` ${styles.majlisPanel}` : ""}`} dir={ar ? "rtl" : "ltr"} lang={lang}>
      <div className={styles.head}>
        <p className={styles.eyebrow}>{ar ? "تقييمات موثقة" : "VERIFIED REVIEWS"}</p>
        <h2>{ar ? "ماذا قال عملاؤنا بعد زياراتهم؟" : "What clients said after their visits"}</h2>
        {average != null && (
          <div className={styles.row} style={{ alignItems: "center", marginBottom: 4 }}>
            <span className={styles.big}>{fmtDecimal(average, lang)}</span>
            <Stars rating={average} lang={lang} />
          </div>)}
        <p>{average != null
          ? (ar ? `المتوسط ${fmtDecimal(average, lang)} من ${fmtNum(5, lang)}، من ${fmtNum(total, lang)} تقييماً موثقاً من زيارات مكتملة (يشمل المخفية، فلا يرفع الإخفاء المتوسط).`
                : `Average ${fmtDecimal(average, lang)} of ${fmtNum(5, lang)}, from ${fmtNum(total, lang)} verified reviews of completed visits (hidden reviews included, so hiding cannot raise the average).`)
          : visible > 0
            ? (ar ? `${fmtNum(visible, lang)} تقييم موثق حتى الآن — لا يظهر متوسط قبل ${fmtNum(threshold, lang)} تقييمات، حتى لا يمثّل رأي واحد الصالون كله.`
                  : `${fmtNum(visible, lang)} verified review(s) so far — no average is shown before ${fmtNum(threshold, lang)}, so one opinion never poses as the salon's rating.`)
            : (ar ? "لا تقييمات موثقة بعد. بعد زيارتك المكتملة قد يصلك رابط تقييم آمن من الصالون."
                  : "No verified reviews yet. After your completed visit the salon may send you a secure review link.")}
          {hidden > 0 && (ar
            ? ` يوجد ${fmtNum(hidden, lang)} تقييم مخفي بسبب موثق لدى الصالون — عدده معلن هنا دائماً.`
            : ` ${fmtNum(hidden, lang)} review(s) are hidden with a documented reason — the count is always disclosed here.`)}
        </p>
      </div>
      {reviews.map((r) => (
        <article key={r.id} className={styles.reviewCard}>
          <Stars rating={Number(r.rating)} lang={lang} />
          {r.comment && <p>{r.comment}</p>}
          <p className={styles.muted}>
            {r.display_name || (ar ? "عميل موثق" : "Verified client")}
            {(ar ? r.service_name_ar : r.service_name_en || r.service_name_ar)
              ? ` · ${ar ? r.service_name_ar : r.service_name_en || r.service_name_ar}` : ""}
            {r.barber_name ? ` · ${r.barber_name}` : ""}
            {` · ${fmtDate(r.created_at, lang)}`}
          </p>
          {r.owner_reply && (
            <div className={styles.replyBox}>
              <strong>{ar ? "رد الصالون" : "Salon reply"}</strong>
              <p>{r.owner_reply}</p>
            </div>
          )}
        </article>
      ))}
    </div>
  );
}
