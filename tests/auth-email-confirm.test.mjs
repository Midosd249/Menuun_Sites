import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  RESEND_COOLDOWN_SECONDS,
  buildSignupMetadata,
  classifyAuthError,
  confirmationRedirectUrl,
  cooldownRemaining,
  isPlausiblePhone,
  normalizePhone,
  requestConfirmationResend,
  resolveAuthCallback,
} from "../lib/auth/email-confirm.mjs";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const okAuth = {
  exchangeCode: async () => ({ error: null }),
  verifyOtp: async () => ({ error: null }),
};
const failingAuth = {
  exchangeCode: async () => ({ error: new Error("invalid grant") }),
  verifyOtp: async () => ({ error: new Error("Token has expired or is invalid") }),
};
const url = (qs) => new URL(`https://salon.menuun.com/auth/callback?${qs}`);

// --- callback: token_hash + type (verifyOtp) -------------------------------

test("callback verifies token_hash signup and lands on /auth/confirmed success", async () => {
  let seen;
  const dest = await resolveAuthCallback(url("token_hash=abc123&type=signup&next=%2Fowner%2F"), {
    ...okAuth,
    verifyOtp: async (args) => { seen = args; return { error: null }; },
  });
  assert.deepEqual(seen, { token_hash: "abc123", type: "signup" });
  assert.match(dest, /^\/auth\/confirmed\/\?status=success&flow=signup&next=%2Fowner%2F$/);
});

test("callback sends expired/used token_hash to the expired page with resend", async () => {
  const dest = await resolveAuthCallback(url("token_hash=old&type=signup"), failingAuth);
  assert.match(dest, /status=expired/);
});

test("callback recovery token_hash continues to next; failure offers recovery flow", async () => {
  const good = await resolveAuthCallback(url("token_hash=abc&type=recovery&next=%2Freset-password"), okAuth);
  assert.equal(good, "/reset-password");
  const bad = await resolveAuthCallback(url("token_hash=old&type=recovery&next=%2Freset-password"), failingAuth);
  assert.match(bad, /status=expired&flow=recovery/);
});

test("callback rejects unknown otp types without calling verifyOtp", async () => {
  let called = false;
  const dest = await resolveAuthCallback(url("token_hash=abc&type=admin"), {
    ...okAuth,
    verifyOtp: async () => { called = true; return { error: null }; },
  });
  assert.equal(called, false);
  assert.match(dest, /status=invalid/);
});

// --- callback: PKCE code ---------------------------------------------------

test("callback exchanges code; signup flow shows confirmed page, recovery goes to reset", async () => {
  const signup = await resolveAuthCallback(url("code=pkce1&flow=signup&next=%2Fowner%2F"), okAuth);
  assert.match(signup, /^\/auth\/confirmed\/\?status=success/);
  const recovery = await resolveAuthCallback(url("code=pkce2&flow=recovery&next=%2Freset-password"), okAuth);
  assert.equal(recovery, "/reset-password");
});

test("callback failed code exchange lands on expired page, not a silent home redirect", async () => {
  const dest = await resolveAuthCallback(url("code=stale&flow=signup&next=%2Fowner%2F"), failingAuth);
  assert.match(dest, /^\/auth\/confirmed\/\?status=expired/);
});

// --- callback: provider errors + missing params ----------------------------

test("callback maps otp_expired provider error to expired, others to invalid", async () => {
  const expired = await resolveAuthCallback(
    url("error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired"),
    okAuth,
  );
  assert.match(expired, /status=expired/);
  assert.doesNotMatch(expired, /access_denied|Email/); // provider text never reflected
  const other = await resolveAuthCallback(url("error=access_denied"), okAuth);
  assert.match(other, /status=invalid/);
});

test("callback with no code/token/error is invalid, never home", async () => {
  const dest = await resolveAuthCallback(url(""), okAuth);
  assert.match(dest, /^\/auth\/confirmed\/\?status=invalid/);
});

// --- callback: open-redirect safety ----------------------------------------

test("callback next can never leave the origin", async () => {
  for (const evil of ["https://evil.example/phish", "//evil.example", "/\\evil.example", "javascript:alert(1)"]) {
    const dest = await resolveAuthCallback(
      url(`code=pkce&flow=recovery&next=${encodeURIComponent(evil)}`),
      okAuth,
    );
    assert.equal(dest, "/owner/", `next=${evil}`);
    const signup = await resolveAuthCallback(
      url(`token_hash=abc&type=signup&next=${encodeURIComponent(evil)}`),
      okAuth,
    );
    assert.match(signup, /next=%2Fowner%2F$/, `next=${evil}`);
  }
});

// --- resend ----------------------------------------------------------------

test("resend calls supabase resend type=signup with the callback redirect", async () => {
  let seen;
  const result = await requestConfirmationResend(
    { resend: async (args) => { seen = args; return { error: null }; } },
    " owner@salon.example ",
    confirmationRedirectUrl("https://salon.menuun.com"),
  );
  assert.deepEqual(result, { ok: true });
  assert.equal(seen.type, "signup");
  assert.equal(seen.email, "owner@salon.example");
  assert.equal(
    seen.options.emailRedirectTo,
    "https://salon.menuun.com/auth/callback?flow=signup&next=%2Fowner%2F",
  );
});

test("resend stays generic for unknown/already-confirmed accounts (no enumeration)", async () => {
  for (const message of ["User not found", "Email already confirmed", "something odd"]) {
    const result = await requestConfirmationResend(
      { resend: async () => ({ error: new Error(message) }) },
      "a@b.example",
      "https://salon.menuun.com/auth/callback",
    );
    assert.deepEqual(result, { ok: true }, message);
  }
});

test("resend surfaces only rate-limit and malformed email", async () => {
  const limited = await requestConfirmationResend(
    { resend: async () => ({ error: Object.assign(new Error("rate"), { code: "over_email_send_rate_limit" }) }) },
    "a@b.example",
    "x",
  );
  assert.deepEqual(limited, { ok: false, reason: "rate_limited" });
  let called = false;
  const malformed = await requestConfirmationResend(
    { resend: async () => { called = true; return { error: null }; } },
    "not-an-email",
    "x",
  );
  assert.deepEqual(malformed, { ok: false, reason: "invalid_email" });
  assert.equal(called, false);
});

test("resend cooldown is 60 seconds and counts down to zero", () => {
  assert.equal(RESEND_COOLDOWN_SECONDS, 60);
  assert.equal(cooldownRemaining(1_000_000, 1_000_000), 60);
  assert.equal(cooldownRemaining(1_000_000, 1_030_000), 30);
  assert.equal(cooldownRemaining(1_000_000, 1_060_000), 0);
  assert.equal(cooldownRemaining(1_000_000, 1_600_000), 0);
  assert.equal(cooldownRemaining(0, 1_000_000), 0);
});

// --- signup metadata + phone ----------------------------------------------

test("signup metadata stores full_name and normalized optional phone", () => {
  assert.deepEqual(
    buildSignupMetadata({ fullName: "  أحمد محمد ", phone: "+966 55-123 4567" }),
    { full_name: "أحمد محمد", phone: "+966551234567" },
  );
  assert.deepEqual(buildSignupMetadata({ fullName: "Sara", phone: "" }), { full_name: "Sara" });
  assert.deepEqual(buildSignupMetadata({ fullName: "Sara" }), { full_name: "Sara" });
  assert.equal(normalizePhone("٠٥٥١٢٣٤٥٦٧"), "0551234567"); // Arabic-Indic digits
  assert.equal(isPlausiblePhone(""), true); // optional
  assert.equal(isPlausiblePhone("0551234567"), true);
  assert.equal(isPlausiblePhone("123"), false);
});

// --- error classification --------------------------------------------------

test("classifyAuthError prefers stable codes and detects email_not_confirmed", () => {
  assert.equal(classifyAuthError({ code: "email_not_confirmed", message: "x" }), "email_not_confirmed");
  assert.equal(classifyAuthError(new Error("Email not confirmed")), "email_not_confirmed");
  assert.equal(classifyAuthError({ code: "user_already_exists" }), "already_registered");
  assert.equal(classifyAuthError({ code: "over_email_send_rate_limit" }), "rate_limited");
  assert.equal(classifyAuthError({ code: "weak_password" }), "weak_password");
  assert.equal(classifyAuthError(new Error("Invalid login credentials")), "invalid_credentials");
  assert.equal(classifyAuthError(new Error("boom")), "unknown");
});

// --- source contracts ------------------------------------------------------

test("signup collects owner name + optional phone, no account enumeration copy", async () => {
  const form = await read("../app/signup/signup-form.tsx");
  assert.match(form, /buildSignupMetadata\(\{ fullName, phone \}\)/);
  assert.match(form, /confirmationRedirectUrl\(window\.location\.origin\)/);
  assert.match(form, /أرسلنا رابط التأكيد إلى بريدك/);
  assert.match(form, /معالج التفعيل/);
  assert.match(form, /ResendConfirmation/);
  assert.doesNotMatch(form, /يوجد حساب بهذا البريد|already uses this email|إذا كان التسجيل متاحاً/);
});

test("login offers resend on email_not_confirmed; callback wires both flows", async () => {
  const login = await read("../app/login/login-form.tsx");
  assert.match(login, /email_not_confirmed/);
  assert.match(login, /ResendConfirmation/);
  const callback = await read("../app/auth/callback/route.ts");
  assert.match(callback, /resolveAuthCallback/);
  assert.match(callback, /exchangeCodeForSession/);
  assert.match(callback, /verifyOtp/);
  const forgot = await read("../app/forgot-password/forgot-password-form.tsx");
  assert.match(forgot, /flow=recovery/);
});

test("email templates are RTL Menuun-branded and use ConfirmationURL", async () => {
  for (const name of ["confirmation", "recovery", "email-change"]) {
    const html = await read(`../docs/auth-email-templates/${name}.html`);
    assert.match(html, /dir="rtl"/, name);
    assert.match(html, /\{\{ \.ConfirmationURL \}\}/, name);
    assert.match(html, /#183d31/, name); // pine
    assert.match(html, /#f7f6f1/, name); // ivory
    assert.match(html, /#e8762d/, name); // orange dot
    assert.match(html, /salon\.menuun\.com/, name);
    assert.doesNotMatch(html, /re_[A-Za-z0-9]|service_role|api[_-]?key/i, name);
  }
});
