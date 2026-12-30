// Slugs that must never be claimed by a salon: platform routes, brand and
// trust-sensitive names. The batch-1 migration enforces the same list in the
// database (create_salon_with_owner); keep both in sync — a test checks it.
export const RESERVED_SLUGS = [
  "admin", "api", "app", "assets", "atelier", "auth", "billing", "blog",
  "book", "booking", "contact", "dashboard", "forgot-password", "help",
  "login", "menuun", "oasis", "owner", "platform-admin", "pricing",
  "privacy", "public", "register", "reset-password", "rose", "s", "salon",
  "salons", "settings", "signup", "site", "static", "support", "templates",
  "terms", "www",
];

export const MAX_SALONS_PER_ACCOUNT = 3;

const reserved = new Set(RESERVED_SLUGS);

export function isReservedSlug(slug) {
  return typeof slug === "string" && reserved.has(slug.trim().toLowerCase());
}
