"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  buildSignupMetadata,
  classifyAuthError,
  confirmationRedirectUrl,
  isValidRequiredPhone,
} from "@/lib/auth/email-confirm.mjs";
import ResendConfirmation from "@/app/auth/resend-confirmation";

const inputStyle = {
  width: "100%",
  boxSizing: "border-box" as const,
  border: "1px solid #d7d8cf",
  borderRadius: 10,
  padding: 12,
};

export default function SignupForm() {
  const router = useRouter();
  const [lang, setLang] = useState<"ar" | "en">("ar");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const [error, setError] = useState("");
  const ar = lang === "ar";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (fullName.trim().length < 2) {
      setError(ar ? "أدخل اسمك الكامل للمتابعة." : "Enter your full name to continue.");
      return;
    }
    if (!isValidRequiredPhone(phone)) {
      setError(
        ar
          ? "رقم الجوال مطلوب للتواصل معك. أدخله بصيغة صحيحة مثل 05xxxxxxxx أو +9665xxxxxxxx."
          : "A mobile number is required so we can contact you. Use a valid format such as 05xxxxxxxx or +9665xxxxxxxx.",
      );
      return;
    }
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      fetch("/api/admin/dispatch", { method: "POST" }).catch(() => {});
      const { data, error: signupError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: confirmationRedirectUrl(window.location.origin),
          data: buildSignupMetadata({ fullName, phone }),
        },
      });
      if (signupError) throw signupError;
      if (data.session) {
        router.replace("/owner/");
        router.refresh();
        return;
      }
      // No session: a confirmation email is on its way. The same screen
      // is shown whether the address is new or already registered, so
      // this form can never be used to enumerate accounts.
      setSentTo(email.trim());
    } catch (reason) {
      const kind = classifyAuthError(reason);
      if (kind === "already_registered") {
        // Anti-enumeration: identical outcome to a fresh signup.
        setSentTo(email.trim());
      } else if (kind === "rate_limited") {
        setError(
          ar
            ? "أرسلنا عدة رسائل مؤخراً. انتظر قليلاً ثم حاول مجدداً، أو افتح آخر رسالة تأكيد وصلتك."
            : "Several emails were sent recently. Wait a moment and try again, or open the latest confirmation email you received.",
        );
      } else if (kind === "weak_password") {
        setError(
          ar
            ? "كلمة المرور ضعيفة. اختر 8 أحرف على الأقل تجمع حروفاً وأرقاماً."
            : "That password is too weak. Use at least 8 characters mixing letters and numbers.",
        );
      } else if (kind === "invalid_email") {
        setError(
          ar
            ? "البريد الإلكتروني غير صحيح. تحقق منه وحاول مجدداً."
            : "That email address doesn't look right. Check it and try again.",
        );
      } else {
        setError(
          ar
            ? "تعذر إنشاء الحساب الآن. تحقق من اتصالك وحاول مجدداً بعد قليل."
            : "We couldn't create your account just now. Check your connection and try again shortly.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main dir={ar ? "rtl" : "ltr"} lang={lang} style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24, background: "#f7f6f1", color: "#20221c" }}>
      <section style={{ width: "min(100%, 450px)", border: "1px solid #e4e2d9", borderRadius: 20, padding: 28, background: "#fff", boxShadow: "0 24px 70px #183d3114" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <Link href="/" aria-label="Menuun home">
            <img src={ar ? "/assets/brand/menuun/final/menuun-logo-ar.svg" : "/assets/brand/menuun/final/menuun-logo-en.svg"} alt="Menuun" style={{ width: 132, height: 48, objectFit: "contain", display: "block" }} />
          </Link>
          <button type="button" onClick={() => setLang(ar ? "en" : "ar")} style={{ border: "1px solid #ddd", borderRadius: 8, padding: "7px 10px", background: "white", cursor: "pointer" }}>
            {ar ? "English" : "العربية"}
          </button>
        </div>

        {sentTo ? (
          <div style={{ display: "grid", gap: 14, marginTop: 26 }}>
            <div aria-hidden style={{ width: 56, height: 56, borderRadius: "50%", background: "#183d31", color: "#d5f278", display: "grid", placeItems: "center", fontSize: 26, fontWeight: 700 }}>✓</div>
            <h1 style={{ margin: 0, fontSize: 26, lineHeight: 1.4 }}>
              {ar ? "أرسلنا رابط التأكيد إلى بريدك" : "We've sent a confirmation link to your email"}
            </h1>
            <p style={{ margin: 0, color: "#4c5147", lineHeight: 1.9, fontSize: 14 }}>
              {ar ? (
                <>
                  افتح الرسالة التي وصلت إلى <strong dir="ltr">{sentTo}</strong> واضغط زر «تأكيد البريد»، ثم سجّل دخولك وتابع معالج التفعيل لإضافة اسم صالونك وبقية بياناته. إذا لم تجد الرسالة، تحقق من مجلد الرسائل المزعجة أو العروض.
                </>
              ) : (
                <>
                  Open the message sent to <strong dir="ltr">{sentTo}</strong> and press “Confirm email”, then sign in and continue the activation wizard to add your salon name and details. If you can't find it, check your spam or promotions folder.
                </>
              )}
            </p>
            <ResendConfirmation lang={lang} initialEmail={sentTo} startInCooldown showEmailField={false} />
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", fontSize: 13 }}>
              <Link href="/login" style={{ color: "#183d31", fontWeight: 700, display: "inline-flex", alignItems: "center", minHeight: 44, padding: "6px 4px" }}>
                {ar ? "سجّل الدخول بعد التأكيد" : "Sign in after confirming"}
              </Link>
              <button type="button" onClick={() => { setSentTo(""); setError(""); }} style={{ border: 0, background: "transparent", color: "#485d3c", cursor: "pointer", minHeight: 44, padding: "6px 4px" }}>
                {ar ? "استخدم بريداً آخر" : "Use a different email"}
              </button>
            </div>
          </div>
        ) : (
          <>
            <h1 style={{ margin: "28px 0 8px", fontSize: 28 }}>{ar ? "إنشاء حساب" : "Create an account"}</h1>
            <p style={{ color: "#66695f", lineHeight: 1.8, fontSize: 14 }}>
              {ar
                ? "خطوة أولى قصيرة لحسابك فقط. اسم الصالون والخدمات والفريق تُكملها في معالج التفعيل بعد تأكيد بريدك الإلكتروني."
                : "A short first step for your account only. Your salon name, services and team are added in the activation wizard after you confirm your email."}
            </p>
            <form onSubmit={submit} style={{ display: "grid", gap: 14 }}>
              <label style={{ display: "grid", gap: 7, fontSize: 13 }}>
                {ar ? "اسم المالك" : "Owner name"}
                <input type="text" autoComplete="name" required minLength={2} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder={ar ? "الاسم الكامل" : "Full name"} style={inputStyle} />
              </label>
              <label style={{ display: "grid", gap: 7, fontSize: 13 }}>
                {ar ? "رقم الجوال *" : "Mobile number *"}
                <input type="tel" autoComplete="tel" inputMode="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="05xxxxxxxx" style={{ ...inputStyle, direction: "ltr", textAlign: ar ? "right" : "left" }} />
                <span style={{ color: "#8a8f80", fontSize: 12, lineHeight: 1.7 }}>
                  {ar
                    ? "مطلوب للتواصل معك عند التفعيل والدعم. لن نشاركه مع أي طرف آخر."
                    : "Required so we can contact you for activation and support. We never share it."}
                </span>
              </label>
              <label style={{ display: "grid", gap: 7, fontSize: 13 }}>
                {ar ? "البريد الإلكتروني" : "Email address"}
                <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" style={{ ...inputStyle, direction: "ltr", textAlign: ar ? "right" : "left" }} />
              </label>
              <label style={{ display: "grid", gap: 7, fontSize: 13 }}>
                {ar ? "كلمة المرور (8 أحرف على الأقل)" : "Password (at least 8 characters)"}
                <input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} style={inputStyle} />
              </label>
              <label style={{ display: "flex", gap: 9, alignItems: "flex-start", fontSize: 13, lineHeight: 1.8 }}>
                <input type="checkbox" required checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ marginTop: 5, width: 18, height: 18, flexShrink: 0 }} />
                <span>
                  {ar ? "أوافق على " : "I agree to the "}
                  <Link href={ar ? "/terms/" : "/terms/?lang=en"} target="_blank" style={{ color: "#485d3c" }}>{ar ? "شروط الاستخدام" : "Terms of use"}</Link>
                  {ar ? " و" : " and "}
                  <Link href={ar ? "/privacy/" : "/privacy/?lang=en"} target="_blank" style={{ color: "#485d3c" }}>{ar ? "سياسة الخصوصية" : "Privacy policy"}</Link>
                  {ar ? " و" : " and "}
                  <Link href={ar ? "/refunds/" : "/refunds/?lang=en"} target="_blank" style={{ color: "#485d3c" }}>{ar ? "سياسة الاسترداد والإلغاء" : "Refund & cancellation policy"}</Link>
                  {ar ? "." : "."}
                </span>
              </label>
              {error && <p role="alert" style={{ color: "#a82f25", fontSize: 13, lineHeight: 1.8, margin: 0 }}>{error}</p>}
              <button type="submit" disabled={busy || !consent} style={{ border: 0, borderRadius: 10, padding: 13, minHeight: 50, background: busy || !consent ? "#cdd6b8" : "#d3f36b", color: "#171815", fontWeight: 700, cursor: busy ? "wait" : "pointer" }}>
                {busy ? (ar ? "جارٍ إنشاء الحساب…" : "Creating account…") : ar ? "إنشاء الحساب وإرسال رابط التأكيد" : "Create account & send confirmation link"}
              </button>
            </form>
            <p style={{ marginTop: 18, fontSize: 13 }}>
              {ar ? "لديك حساب؟ " : "Already have an account? "}
              <Link href="/login" style={{ color: "#485d3c", display: "inline-flex", alignItems: "center", minHeight: 44, padding: "6px 4px" }}>{ar ? "تسجيل الدخول" : "Sign in"}</Link>
            </p>
          </>
        )}
      </section>
    </main>
  );
}
