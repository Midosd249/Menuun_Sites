import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { validatePushSubscription } from "@/lib/push.mjs";
import { pushConfigured, sendWebPush } from "@/lib/push-server.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// New-subscriber / support-request alerts for the platform owner:
// Web Push to his registered devices + email via Resend when
// RESEND_API_KEY is configured in the hosting env (same sending-only
// key family as auth email; absent key = email honestly skipped, the
// event stays in the panel). Pinged by signup, support request, and
// the admin panel poll. Server-secret RPCs gate all data; the
// response reveals nothing.
const ok = () => NextResponse.json({ ok: true },
  { headers: { "Cache-Control": "no-store" } });

const COPY: Record<string, { ar: string; en: string }> = {
  account_created: { ar: "مشترك جديد سجّل في Menuun للصالونات", en: "New Menuun Salons signup" },
  salon_created: { ar: "صالون جديد أُنشئ في Menuun", en: "New salon created on Menuun" },
  support_requested: { ar: "طلب دعم جديد بتصريح مؤقت", en: "New support request" },
  trial_ending: { ar: "تجربة عميل تنتهي خلال 3 أيام", en: "A customer trial ends within 3 days" },
  trial_expired: { ar: "انتهت تجربة عميل", en: "A customer trial has expired" },
};

// Honest alert-channel status for the admin panel (no secrets).
export async function GET() {
  return NextResponse.json({
    ok: true,
    push_configured: pushConfigured(),
    email_configured: !!process.env.RESEND_API_KEY?.trim(),
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST() {
  const secret = process.env.MENUUN_SERVER_SECRET?.trim();
  if (!secret) return ok();
  try {
    const db = await createSupabaseServerClient();
    const { data, error } = await db.rpc("claim_admin_alerts", {
      p_server_secret: secret,
    });
    if (error || !data || typeof data !== "object") return ok();
    const claim = data as {
      admin_email?: string | null;
      subscriptions?: { endpoint: string; p256dh: string; auth: string; locale?: string }[];
      events?: { id: string; kind: string; payload?: Record<string, unknown> }[];
    };
    const events = claim.events || [];
    if (!events.length) return ok();
    const ids = events.map((e) => e.id);

    // Push (lock-screen safe: no client email/phone in payload).
    if (pushConfigured() && (claim.subscriptions || []).length) {
      for (const event of events) {
        const name = typeof event.payload?.salon_name === "string"
          ? event.payload.salon_name : "";
        for (const sub of claim.subscriptions || []) {
          const valid = validatePushSubscription({
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          });
          if (!valid) continue;
          const ar = sub.locale !== "en";
          await sendWebPush(
            { endpoint: valid.endpoint, p256dh: valid.p256dh, auth: valid.auth },
            {
              kind: "platform_alert",
              title: (COPY[event.kind] || COPY.account_created)[ar ? "ar" : "en"],
              body: name
                ? (ar ? `${name} — افتح لوحة الإدارة للتفاصيل والتواصل.`
                      : `${name} — open the admin panel for details.`)
                : (ar ? "افتح لوحة الإدارة للتفاصيل والتواصل."
                      : "Open the admin panel for details."),
              url: "/admin",
              tag: `menuun-admin-${event.id}`,
            },
          ).catch(() => null);
        }
      }
      await db.rpc("complete_admin_alerts", {
        p_server_secret: secret, p_event_ids: ids, p_channel: "push",
      });
    }

    // Email via Resend API when configured.
    const resendKey = process.env.RESEND_API_KEY?.trim();
    if (resendKey && claim.admin_email) {
      const lines = events.map((e) => {
        const p = e.payload || {};
        return `• ${COPY[e.kind]?.ar || e.kind}: ${p.salon_name || p.name || ""} ${p.email || ""} ${p.phone || ""}`.trim();
      });
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: "Menuun للصالونات <noreply@mail.menuun.com>",
          to: [claim.admin_email],
          subject: "تنبيه Menuun: مشترك/طلب جديد",
          text: `${lines.join("\n")}\n\nلوحة الإدارة: https://salon.menuun.com/admin`,
        }),
      }).catch(() => null);
      if (res?.ok) {
        await db.rpc("complete_admin_alerts", {
          p_server_secret: secret, p_event_ids: ids, p_channel: "email",
        });
      }
    }
    return ok();
  } catch {
    return ok();
  }
}
