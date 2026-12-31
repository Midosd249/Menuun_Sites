import { timingSafeEqual } from "node:crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabasePublicClient } from "@/lib/supabase/public";

// Cache invalidation for the public salon page (data cache tags
// `salon:<slug>`, see app/s/[slug]/page.tsx).
//
// Two authorized callers, nobody else:
// 1. The studio, after a save: the request carries the member's
//    session cookie and membership of that salon is re-verified
//    server-side (never trust a client-supplied salon id/slug alone).
//    The target may be the salon id, the current slug, or a previous
//    slug: a previous slug is resolved through salon_slug_redirects
//    and only invalidated once it is verified to belong to a salon
//    the caller is an active member of. Every verified invalidation
//    busts the current slug AND all of the salon's retired slugs, so
//    a slug change can never leave the old link serving cached
//    content (or a cached 404 on the new link).
// 2. An optional Supabase Database Webhook on the `salons` table
//    (and, if desired, services/barbers/business_hours/media_assets)
//    sending header `x-revalidate-secret: <SALON_REVALIDATE_SECRET>`
//    with the standard webhook JSON body; slugs are taken from
//    `slug`/`previousSlug`, `record.slug` and `old_record.slug`
//    (both, so a rename busts old and new), or resolved from
//    `record.salon_id` for child tables. Set the secret in Vercel env
//    and in the webhook headers; without the env var this path is off.
//
// Anonymous or non-member requests get 401/403 and invalidate nothing.
// The response lists every slug actually invalidated (`slugs`) so
// callers that must not claim success early (unpublish, slug change)
// can verify coverage before reporting success.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Same shape the database enforces on salons.slug / old_slug.
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function secretMatches(provided: string | null): boolean {
  const expected = process.env.SALON_REVALIDATE_SECRET;
  if (!expected || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function validSlug(value: unknown): string | null {
  return typeof value === "string" && SLUG_RE.test(value) ? value : null;
}

function invalidate(slugs: Iterable<string>): string[] {
  const unique = [...new Set([...slugs].filter((s) => SLUG_RE.test(s)))];
  for (const slug of unique) {
    revalidateTag("salon:" + slug);
    revalidatePath("/s/" + slug);
  }
  if (unique.length) revalidatePath("/sitemap.xml");
  return unique;
}

export async function POST(request: Request) {
  let body: Record<string, any> = {};
  try {
    body = (await request.json()) as Record<string, any>;
  } catch {
    return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const slug = validSlug(body.slug) || validSlug(body.record?.slug);
  const previousSlug =
    validSlug(body.previousSlug) ||
    validSlug(body.oldSlug) ||
    validSlug(body.old_record?.slug);
  const rawSalonId =
    (typeof body.salonId === "string" && body.salonId) ||
    (typeof body.record?.salon_id === "string" && body.record.salon_id) ||
    (typeof body.record?.id === "string" && body.record.id) ||
    (typeof body.old_record?.salon_id === "string" && body.old_record.salon_id) ||
    null;
  const salonId = rawSalonId && UUID_RE.test(rawSalonId) ? rawSalonId : null;
  if (!slug && !previousSlug && !salonId) {
    return Response.json({ ok: false, error: "missing_slug" }, { status: 400 });
  }

  if (secretMatches(request.headers.get("x-revalidate-secret"))) {
    const slugs = new Set<string>();
    if (slug) slugs.add(slug);
    if (previousSlug) slugs.add(previousSlug);
    if (salonId) {
      // Resolve the current slug and every retired slug anonymously
      // (RLS exposes both only for published salons; the slugs named
      // in the webhook body above are busted regardless, which is
      // what covers an unpublish/rename of a now-unpublished salon).
      const pub = createSupabasePublicClient();
      const [{ data: salonRow }, { data: redirectRows }] = await Promise.all([
        pub.from("salons").select("slug").eq("id", salonId).maybeSingle(),
        pub.from("salon_slug_redirects").select("old_slug").eq("salon_id", salonId).limit(20),
      ]);
      const current = validSlug(salonRow?.slug);
      if (current) slugs.add(current);
      for (const row of redirectRows || []) {
        const old = validSlug((row as { old_slug?: unknown }).old_slug);
        if (old) slugs.add(old);
      }
    }
    if (!slugs.size) return Response.json({ ok: false, error: "unknown_salon" }, { status: 404 });
    const done = invalidate(slugs);
    return Response.json({ ok: true, slug: slug || done[0], slugs: done });
  }

  // Studio path: verified session + active membership of this salon.
  const db = await createSupabaseServerClient();
  const { data: authData, error: authError } = await db.auth.getClaims();
  const userId =
    !authError && typeof authData?.claims?.sub === "string" ? authData.claims.sub : null;
  if (!userId) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });

  // Resolve the salon by id, current slug, or a previous slug via
  // salon_slug_redirects (RLS: members always see their own rows).
  let salon: { id: string; slug: string } | null = null;
  if (salonId || slug) {
    let salonQuery = db.from("salons").select("id,slug");
    salonQuery = salonId ? salonQuery.eq("id", salonId) : salonQuery.eq("slug", slug as string);
    const { data } = await salonQuery.maybeSingle();
    salon = data && typeof data.slug === "string" ? data : null;
  }
  if (!salon && (previousSlug || slug)) {
    const oldSlug = previousSlug || (slug as string);
    const { data: redirectRow } = await db
      .from("salon_slug_redirects")
      .select("salon_id")
      .eq("old_slug", oldSlug)
      .maybeSingle();
    if (redirectRow?.salon_id) {
      const { data } = await db
        .from("salons")
        .select("id,slug")
        .eq("id", redirectRow.salon_id)
        .maybeSingle();
      salon = data && typeof data.slug === "string" ? data : null;
    }
  }
  if (!salon?.id || !SLUG_RE.test(salon.slug)) {
    return Response.json({ ok: false, error: "unknown_salon" }, { status: 404 });
  }
  const { data: membership } = await db
    .from("salon_members")
    .select("salon_id")
    .eq("salon_id", salon.id)
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();
  if (!membership) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });

  // Membership proven: bust the current slug plus every retired slug
  // verified to belong to this salon. A client-supplied previousSlug
  // is only honoured through that verified redirect set, never on
  // trust, so a member cannot bust another salon's cache.
  const { data: redirectRows } = await db
    .from("salon_slug_redirects")
    .select("old_slug")
    .eq("salon_id", salon.id)
    .limit(20);
  const slugs = new Set<string>([salon.slug]);
  for (const row of redirectRows || []) {
    const old = validSlug((row as { old_slug?: unknown }).old_slug);
    if (old) slugs.add(old);
  }
  if (previousSlug && !slugs.has(previousSlug)) {
    // The caller asked to bust a previous slug that is not a retired
    // slug of their salon: refuse rather than claim coverage we did
    // not perform.
    return Response.json({ ok: false, error: "unknown_previous_slug" }, { status: 404 });
  }
  const done = invalidate(slugs);
  return Response.json({ ok: true, slug: salon.slug, slugs: done });
}
