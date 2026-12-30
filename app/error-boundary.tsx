"use client";
// Shared Arabic error boundary (H5): never a white screen. Logs to the
// internal error log (log_app_error) best-effort when signed in —
// message/code only, never secrets, tokens or phone numbers.
import { useEffect } from "react";

export default function ErrorBoundary({
  error, reset, source,
}: { error: Error & { digest?: string }; reset: () => void; source: string }) {
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { createSupabaseBrowserClient } = await import("@/lib/supabase/client");
        const db = createSupabaseBrowserClient();
        const { data } = await db.auth.getSession();
        if (cancelled || !data.session) return;
        // Attach to the active salon when known so the studio error
        // log can actually show it; the RPC re-checks membership.
        let salonId: string | null = null;
        try {
          const stored = sessionStorage.getItem("menuun-owner-selected-salon");
          if (stored && /^[0-9a-f-]{36}$/i.test(stored)) salonId = stored;
        } catch { /* storage unavailable */ }
        // Never persist bearer tokens from /booking/<token> or
        // /review/<token> paths into the error log.
        const safePath = window.location.pathname
          .replace(/\/(booking|review)\/[^/]+/g, "/$1/[token]");
        await db.rpc("log_app_error", {
          p_salon_id: salonId,
          p_source: source,
          p_code: error.digest || "RENDER_ERROR",
          p_message: String(error.message || "render error").slice(0, 500),
          p_context: { path: safePath },
        });
      } catch { /* logging must never break the boundary */ }
    })();
    return () => { cancelled = true; };
  }, [error, source]);

  return (
    <main dir="rtl" lang="ar" style={{
      minHeight: "60dvh", display: "grid", placeItems: "center",
      padding: 24, textAlign: "center", fontFamily: "inherit",
    }}>
      <div>
        <p aria-hidden="true" style={{ fontSize: 40, margin: 0 }}>✳</p>
        <h1 style={{ fontSize: 24 }}>حدث خطأ غير متوقع</h1>
        <p style={{ maxWidth: 420, margin: "8px auto 20px", lineHeight: 1.8 }}>
          لم تُفقد بياناتك. أعد المحاولة، وإن تكرر الخطأ أخبرنا بما كنت تفعله
          {error.digest ? <> ورمز الخطأ <code dir="ltr">{error.digest}</code></> : null}.
        </p>
        <button type="button" onClick={reset} style={{
          padding: "12px 28px", borderRadius: 999, border: "none",
          background: "#173f35", color: "#fff", fontSize: 16, cursor: "pointer",
          minHeight: 48,
        }}>إعادة المحاولة</button>
      </div>
    </main>
  );
}
