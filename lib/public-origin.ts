// Single source of truth for every public URL: canonical, Open Graph,
// sitemap, robots, JSON-LD, salon links and QR codes.
// Default origin is the salons subdomain decided 2026-12-30; override with
// MENUUN_PUBLIC_ORIGIN (no code change) once the domain is attached.
export function getMenuunPublicOrigin(): string {
  const fallback = "https://salon.menuun.com";
  const configured = process.env.MENUUN_PUBLIC_ORIGIN?.trim();
  if (!configured) return fallback;
  try {
    const parsed = new URL(configured);
    if (parsed.protocol !== "https:" || parsed.pathname !== "/" || parsed.search || parsed.hash) return fallback;
    return parsed.origin;
  } catch {
    return fallback;
  }
}
