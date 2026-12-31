// Group booking pure helpers (shared by booking form + manage UI).
// A group = one responsible person booking for 2..6 people; each
// person gets their own appointment child with one service.

export const GROUP_MIN = 2;
export const GROUP_MAX = 6;
export const GROUP_MODES = ["parallel", "sequential", "fastest"];

export function validateGroupInput(participants) {
  if (!Array.isArray(participants)) return "invalid";
  if (participants.length < GROUP_MIN || participants.length > GROUP_MAX) {
    return "size";
  }
  for (const person of participants) {
    if (!person || typeof person.service_id !== "string" || !person.service_id) {
      return "service";
    }
    if (person.label != null && String(person.label).trim().length > 60) {
      return "label";
    }
  }
  return null;
}

export function groupTotalPrice(participants, servicesById) {
  return participants.reduce((sum, person) => {
    const service = servicesById[person.service_id];
    return sum + (service ? Number(service.price_sar ?? 0) : 0);
  }, 0);
}

export function modeLabel(mode, locale) {
  const labels = {
    parallel: { ar: "معاً في نفس الوقت", en: "Together at the same time" },
    sequential: { ar: "واحداً بعد الآخر", en: "One after another" },
    fastest: { ar: "الأسرع لنا", en: "Fastest for us" },
  };
  return labels[mode]?.[locale === "en" ? "en" : "ar"] ?? mode;
}

export function modeUsedLabel(modeUsed, locale) {
  if (modeUsed === "parallel") {
    return locale === "en"
      ? "At the same time, different specialists"
      : "في نفس الوقت مع مختصين مختلفين";
  }
  if (modeUsed === "sequential") {
    return locale === "en"
      ? "One after another, same specialist"
      : "واحداً بعد الآخر مع نفس المختص";
  }
  return "";
}

/** Normalize a slots RPC payload into display rows. */
export function parseGroupSlots(payload) {
  const slots = Array.isArray(payload?.slots) ? payload.slots : [];
  return slots
    .filter((slot) => slot && slot.starts_at && slot.ends_at)
    .map((slot) => ({
      startsAt: slot.starts_at,
      endsAt: slot.ends_at,
      modeUsed: slot.mode_used ?? null,
      totalPrice: Number(slot.total_price_sar ?? 0),
      assignments: Array.isArray(slot.assignments) ? slot.assignments : [],
    }));
}

export function formatGroupTimeRange(startsAt, endsAt, locale, timeZone) {
  const fmt = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "ar-SA", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: timeZone || undefined,
  });
  return `${fmt.format(new Date(startsAt))} – ${fmt.format(new Date(endsAt))}`;
}

export function newIdempotencyKey() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `grp-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}
