/**
 * Cache invalidation for the public salon page.
 *
 * Called from the studio after a successful save so visitors see the
 * change immediately instead of waiting out the 300s/60s data-cache
 * windows. The endpoint re-verifies membership server-side and, when
 * a previousSlug is supplied (or resolvable from
 * salon_slug_redirects), invalidates the old slug's cache entries as
 * well as the current one.
 *
 * Two flavours:
 * - requestSalonRevalidate: fire-and-forget for ordinary content
 *   saves; a failure only means the cache expires on its own.
 * - requestSalonRevalidateVerified: awaited, resolves true only when
 *   the endpoint confirmed the invalidation. Publish/unpublish and
 *   slug changes use it so the studio never claims success before
 *   the public cache is actually busted — on false the caller shows
 *   an honest "may stay visible up to 5 minutes" warning.
 */
export type SalonRevalidateTarget = {
  slug?: string;
  salonId?: string;
  previousSlug?: string;
};

export async function requestSalonRevalidateVerified(
  target: SalonRevalidateTarget,
): Promise<boolean> {
  try {
    const response = await fetch("/api/revalidate-salon", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(target),
      keepalive: true,
    });
    if (!response.ok) return false;
    const payload = (await response.json().catch(() => null)) as
      | { ok?: unknown; slugs?: unknown }
      | null;
    if (!payload || payload.ok !== true) return false;
    // When the caller named a slug, the confirmation must cover it
    // (and the previous slug, when one was supplied).
    const slugs = Array.isArray(payload.slugs)
      ? payload.slugs.filter((s): s is string => typeof s === "string")
      : [];
    if (target.slug && !slugs.includes(target.slug)) return false;
    if (target.previousSlug && !slugs.includes(target.previousSlug)) return false;
    return true;
  } catch {
    return false;
  }
}

export function requestSalonRevalidate(target: SalonRevalidateTarget) {
  void requestSalonRevalidateVerified(target);
}
