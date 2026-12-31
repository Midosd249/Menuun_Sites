import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { buildPushPayload, validatePushSubscription } from "@/lib/push.mjs";
import { pushConfigured, sendWebPush } from "@/lib/push-server.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Dispatch queued Web Push notifications for ONE salon.
//
// Who pings this: the booker's/canceller's browser right after the event
// (so push lands while the studio is closed) and the studio itself on a
// poll (reminder-due). The claim/complete RPCs are SERVER-ONLY: they
// require MENUUN_SERVER_SECRET, which only this route holds — anon
// PostgREST callers get 42501 and learn nothing. Subscription
// endpoints/keys are consumed here and NEVER returned to the caller.
type ClaimedSubscription = {
  id: string; endpoint: string; p256dh: string; auth: string; locale?: string;
};
type ClaimedRow = {
  outbox_id: string; kind: string;
  salon_name_ar?: string | null; salon_name_en?: string | null;
  subscriptions?: ClaimedSubscription[];
};

// M2: best-effort per-instance rate limit (the DB claim is the real
// gate; this stops anonymous flooding/enumeration cheaply) and a
// unified {ok:true} response that reveals nothing about salon
// activity (no configured/sent/rows counts).
const hits = new Map<string, number[]>();
function rateLimited(request: NextRequest, slug: string): boolean {
  const ip = (request.headers.get("x-forwarded-for") || "").split(",").pop()?.trim()
    || request.headers.get("x-real-ip") || "unknown";
  const key = `${slug}:${ip}`;
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > 30;
}
const ok = () => NextResponse.json({ ok: true },
  { headers: { "Cache-Control": "no-store" } });

function serverSecret() {
  return process.env.MENUUN_SERVER_SECRET?.trim() || null;
}

export async function POST(request: NextRequest) {
  let slug = "";
  try {
    const body = await request.json().catch(() => ({}));
    slug = typeof body?.slug === "string" ? body.slug.trim().toLowerCase() : "";
  } catch { slug = ""; }
  if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(slug) || rateLimited(request, slug)) {
    return ok();
  }
  const secret = serverSecret();
  if (!secret || !pushConfigured()) {
    return ok();
  }

  const db = await createSupabaseServerClient();
  const { data, error } = await db.rpc("claim_push_outbox", {
    p_salon_slug: slug, p_server_secret: secret,
  });
  if (error || !data || typeof data !== "object") {
    return ok();
  }
  const claim = data as { claim_token?: string | null; rows?: ClaimedRow[] };
  const rows = Array.isArray(claim.rows) ? claim.rows : [];
  if (!claim.claim_token || !rows.length) {
    return ok();
  }

  const results = [];
  let sent = 0;
  for (const row of rows) {
    const subscriptions = Array.isArray(row.subscriptions) ? row.subscriptions : [];
    const subResults = [];
    for (const sub of subscriptions) {
      // Per-subscription isolation: a poisoned endpoint/key fails alone
      // (and is reported gone so it is cleaned), never the whole batch.
      try {
        const valid = validatePushSubscription({
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        });
        if (!valid) {
          subResults.push({ id: sub.id, ok: false, gone: true });
          continue;
        }
        const payload = buildPushPayload({
          kind: row.kind,
          salonName: sub.locale === "en" ? row.salon_name_en : row.salon_name_ar,
          locale: sub.locale === "en" ? "en" : "ar",
          eventKey: row.outbox_id,
        });
        const outcome = await sendWebPush(
          { endpoint: valid.endpoint, p256dh: valid.p256dh, auth: valid.auth },
          payload,
        );
        if (outcome.ok) sent += 1;
        subResults.push({ id: sub.id, ok: outcome.ok, gone: outcome.gone });
      } catch {
        subResults.push({ id: sub.id, ok: false, gone: false });
      }
    }
    results.push({
      outbox_id: row.outbox_id,
      ok: subResults.every((result) => result.ok || result.gone),
      subscriptions: subResults,
    });
  }

  // Always complete the claim (even after failures above) and verify it;
  // one retry so rows are not left leased until expiry.
  let completed = 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { data: done, error: completeError } = await db.rpc(
      "complete_push_outbox",
      {
        p_claim_token: claim.claim_token,
        p_results: results,
        p_server_secret: secret,
      },
    );
    if (!completeError && typeof done === "number") {
      completed = done;
      break;
    }
  }
  return ok();
}
