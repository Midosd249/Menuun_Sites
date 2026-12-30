import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// H3: scheduled push dispatch (Vercel Cron, free Hobby plan = once a
// day; see vercel.json). Before this, push only moved when the
// booker's browser pinged after booking or the studio was open
// polling. The daily cron is a safety net: queued notifications and
// due reminders are dispatched at least daily even if nobody opens
// anything. It is NOT minute-level — the honest promise stays:
// booking alerts dispatch immediately from the booker's ping, the
// studio polls every minute while open, and this cron sweeps daily.
// Vercel sends Authorization: Bearer $CRON_SECRET when configured;
// without CRON_SECRET set in the project env this route refuses.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  const presented = request.headers.get("authorization") || "";
  const expected = secret ? `Bearer ${secret}` : "";
  const authorized = (secret?.length ?? 0) >= 16
    && presented.length === expected.length
    && timingSafeEqual(Buffer.from(presented), Buffer.from(expected));
  if (!authorized) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const db = await createSupabaseServerClient();
  const { data: salons, error } = await db
    .from("salons").select("slug")
    .eq("is_active", true).eq("is_published", true)
    .limit(200);
  if (error || !salons) {
    return NextResponse.json({ ok: false }, { status: 200 });
  }
  const origin = request.nextUrl.origin;
  let dispatched = 0;
  for (const salon of salons as { slug: string }[]) {
    try {
      const res = await fetch(`${origin}/api/push/dispatch`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug: salon.slug }),
      });
      if (res.ok) dispatched += 1;
    } catch { /* one salon must not stop the sweep */ }
  }
  // Unified response: no per-salon activity counts leak anywhere.
  return NextResponse.json({ ok: true, salons: dispatched });
}
