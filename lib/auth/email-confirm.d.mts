export const RESEND_COOLDOWN_SECONDS: number;
export function cooldownRemaining(startedAtMs: number, nowMs: number): number;
export function normalizePhone(value: unknown): string;
export function isPlausiblePhone(value: unknown): boolean;
export function isValidRequiredPhone(value: unknown): boolean;
export function buildSignupMetadata(input?: { fullName?: string; phone?: string }): {
  full_name: string;
  phone?: string;
};
export type AuthErrorKind =
  | "email_not_confirmed"
  | "already_registered"
  | "rate_limited"
  | "weak_password"
  | "invalid_email"
  | "invalid_credentials"
  | "unknown";
export function classifyAuthError(error: unknown): AuthErrorKind;
export function resolveAuthCallback(
  url: URL,
  auth: {
    exchangeCode: (code: string) => Promise<{ error: unknown }>;
    verifyOtp: (args: { token_hash: string; type: string }) => Promise<{ error: unknown }>;
  },
): Promise<string>;
export function requestConfirmationResend(
  auth: {
    resend: (args: {
      type: "signup";
      email: string;
      options: { emailRedirectTo: string };
    }) => Promise<{ error: unknown }>;
  },
  email: string,
  emailRedirectTo: string,
): Promise<{ ok: true } | { ok: false; reason: "invalid_email" | "rate_limited" }>;
export function confirmationRedirectUrl(origin: string): string;
