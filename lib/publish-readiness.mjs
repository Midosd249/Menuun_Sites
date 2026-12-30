import { isReservedSlug } from "./reserved-slugs.mjs";

// Deterministic publish gate shared by the studio UI. The batch-1 migration
// enforces the same blockers inside publish_salon_site, so bypassing the UI
// cannot publish an empty salon.
export function evaluatePublishReadiness({ salon, services = [], team = [], hours = [] }) {
  const blockers = [];
  const warnings = [];

  if (salon && salon.is_active === false) blockers.push("inactive");
  if (!salon || typeof salon.name_ar !== "string" || salon.name_ar.trim().length < 2) blockers.push("name");
  if (!salon || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(salon.slug || "") || isReservedSlug(salon.slug)) blockers.push("slug");
  if (!services.some((s) => s && s.is_active)) blockers.push("service");
  if (!team.some((member) => member && member.is_active)) blockers.push("team");
  if (!hours.some((h) => h && !h.is_closed && h.opens_at && h.closes_at && h.closes_at > h.opens_at)) blockers.push("hours");

  if (salon && !salon.phone && !salon.whatsapp) warnings.push("contact");
  if (salon && !salon.address_ar && !salon.city) warnings.push("location");
  if (salon && !salon.logo_url) warnings.push("logo");

  return { canPublish: blockers.length === 0, blockers, warnings };
}
