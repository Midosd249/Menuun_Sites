"use client";
// Client review ticket (batch 8): submits through the submit_review
// RPC. The token is the only credential — 32 bytes, stored hashed,
// single-use, 30-day expiry, all enforced server-side. Invalid, used
// and expired links get one unified answer (no enumeration oracle).
import { useState } from "react";
import styles from "@/app/owner/batch8/batch8.module.css";
import { fmtNum } from "@/app/owner/batch8/shared";
import type { Lang } from "@/app/owner/batch8/types";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { studioErrorMessage } from "@/lib/studio-errors.mjs";

type State = "form" | "sending" | "done" | "invalid";

export default function ReviewTicket({ lang, token }: { lang: Lang; token: string }) {
  const ar = lang === "ar";
  const [state, setState] = useState<State>("form");
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [showName, setShowName] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (!rating) {
      setError(ar ? "اختر عدد النجوم أولاً — التعليق اختياري." : "Pick a star rating first — the comment is optional.");
      return;
    }
    setError(""); setState("sending");
    try {
      const db = createSupabaseBrowserClient();
      const { error: rpcError } = await db.rpc("submit_review", {
        p_token: token,
        p_rating: rating,
        p_comment: comment.trim() || null,
        p_display_name: showName && displayName.trim() ? displayName.trim() : null,
      });
      if (rpcError) {
        if (/REVIEW_LINK_INVALID_OR_EXPIRED|REVIEW_ALREADY_SUBMITTED/.test(rpcError.message || "")) {
          setState("invalid"); return;
        }
        setError(studioErrorMessage(rpcError, lang));
        setState("form"); return;
      }
      setState("done");
    } catch {
      setError(ar ? "مشكلة اتصال. تحقق من الإنترنت وحاول مجدداً." : "Connection problem. Check your internet and retry.");
      setState("form");
    }
  }

  return (
    <main className={`${styles.root} ${styles.ticketWrap}`} dir={ar ? "rtl" : "ltr"} lang={lang}
      style={{ background: "var(--bone)", minHeight: "100dvh" }}>
      <div className={styles.ticket}>
        <div className={styles.ticketTop}>
          <p className={styles.eyebrow}>{ar ? "تذكرة تقييم زيارتك" : "YOUR VISIT REVIEW TICKET"}</p>
          <h1>{ar ? "كيف كانت زيارتك؟" : "How was your visit?"}</h1>
          <p>{ar
            ? "رأيك يصل كما هو — يستطيع الصالون الرد عليه، ولا يستطيع تعديله أو حذفه."
            : "Your review arrives exactly as written — the salon can reply, never edit or delete it."}</p>
        </div>
        <div className={styles.ticketBody}>
          {(state === "form" || state === "sending") && (
            <div style={{ paddingTop: 20 }}>
              <div className={styles.starPick} role="radiogroup" aria-label={ar ? "التقييم بالنجوم" : "Star rating"}>
                {[1, 2, 3, 4, 5].map((s) => (
                  <button key={s} type="button" role="radio" aria-checked={rating === s}
                    className={styles.starBtn}
                    style={s <= rating ? { color: "var(--brass)", background: "var(--brass-soft)", borderColor: "var(--brass)" } : undefined}
                    aria-label={ar ? `${s} ${s === 1 ? "نجمة" : "نجوم"}` : `${s} star${s > 1 ? "s" : ""}`}
                    onClick={() => setRating(s)}>★</button>
                ))}
              </div>
              <p className={styles.muted} style={{ textAlign: "center", margin: 0, minHeight: 26, fontWeight: 700 }} aria-live="polite">
                {rating ? (ar ? ["", "لم تعجبني", "مقبولة", "جيدة", "ممتازة", "استثنائية"][rating]
                               : ["", "Not for me", "Okay", "Good", "Excellent", "Exceptional"][rating]) : ""}
              </p>
              <div className={styles.field}>
                <label htmlFor="review-comment">{ar ? "تعليقك (اختياري)" : "Your comment (optional)"}</label>
                <textarea id="review-comment" className={styles.textarea} maxLength={1000} value={comment}
                  placeholder={ar ? "ما الذي أعجبك؟ وما الذي نطوّره؟" : "What did you love? What should we improve?"}
                  onChange={(e) => setComment(e.target.value)} />
              </div>
              <div className={styles.switchRow}>
                <div>
                  <strong>{ar ? "إظهار اسمي مع التقييم" : "Show my name with the review"}</strong>
                  <div className={styles.muted}>{ar
                    ? "بدونها يظهر تقييمك كـ«عميل موثق» فقط. لا يظهر رقمك أبداً."
                    : "Otherwise you appear as a verified client only. Your number is never shown."}</div>
                </div>
                <button type="button" role="switch" aria-checked={showName} className={styles.switch}
                  aria-label={ar ? "إظهار الاسم" : "Show name"} onClick={() => setShowName(!showName)} />
              </div>
              {showName && (
                <div className={styles.field}>
                  <label htmlFor="review-name">{ar ? "الاسم المعروض" : "Display name"}</label>
                  <input id="review-name" className={styles.input} maxLength={60} value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)} />
                </div>
              )}
              {error && <div className={`${styles.notice} ${styles.noticeWarn}`} role="alert">{error}</div>}
              <button type="button" className={`${styles.btn} ${styles.fullBtn}`}
                disabled={state === "sending"} onClick={submit}>
                {state === "sending" ? (ar ? "جارٍ الإرسال…" : "Sending…") : (ar ? "إرسال التقييم" : "Send review")}
              </button>
              <p className={styles.muted} style={{ textAlign: "center", marginTop: 12 }}>
                {ar ? `رابط آمن لمرة واحدة، مربوط بزيارتك المكتملة، صالح ${fmtNum(30, lang)} يوماً.`
                    : "A one-time secure link tied to your completed visit, valid for 30 days."}
              </p>
            </div>
          )}
          {state === "done" && (
            <div style={{ textAlign: "center", paddingTop: 24 }} role="status">
              <span className={styles.doneStamp}>{ar ? "تم الاستلام ✓" : "Received ✓"}</span>
              <h2 style={{ color: "var(--pine)" }}>{ar ? "شكراً لوقتك" : "Thank you for your time"}</h2>
              <p className={styles.muted} style={{ fontSize: 15 }}>
                {ar ? "وصل تقييمك كما كتبته. إن ردّ الصالون سيظهر رده تحت تقييمك في صفحته العامة."
                    : "Your review arrived exactly as written. If the salon replies, it appears under your review on their public page."}
              </p>
            </div>
          )}
          {state === "invalid" && (
            <div style={{ textAlign: "center", paddingTop: 24 }} role="status">
              <div className={styles.stateIcon} aria-hidden="true">✳</div>
              <h2 style={{ color: "var(--pine)" }}>{ar ? "هذا الرابط لم يعد صالحاً" : "This link is no longer valid"}</h2>
              <p className={styles.muted} style={{ fontSize: 15 }}>
                {ar ? `ربما استُخدم من قبل أو انتهت صلاحيته (${fmtNum(30, lang)} يوماً) أو أُصدر رابط أحدث. اطلب رابطاً جديداً من الصالون إن أردت التقييم.`
                    : "It may have been used, expired (30 days), or replaced by a newer link. Ask the salon for a fresh link if you still want to review."}
              </p>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
