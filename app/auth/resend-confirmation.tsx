"use client";

import { useEffect, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  confirmationRedirectUrl,
  cooldownRemaining,
  requestConfirmationResend,
} from "@/lib/auth/email-confirm.mjs";

/**
 * "Resend confirmation email" block shared by signup (after the first
 * email is sent), login (email_not_confirmed) and /auth/confirmed
 * (expired/used link). The success message is intentionally generic —
 * it never reveals whether the account exists or is already confirmed.
 */
export default function ResendConfirmation({
  lang,
  initialEmail = "",
  startInCooldown = false,
  showEmailField = true,
}: {
  lang: "ar" | "en";
  initialEmail?: string;
  /** True right after signup, when an email was just sent. */
  startInCooldown?: boolean;
  showEmailField?: boolean;
}) {
  const ar = lang === "ar";
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [sentAt, setSentAt] = useState<number>(() =>
    startInCooldown ? Date.now() : 0,
  );
  const [remaining, setRemaining] = useState(() =>
    startInCooldown ? cooldownRemaining(Date.now(), Date.now()) : 0,
  );
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!sentAt) return;
    const tick = () => setRemaining(cooldownRemaining(sentAt, Date.now()));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [sentAt]);

  async function resend() {
    if (busy || remaining > 0) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const supabase = createSupabaseBrowserClient();
      const result = await requestConfirmationResend(
        supabase.auth,
        email,
        confirmationRedirectUrl(window.location.origin),
      );
      if (!result.ok) {
        setError(
          result.reason === "invalid_email"
            ? ar
              ? "أدخل بريداً إلكترونياً صحيحاً ثم حاول مجدداً."
              : "Enter a valid email address and try again."
            : ar
              ? "أرسلنا عدة رسائل مؤخراً. انتظر قليلاً ثم حاول مجدداً."
              : "Several emails were sent recently. Wait a moment and try again.",
        );
        if (result.reason === "rate_limited") setSentAt(Date.now());
        return;
      }
      setSentAt(Date.now());
      setNotice(
        ar
          ? "إذا كان هذا البريد بانتظار التأكيد، فستصله رسالة جديدة برابط تأكيد. تحقق أيضاً من مجلد الرسائل المزعجة."
          : "If this address is awaiting confirmation, a new confirmation link is on its way. Check your spam folder too.",
      );
    } catch {
      setError(
        ar
          ? "تعذر إرسال الرسالة الآن. تحقق من اتصالك وحاول مجدداً."
          : "We couldn't send the email just now. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  const disabled = busy || remaining > 0 || !email.trim();
  return (
    <div style={{ display: "grid", gap: 10 }}>
      {showEmailField && (
        <label style={{ display: "grid", gap: 7, fontSize: 13 }}>
          {ar ? "البريد الإلكتروني" : "Email address"}
          <input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@example.com"
            style={{
              width: "100%",
              boxSizing: "border-box",
              border: "1px solid #d7d8cf",
              borderRadius: 10,
              padding: 12,
              direction: "ltr",
              textAlign: ar ? "right" : "left",
            }}
          />
        </label>
      )}
      {notice && (
        <p role="status" style={{ color: "#355c38", fontSize: 13, lineHeight: 1.8, margin: 0 }}>
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" style={{ color: "#a82f25", fontSize: 13, lineHeight: 1.8, margin: 0 }}>
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={resend}
        disabled={disabled}
        style={{
          border: "1px solid #183d31",
          borderRadius: 10,
          padding: 12,
          minHeight: 48,
          background: disabled ? "#eef0e6" : "#fff",
          color: disabled ? "#8a8f80" : "#183d31",
          fontWeight: 700,
          cursor: busy ? "wait" : disabled ? "not-allowed" : "pointer",
        }}
      >
        {busy
          ? ar
            ? "جارٍ الإرسال…"
            : "Sending…"
          : remaining > 0
            ? ar
              ? `إعادة إرسال رابط التأكيد بعد ${remaining} ثانية`
              : `Resend confirmation link in ${remaining}s`
            : ar
              ? "إعادة إرسال رابط التأكيد"
              : "Resend confirmation link"}
      </button>
    </div>
  );
}
