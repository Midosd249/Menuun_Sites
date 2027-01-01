"use client";

import { useState } from "react";
import Link from "next/link";
import ResendConfirmation from "@/app/auth/resend-confirmation";

export type ConfirmedStatus = "success" | "expired" | "invalid";

const copy = {
  ar: {
    successTitle: "تم تأكيد بريدك بنجاح",
    successBody:
      "حسابك جاهز الآن. تابع معالج التفعيل لإضافة اسم صالونك وخدماتك وفريقك، أو سجّل دخولك في أي وقت من صفحة الدخول.",
    continueActivation: "متابعة التفعيل",
    signIn: "تسجيل الدخول",
    expiredTitle: "هذا الرابط منتهٍ أو استُخدم من قبل",
    expiredBody:
      "روابط التأكيد تُستخدم مرة واحدة وتنتهي صلاحيتها بعد فترة. إذا كنت قد أكدت بريدك بالفعل فسجّل دخولك مباشرة، وإلا اطلب رابط تأكيد جديداً أدناه وسنرسله إلى بريدك.",
    invalidTitle: "رابط التأكيد غير مكتمل",
    invalidBody:
      "يبدو أن الرابط الذي فتحته ناقص أو تالف. افتح أحدث رسالة تأكيد وصلتك واضغط زر التأكيد فيها، أو اطلب رابطاً جديداً أدناه.",
    recoveryExpiredTitle: "رابط الاستعادة منتهٍ أو استُخدم من قبل",
    recoveryExpiredBody:
      "روابط استعادة كلمة المرور تُستخدم مرة واحدة وتنتهي صلاحيتها بعد فترة. اطلب رابط استعادة جديداً وسنرسله إلى بريدك.",
    requestRecovery: "طلب رابط استعادة جديد",
    alreadyConfirmed: "أكدت بريدي بالفعل — تسجيل الدخول",
    toggle: "English",
  },
  en: {
    successTitle: "Your email is confirmed",
    successBody:
      "Your account is ready. Continue the activation wizard to add your salon name, services and team, or sign in any time from the sign-in page.",
    continueActivation: "Continue activation",
    signIn: "Sign in",
    expiredTitle: "This link has expired or was already used",
    expiredBody:
      "Confirmation links work once and expire after a while. If you already confirmed your email, sign in directly; otherwise request a fresh confirmation link below and we'll email it to you.",
    invalidTitle: "This confirmation link is incomplete",
    invalidBody:
      "The link you opened looks incomplete or damaged. Open the latest confirmation email you received and press its confirm button, or request a new link below.",
    recoveryExpiredTitle: "This recovery link has expired or was already used",
    recoveryExpiredBody:
      "Password-recovery links work once and expire after a while. Request a new recovery link and we'll email it to you.",
    requestRecovery: "Request a new recovery link",
    alreadyConfirmed: "I already confirmed — sign in",
    toggle: "العربية",
  },
} as const;

export default function ConfirmedView({
  status,
  flow,
  nextPath,
  initialLang,
}: {
  status: ConfirmedStatus;
  flow: "signup" | "recovery";
  nextPath: string;
  initialLang: "ar" | "en";
}) {
  const [lang, setLang] = useState<"ar" | "en">(initialLang);
  const ar = lang === "ar";
  const c = copy[lang];
  const success = status === "success";
  const recovery = flow === "recovery" && !success;

  const title = success
    ? c.successTitle
    : recovery
      ? c.recoveryExpiredTitle
      : status === "expired"
        ? c.expiredTitle
        : c.invalidTitle;
  const body = success
    ? c.successBody
    : recovery
      ? c.recoveryExpiredBody
      : status === "expired"
        ? c.expiredBody
        : c.invalidBody;

  return (
    <main
      dir={ar ? "rtl" : "ltr"}
      lang={lang}
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: 24,
        background:
          "radial-gradient(ellipse at 50% 30%, #e9eddf, transparent 62%), #f7f6f1",
        color: "#20221c",
      }}
    >
      <section
        style={{
          width: "min(100%, 460px)",
          border: "1px solid #e4e2d9",
          borderRadius: 20,
          padding: 30,
          background: "#fff",
          boxShadow: "0 24px 70px #183d3114",
          display: "grid",
          gap: 14,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <Link href="/" aria-label="Menuun home">
            <img
              src={ar ? "/assets/brand/menuun/final/menuun-logo-ar.svg" : "/assets/brand/menuun/final/menuun-logo-en.svg"}
              alt="Menuun"
              style={{ width: 132, height: 48, objectFit: "contain", display: "block" }}
            />
          </Link>
          <button
            type="button"
            onClick={() => setLang(ar ? "en" : "ar")}
            style={{ border: "1px solid #ddd", borderRadius: 8, padding: "7px 10px", background: "white", cursor: "pointer" }}
          >
            {c.toggle}
          </button>
        </div>

        <div
          aria-hidden
          style={{
            width: 60,
            height: 60,
            borderRadius: "50%",
            background: success ? "#183d31" : "#f3e9dc",
            color: success ? "#d5f278" : "#b35c1e",
            display: "grid",
            placeItems: "center",
            fontSize: 28,
            fontWeight: 700,
            marginTop: 8,
          }}
        >
          {success ? "✓" : "!"}
        </div>
        <h1 style={{ margin: 0, fontSize: 27, lineHeight: 1.45 }}>{title}</h1>
        <p style={{ margin: 0, color: "#4c5147", lineHeight: 1.9, fontSize: 14 }}>{body}</p>

        {success ? (
          <div style={{ display: "grid", gap: 10, marginTop: 6 }}>
            <Link
              href={nextPath}
              style={{
                display: "grid",
                placeItems: "center",
                minHeight: 52,
                borderRadius: 10,
                background: "#d3f36b",
                color: "#171815",
                fontWeight: 700,
                textDecoration: "none",
              }}
            >
              {c.continueActivation}
            </Link>
            <Link
              href="/login"
              style={{
                display: "grid",
                placeItems: "center",
                minHeight: 48,
                borderRadius: 10,
                border: "1px solid #183d31",
                color: "#183d31",
                fontWeight: 700,
                textDecoration: "none",
              }}
            >
              {c.signIn}
            </Link>
          </div>
        ) : recovery ? (
          <div style={{ display: "grid", gap: 10, marginTop: 6 }}>
            <Link
              href="/forgot-password"
              style={{
                display: "grid",
                placeItems: "center",
                minHeight: 52,
                borderRadius: 10,
                background: "#d3f36b",
                color: "#171815",
                fontWeight: 700,
                textDecoration: "none",
              }}
            >
              {c.requestRecovery}
            </Link>
            <Link href="/login" style={{ color: "#183d31", fontWeight: 700, fontSize: 13, display: "inline-flex", alignItems: "center", minHeight: 44 }}>
              {c.alreadyConfirmed}
            </Link>
          </div>
        ) : (
          <div style={{ display: "grid", gap: 10, marginTop: 6 }}>
            <ResendConfirmation lang={lang} />
            <Link href="/login" style={{ color: "#183d31", fontWeight: 700, fontSize: 13, display: "inline-flex", alignItems: "center", minHeight: 44 }}>
              {c.alreadyConfirmed}
            </Link>
          </div>
        )}
      </section>
    </main>
  );
}
