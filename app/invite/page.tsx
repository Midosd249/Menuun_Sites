"use client";

// Team invitation landing page: /invite#<64-hex-token>
//
// The token lives in the URL hash, so it is never sent to the server in a
// page request and never appears in server logs; it only travels inside
// the get_invitation_preview / accept_salon_invitation RPC calls. The
// owner shares this link themselves — no invitation email is sent by the
// platform, and this page never claims one was.
//
// Before the batch-2 migration the RPCs do not exist; the page then says
// invitations are not activated yet instead of crashing or pretending.

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

type Lang = "ar" | "en";

type Preview = {
  status: "pending" | "expired" | "accepted" | "revoked" | "invalid";
  salon_name_ar?: string | null;
  salon_name_en?: string | null;
  salon_slug?: string | null;
  role?: string | null;
  barber_name?: string | null;
  email_masked?: string | null;
  expires_at?: string | null;
};

type Phase =
  | "loading"
  | "no-token"
  | "unavailable"
  | "preview"
  | "accepted"
  | "already-member";

const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const STORAGE_KEY = "menuun-invite-token";

const copy = {
  ar: {
    toggle: "English",
    eyebrow: "دعوة فريق",
    title: "دعوة للانضمام إلى فريق صالون",
    loading: "جارٍ التحقق من رابط الدعوة…",
    noToken:
      "رابط الدعوة غير مكتمل. افتح الرابط الكامل الذي شاركه معك مالك الصالون، أو اطلب منه رابطاً جديداً.",
    unavailable:
      "الدعوات غير مفعّلة بعد في هذه البيئة. حاول مجدداً لاحقاً أو تواصل مع مالك الصالون.",
    loadFailed: "تعذر التحقق من الدعوة الآن. تحقق من الاتصال وحاول مجدداً.",
    invitedTo: "أنت مدعو للانضمام إلى",
    roleLabel: "الدور",
    profileLabel: "ملف الفريق المرتبط",
    emailLabel: "الدعوة موجهة إلى البريد",
    expiresLabel: "تنتهي الدعوة في",
    roles: {
      manager: "مدير",
      receptionist: "استقبال",
      specialist: "مختص/مختصة",
    } as Record<string, string>,
    signInFirst:
      "سجّل الدخول أو أنشئ حساباً بنفس البريد المدعو، ثم عد إلى رابط الدعوة هذا لإكمال الانضمام.",
    signIn: "تسجيل الدخول",
    signUp: "إنشاء حساب",
    signedInAs: "أنت مسجل الدخول بـ",
    accept: "قبول الدعوة والانضمام",
    accepting: "جارٍ الانضمام…",
    acceptedTitle: "تم الانضمام بنجاح",
    acceptedBody: "أصبحت الآن عضواً في فريق الصالون. يمكنك فتح الاستوديو والبدء.",
    alreadyMemberTitle: "أنت عضو بالفعل",
    alreadyMemberBody:
      "حسابك عضو نشط في هذا الصالون من قبل، فلم تُستهلك الدعوة. افتح الاستوديو للمتابعة.",
    openStudio: "فتح الاستوديو",
    statuses: {
      invalid:
        "رابط الدعوة غير صحيح. تأكد أنك فتحت الرابط الكامل، أو اطلب من مالك الصالون رابطاً جديداً.",
      expired:
        "انتهت صلاحية هذه الدعوة. اطلب من مالك الصالون إنشاء دعوة جديدة وإرسال رابطها إليك.",
      revoked:
        "ألغى مالك الصالون هذه الدعوة. تواصل معه إن كنت تتوقع دعوة جديدة.",
      accepted:
        "استُخدمت هذه الدعوة من قبل. إن كنت أنت من قبلها، سجّل الدخول وافتح الاستوديو؛ وإلا اطلب دعوة جديدة.",
    } as Record<string, string>,
    errors: {
      ALREADY_MEMBER:
        "حسابك عضو نشط في هذا الصالون بالفعل، فلم تُستهلك الدعوة.",
      INVITATION_EMAIL_MISMATCH:
        "بريد حسابك الحالي لا يطابق بريد الدعوة. سجّل الخروج ثم ادخل بالبريد المدعو، أو اطلب دعوة لبريدك الحالي.",
      EMAIL_NOT_CONFIRMED:
        "أكد بريدك الإلكتروني أولاً من رسالة التأكيد، ثم عد إلى رابط الدعوة.",
      INVITATION_EXPIRED:
        "انتهت صلاحية هذه الدعوة. اطلب من مالك الصالون دعوة جديدة.",
      INVITATION_REVOKED: "ألغى مالك الصالون هذه الدعوة.",
      INVITATION_USED: "استُخدمت هذه الدعوة من قبل.",
      INVITATION_INVALID: "رابط الدعوة غير صحيح.",
      BARBER_ALREADY_LINKED:
        "ملف الفريق المرتبط بهذه الدعوة أصبح مرتبطاً بعضو آخر. تواصل مع مالك الصالون.",
      AUTH_REQUIRED: "سجّل الدخول أولاً ثم عد إلى رابط الدعوة.",
      generic: "تعذر قبول الدعوة الآن. حاول مجدداً.",
    } as Record<string, string>,
  },
  en: {
    toggle: "العربية",
    eyebrow: "Team invitation",
    title: "Invitation to join a salon team",
    loading: "Checking the invitation link…",
    noToken:
      "This invitation link is incomplete. Open the full link the salon owner shared with you, or ask them for a new one.",
    unavailable:
      "Invitations are not activated yet in this environment. Try again later or contact the salon owner.",
    loadFailed:
      "We could not check the invitation right now. Check your connection and try again.",
    invitedTo: "You are invited to join",
    roleLabel: "Role",
    profileLabel: "Linked team profile",
    emailLabel: "Invitation sent to",
    expiresLabel: "Invitation expires",
    roles: {
      manager: "Manager",
      receptionist: "Receptionist",
      specialist: "Specialist",
    } as Record<string, string>,
    signInFirst:
      "Sign in or create an account with the invited email address, then return to this invitation link to finish joining.",
    signIn: "Sign in",
    signUp: "Create account",
    signedInAs: "You are signed in as",
    accept: "Accept invitation and join",
    accepting: "Joining…",
    acceptedTitle: "You have joined",
    acceptedBody:
      "You are now a member of the salon team. Open the studio to get started.",
    alreadyMemberTitle: "You are already a member",
    alreadyMemberBody:
      "Your account is already an active member of this salon, so the invitation was not used. Open the studio to continue.",
    openStudio: "Open the studio",
    statuses: {
      invalid:
        "This invitation link is not valid. Make sure you opened the full link, or ask the salon owner for a new one.",
      expired:
        "This invitation has expired. Ask the salon owner to create a new invitation and share its link with you.",
      revoked:
        "The salon owner revoked this invitation. Contact them if you expect a new one.",
      accepted:
        "This invitation was already used. If you accepted it, sign in and open the studio; otherwise ask for a new invitation.",
    } as Record<string, string>,
    errors: {
      ALREADY_MEMBER:
        "Your account is already an active member of this salon, so the invitation was not used.",
      INVITATION_EMAIL_MISMATCH:
        "Your current account email does not match the invited email. Sign out and use the invited email, or ask for an invitation to your current email.",
      EMAIL_NOT_CONFIRMED:
        "Confirm your email address first using the confirmation message, then return to the invitation link.",
      INVITATION_EXPIRED:
        "This invitation has expired. Ask the salon owner for a new one.",
      INVITATION_REVOKED: "The salon owner revoked this invitation.",
      INVITATION_USED: "This invitation was already used.",
      INVITATION_INVALID: "This invitation link is not valid.",
      BARBER_ALREADY_LINKED:
        "The team profile linked to this invitation now belongs to another member. Contact the salon owner.",
      AUTH_REQUIRED: "Sign in first, then return to the invitation link.",
      generic: "We could not accept the invitation right now. Try again.",
    } as Record<string, string>,
  },
} as const;

function tokenFromHash(): string | null {
  const raw = window.location.hash.replace(/^#/, "").trim();
  if (TOKEN_PATTERN.test(raw)) return raw;
  const params = new URLSearchParams(raw);
  const token = params.get("token")?.trim().toLowerCase() || "";
  return TOKEN_PATTERN.test(token) ? token : null;
}

function isMissingBackend(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    /does not exist|schema cache|Could not find the function/i.test(
      error.message || "",
    )
  );
}

export default function InvitePage() {
  const [lang, setLang] = useState<Lang>("ar");
  const [phase, setPhase] = useState<Phase>("loading");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [noticeCode, setNoticeCode] = useState("");
  const [busy, setBusy] = useState(false);
  const dbRef = useRef<SupabaseClient | null>(null);
  const tokenRef = useRef<string | null>(null);
  const t = copy[lang];

  useEffect(() => {
    let live = true;
    (async () => {
      // Prefer the hash; fall back to the copy kept for the sign-in round
      // trip in this tab (the hash does not survive a login redirect).
      let token = tokenFromHash();
      if (!token) {
        try {
          const stored = sessionStorage.getItem(STORAGE_KEY) || "";
          if (TOKEN_PATTERN.test(stored)) token = stored;
        } catch {
          token = null;
        }
      }
      if (!token) {
        if (live) setPhase("no-token");
        return;
      }
      tokenRef.current = token;
      try {
        sessionStorage.setItem(STORAGE_KEY, token);
      } catch {
        // Storage may be unavailable; the hash still carries the token.
      }

      let db: SupabaseClient;
      try {
        db = createSupabaseBrowserClient();
      } catch {
        if (live) setPhase("unavailable");
        return;
      }
      dbRef.current = db;

      const [{ data, error }, userResult] = await Promise.all([
        db.rpc("get_invitation_preview", { p_token: token }),
        db.auth.getUser(),
      ]);
      if (!live) return;
      if (error) {
        setPhase(isMissingBackend(error) ? "unavailable" : "preview");
        if (!isMissingBackend(error)) setNoticeCode("loadFailed");
        return;
      }
      setPreview((data || { status: "invalid" }) as Preview);
      setUserEmail(userResult.data.user?.email || null);
      setPhase("preview");
    })();
    return () => {
      live = false;
    };
  }, []);

  const accept = useCallback(async () => {
    const db = dbRef.current;
    const token = tokenRef.current;
    if (!db || !token || busy) return;
    setBusy(true);
    setNoticeCode("");
    try {
      const { data, error } = await db.rpc("accept_salon_invitation", {
        p_token: token,
      });
      if (error) {
        const code = Object.keys(copy.ar.errors).find((key) =>
          (error.message || "").includes(key),
        );
        if (code === "ALREADY_MEMBER") {
          setPhase("already-member");
          return;
        }
        if (isMissingBackend(error)) {
          setPhase("unavailable");
          return;
        }
        setNoticeCode(code || "generic");
        return;
      }
      try {
        sessionStorage.removeItem(STORAGE_KEY);
      } catch {
        // Nothing to clean up.
      }
      window.history.replaceState(null, "", window.location.pathname);
      const already = Boolean(
        data && typeof data === "object" && (data as { already_member?: unknown }).already_member,
      );
      setPhase(already ? "already-member" : "accepted");
    } finally {
      setBusy(false);
    }
  }, [busy, lang]);

  const salonName =
    lang === "ar"
      ? preview?.salon_name_ar || preview?.salon_name_en
      : preview?.salon_name_en || preview?.salon_name_ar;
  const expires = preview?.expires_at
    ? new Intl.DateTimeFormat(lang === "ar" ? "ar-SA" : "en-GB", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(preview.expires_at))
    : null;

  return (
    <main className="account-stage" dir={lang === "ar" ? "rtl" : "ltr"} lang={lang}>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button
          type="button"
          className="language-toggle"
          onClick={() => setLang(lang === "ar" ? "en" : "ar")}
        >
          {t.toggle}
        </button>
      </div>
      <section className="account-card" aria-label={t.title}>
        <p className="eyebrow">{t.eyebrow}</p>
        <h1>{t.title}</h1>

        {phase === "loading" && <p className="muted">{t.loading}</p>}
        {phase === "no-token" && <p className="muted">{t.noToken}</p>}
        {phase === "unavailable" && <p className="muted">{t.unavailable}</p>}

        {phase === "preview" && preview && preview.status !== "pending" && (
          <p className="muted">{t.statuses[preview.status] || t.statuses.invalid}</p>
        )}

        {phase === "preview" && preview?.status === "pending" && (
          <>
            <p className="muted">
              {t.invitedTo} <strong>{salonName || preview.salon_slug}</strong>
            </p>
            <dl
              style={{
                display: "grid",
                gap: 8,
                textAlign: "start",
                fontSize: 13,
                margin: "0 0 22px",
              }}
            >
              <div>
                <dt style={{ color: "#5f6459" }}>{t.roleLabel}</dt>
                <dd style={{ margin: 0, fontWeight: 600 }}>
                  {t.roles[preview.role || ""] || preview.role}
                </dd>
              </div>
              {preview.barber_name && (
                <div>
                  <dt style={{ color: "#5f6459" }}>{t.profileLabel}</dt>
                  <dd style={{ margin: 0, fontWeight: 600 }}>{preview.barber_name}</dd>
                </div>
              )}
              {preview.email_masked && (
                <div>
                  <dt style={{ color: "#5f6459" }}>{t.emailLabel}</dt>
                  <dd style={{ margin: 0, fontWeight: 600 }} dir="ltr">
                    {preview.email_masked}
                  </dd>
                </div>
              )}
              {expires && (
                <div>
                  <dt style={{ color: "#5f6459" }}>{t.expiresLabel}</dt>
                  <dd style={{ margin: 0, fontWeight: 600 }}>{expires}</dd>
                </div>
              )}
            </dl>

            {userEmail ? (
              <>
                <p className="muted">
                  {t.signedInAs} <span dir="ltr">{userEmail}</span>
                </p>
                <button
                  type="button"
                  className="button button-dark"
                  disabled={busy}
                  onClick={() => void accept()}
                >
                  {busy ? t.accepting : t.accept}
                </button>
              </>
            ) : (
              <>
                <p className="muted">{t.signInFirst}</p>
                <div
                  style={{
                    display: "flex",
                    gap: 10,
                    justifyContent: "center",
                    flexWrap: "wrap",
                  }}
                >
                  <Link className="button button-dark" href="/login/?next=%2Finvite%2F">
                    {t.signIn}
                  </Link>
                  <Link className="button" href="/signup/">
                    {t.signUp}
                  </Link>
                </div>
              </>
            )}
          </>
        )}

        {phase === "accepted" && (
          <>
            <p className="account-title">{t.acceptedTitle}</p>
            <p className="muted">{t.acceptedBody}</p>
            <Link className="button button-dark" href="/owner/">
              {t.openStudio}
            </Link>
          </>
        )}

        {phase === "already-member" && (
          <>
            <p className="account-title">{t.alreadyMemberTitle}</p>
            <p className="muted">{t.alreadyMemberBody}</p>
            <Link className="button button-dark" href="/owner/">
              {t.openStudio}
            </Link>
          </>
        )}

        {noticeCode && (
          <p role="alert" style={{ color: "#9c3d2e", fontSize: 13, lineHeight: 1.9 }}>
            {noticeCode === "loadFailed" ? t.loadFailed : t.errors[noticeCode] || t.errors.generic}
          </p>
        )}
      </section>
    </main>
  );
}
