// Email-confirmation flow logic, kept framework-free so the callback,
// resend and signup-metadata behaviour can be unit tested with fakes.
// Used by app/signup, app/login, app/auth/callback and app/auth/confirmed.
import { safeRedirectPath } from "./redirect.mjs";
import { latinDigits } from "../phone-digits.mjs";

export const RESEND_COOLDOWN_SECONDS = 60;

/** Seconds left before another confirmation email may be requested. */
export function cooldownRemaining(startedAtMs, nowMs) {
  if (!startedAtMs) return 0;
  const elapsed = Math.floor((nowMs - startedAtMs) / 1000);
  return Math.max(0, RESEND_COOLDOWN_SECONDS - elapsed);
}

/**
 * Normalise an optional phone for user_metadata: Latin digits, a single
 * leading "+", no spaces/dashes. Returns "" when nothing usable was given.
 */
export function normalizePhone(value) {
  const raw = latinDigits(String(value ?? "")).trim();
  if (!raw) return "";
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  return (raw.startsWith("+") ? "+" : "") + digits;
}

/** A phone is optional at signup, but if given it must look dialable. */
export function isPlausiblePhone(value) {
  const normalized = normalizePhone(value);
  if (!normalized) return true; // optional field left empty
  const digits = normalized.replace(/\D/g, "");
  return digits.length >= 9 && digits.length <= 15;
}

/**
 * Required mobile at signup (Ahmed, 2027-01-01: needed for contact).
 * Accepts Saudi 05xxxxxxxx, +9665xxxxxxxx / 9665xxxxxxxx, or an
 * international +<country><number> of 9–15 digits total.
 */
export function isValidRequiredPhone(value) {
  const normalized = normalizePhone(value);
  if (!normalized) return false;
  const digits = normalized.replace(/\D/g, "");
  if (/^05\d{8}$/.test(digits)) return true; // Saudi local
  if (/^9665\d{8}$/.test(digits)) return true; // Saudi international
  return normalized.startsWith("+") && digits.length >= 9 && digits.length <= 15;
}

/**
 * user_metadata saved at signup. The salon name and the rest of the
 * business profile are collected later in the activation wizard, after
 * the email is confirmed — never here.
 */
export function buildSignupMetadata({ fullName, phone } = {}) {
  const metadata = { full_name: String(fullName ?? "").trim() };
  const normalizedPhone = normalizePhone(phone);
  if (normalizedPhone) metadata.phone = normalizedPhone;
  return metadata;
}

/**
 * Classify a Supabase auth error by its stable `code` first, then by
 * message text (older responses carry no code).
 * @returns {"email_not_confirmed"|"already_registered"|"rate_limited"|
 *   "weak_password"|"invalid_email"|"invalid_credentials"|"unknown"}
 */
export function classifyAuthError(error) {
  const code = String(error?.code ?? "").toLowerCase();
  const message = String(error?.message ?? error ?? "").toLowerCase();
  const haystack = `${code} ${message}`;
  if (/email_not_confirmed|email not confirmed/.test(haystack)) return "email_not_confirmed";
  if (/user_already_exists|already registered|user already exists|email_exists/.test(haystack)) return "already_registered";
  if (/over_email_send_rate_limit|over_request_rate_limit|rate limit|too many requests/.test(haystack)) return "rate_limited";
  if (/weak_password|password should be|password is too weak/.test(haystack)) return "weak_password";
  if (/invalid login credentials|invalid email or password/.test(haystack)) return "invalid_credentials";
  if (/email_address_invalid|invalid email|unable to validate email/.test(haystack)) return "invalid_email";
  return "unknown";
}

const OTP_TYPES = new Set(["signup", "invite", "magiclink", "recovery", "email_change", "email"]);

/**
 * Decide where /auth/callback sends the visitor. Pure except for the two
 * injected Supabase calls, so every branch is unit-testable:
 *  - token_hash + type  -> verifyOtp (email templates / {{ .TokenHash }})
 *  - code               -> exchangeCodeForSession (PKCE, {{ .ConfirmationURL }})
 *  - error/error_code   -> expired/invalid confirmation page
 * Signup/email flows land on /auth/confirmed; recovery continues to its
 * `next` page. `next` always passes safeRedirectPath (no open redirect),
 * and provider error text is never reflected into the redirect.
 *
 * @param {URL} url request URL
 * @param {{exchangeCode: (code: string) => Promise<{error: unknown}>,
 *          verifyOtp: (args: {token_hash: string, type: string}) => Promise<{error: unknown}>}} auth
 * @returns {Promise<string>} same-origin path to redirect to
 */
export async function resolveAuthCallback(url, auth) {
  const params = url.searchParams;
  const nextPath = safeRedirectPath(params.get("next"), "/owner/");
  const flow = params.get("flow") === "recovery" ? "recovery" : "signup";
  const confirmed = (status, extraFlow = flow) =>
    `/auth/confirmed/?status=${status}&flow=${extraFlow}&next=${encodeURIComponent(nextPath)}`;

  const providerError = params.get("error") || params.get("error_code");
  if (providerError) {
    const expired = /otp_expired|expired/.test(
      `${params.get("error_code") ?? ""} ${params.get("error_description") ?? ""}`.toLowerCase(),
    );
    return confirmed(expired ? "expired" : "invalid");
  }

  const tokenHash = params.get("token_hash");
  const type = params.get("type");
  if (tokenHash && type && OTP_TYPES.has(type)) {
    const { error } = await auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) return confirmed("expired", type === "recovery" ? "recovery" : "signup");
    if (type === "recovery" || type === "invite" || type === "magiclink") return nextPath;
    return confirmed("success", "signup");
  }

  const code = params.get("code");
  if (code) {
    const { error } = await auth.exchangeCode(code);
    if (error) return confirmed("expired");
    // Recovery links must reach the reset form; signup links get the
    // explicit "your email is confirmed" page instead of a silent jump.
    return flow === "recovery" ? nextPath : confirmed("success");
  }

  return confirmed("invalid");
}

/**
 * Ask Supabase to resend the signup confirmation email. The result is
 * deliberately generic: "already confirmed" and "no such account" both
 * report success so the UI can never be used to enumerate accounts.
 * Only rate limiting and malformed input surface as failures.
 */
export async function requestConfirmationResend(auth, email, emailRedirectTo) {
  const address = String(email ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
    return { ok: false, reason: "invalid_email" };
  }
  const { error } = await auth.resend({
    type: "signup",
    email: address,
    options: { emailRedirectTo },
  });
  if (!error) return { ok: true };
  const kind = classifyAuthError(error);
  if (kind === "rate_limited") return { ok: false, reason: "rate_limited" };
  if (kind === "invalid_email") return { ok: false, reason: "invalid_email" };
  // Unknown/other errors stay generic too: never reveal account state.
  return { ok: true };
}

/** Callback URL embedded in confirmation emails (signup + resend). */
export function confirmationRedirectUrl(origin) {
  return `${origin}/auth/callback?flow=signup&next=${encodeURIComponent("/owner/")}`;
}
