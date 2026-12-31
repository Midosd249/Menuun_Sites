// SSRF guard for server-rendered OG/icon images: the renderer must
// only ever fetch signed storage URLs from THIS project's Supabase
// host. A salon-controlled external logo_url is never fetched.
export function isAllowedOgImageUrl(url, supabaseUrl) {
  if (!url || !supabaseUrl) return false;
  let parsed, base;
  try {
    parsed = new URL(url);
    base = new URL(supabaseUrl);
  } catch {
    return false;
  }
  return parsed.protocol === "https:"
    && parsed.host === base.host
    && parsed.pathname.startsWith("/storage/v1/object/sign/");
}
