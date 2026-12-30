// Featured ("المختارة") services: up to MAX_FEATURED services pinned to the
// top of the public salon page in owner-chosen order.
//
// Pure helpers shared by the studio UI and tests. The batch-2 migration
// enforces the same cap server-side (salon_featured_services position 1..6
// plus the set_featured_services RPC), so these functions only need to keep
// the UI honest, never to be the security boundary.

export const MAX_FEATURED = 6;

function sanitizeIds(ids) {
  if (!Array.isArray(ids)) return [];
  const seen = new Set();
  const clean = [];
  for (const id of ids) {
    if (typeof id !== "string" || id === "" || seen.has(id)) continue;
    seen.add(id);
    clean.push(id);
    if (clean.length >= MAX_FEATURED) break;
  }
  return clean;
}

// Toggle one service in/out of the featured list.
// Returns { ids, error } where error is null on success, "FEATURED_LIMIT"
// when adding beyond MAX_FEATURED (ids returned unchanged), or
// "INVALID_SERVICE_ID" for a non-string/empty id. Input is never mutated.
export function toggleFeatured(ids, id) {
  const current = sanitizeIds(ids);
  if (typeof id !== "string" || id === "") {
    return { ids: current, error: "INVALID_SERVICE_ID" };
  }
  if (current.includes(id)) {
    return { ids: current.filter((x) => x !== id), error: null };
  }
  if (current.length >= MAX_FEATURED) {
    return { ids: current, error: "FEATURED_LIMIT" };
  }
  return { ids: [...current, id], error: null };
}

// Move one featured service one step up (-1 / "up") or down (1 / "down").
// Returns the next id list; moving past either edge, an unknown id, or an
// unknown direction returns the (sanitized) list unchanged.
export function moveFeatured(ids, id, direction) {
  const current = sanitizeIds(ids);
  const step =
    direction === -1 || direction === "up"
      ? -1
      : direction === 1 || direction === "down"
        ? 1
        : 0;
  const index = current.indexOf(id);
  const target = index + step;
  if (step === 0 || index < 0 || target < 0 || target >= current.length) {
    return current;
  }
  const next = [...current];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

// Resolve the featured services to display, in featured order. Only active
// services are returned (a featured service that was deactivated disappears
// instead of rendering a dead card). When no usable featured selection
// exists — empty ids, or every id unknown/inactive — this falls back to the
// first MAX_FEATURED active services in sort_order (input order breaks
// ties), so the public page always has a sensible top section.
export function orderFeatured(services, ids) {
  const list = Array.isArray(services)
    ? services.filter((s) => s && typeof s.id === "string")
    : [];
  const activeById = new Map(
    list.filter((s) => s.is_active).map((s) => [s.id, s]),
  );
  const picked = sanitizeIds(ids)
    .map((id) => activeById.get(id))
    .filter(Boolean);
  if (picked.length > 0) return picked.slice(0, MAX_FEATURED);
  return list
    .filter((s) => s.is_active)
    .map((service, index) => ({ service, index }))
    .sort((a, b) => {
      const orderA =
        typeof a.service.sort_order === "number" ? a.service.sort_order : 0;
      const orderB =
        typeof b.service.sort_order === "number" ? b.service.sort_order : 0;
      return orderA - orderB || a.index - b.index;
    })
    .slice(0, MAX_FEATURED)
    .map(({ service }) => service);
}
