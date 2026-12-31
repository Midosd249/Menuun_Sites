import { createClient } from "@supabase/supabase-js";
import { requireSupabasePublicConfig } from "./config";

/**
 * Anonymous, cookie-free Supabase client for public salon reads.
 *
 * Public pages must never depend on (or leak) a visitor's session:
 * no cookies are read, no auth state is persisted or refreshed, and
 * row-level security sees exactly the `anon` role — the same role an
 * unauthenticated visitor had before. This is also what makes the
 * reads safe to wrap in `unstable_cache`: nothing user-specific can
 * enter the cached payload. Member-only checks (template preview,
 * studio) keep using the cookie-bound server client.
 */
export function createSupabasePublicClient() {
  const { url, publishableKey } = requireSupabasePublicConfig();
  return createClient(url, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
