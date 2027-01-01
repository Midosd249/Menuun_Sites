import { NextResponse, type NextRequest } from "next/server";
import { resolveAuthCallback } from "@/lib/auth/email-confirm.mjs";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Landing point for every Supabase auth email link:
//  - PKCE `code` ({{ .ConfirmationURL }} with emailRedirectTo)
//  - `token_hash` + `type` (verifyOtp, custom templates)
//  - provider `error` / `error_code` (expired or already-used links)
// Branching lives in lib/auth/email-confirm.mjs (unit tested); this
// handler only wires the real Supabase client and issues the redirect.
// Signup confirmations land on /auth/confirmed; recovery continues to
// the reset form. `next` is validated there — no open redirect.
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  try {
    const supabase = await createSupabaseServerClient();
    const destination = await resolveAuthCallback(url, {
      exchangeCode: (code) => supabase.auth.exchangeCodeForSession(code),
      verifyOtp: (args) =>
        supabase.auth.verifyOtp({
          token_hash: args.token_hash,
          type: args.type as
            | "signup"
            | "invite"
            | "magiclink"
            | "recovery"
            | "email_change"
            | "email",
        }),
    });
    return NextResponse.redirect(new URL(destination, request.url));
  } catch {
    const failure = new URL("/auth/confirmed/", request.url);
    failure.searchParams.set("status", "invalid");
    return NextResponse.redirect(failure);
  }
}
