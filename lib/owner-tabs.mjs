// Studio deep-link state: /owner/?tab=services&section=featured&edit=<id>
//
// parseOwnerTab accepts whatever the caller has at hand — a query string
// (with or without "?"), a URLSearchParams, or a plain searchParams object
// as Next.js passes it ({ tab: "services" } or { tab: ["services"] }) — and
// returns only values that are valid for the caller's role. Anything
// unknown, malformed or forbidden collapses to a safe default instead of
// being trusted: an unknown tab becomes "overview", and a tab the role may
// not open (see lib/roles.mjs visibleTabs) also becomes "overview" with its
// section/filter dropped. This is navigation hygiene only; the database
// still enforces every permission.

import { OWNER_TABS, visibleTabs } from "./roles.mjs";

// Valid sub-sections per tab. A section that does not belong to the parsed
// tab is dropped (null), never carried across tabs.
export const OWNER_TAB_SECTIONS = {
  overview: ["summary", "publish", "revenue", "notifications"],
  appointments: ["list", "queue", "clients"],
  services: ["list", "featured"],
  team: ["profiles", "schedule", "members", "invitations"],
  growth: ["loyalty", "reviews", "reports", "commissions"],
  settings: ["profile", "hours", "media", "links", "policies", "slug"],
};

// Appointment list filters: "all" plus every appointment status, plus the
// derived "expired" view (pending past its 24h hold). Only meaningful on
// the appointments tab; dropped elsewhere.
export const APPOINTMENT_FILTERS = [
  "all",
  "pending",
  "confirmed",
  "reschedule_requested",
  "completed",
  "cancelled",
  "no_show",
  "expired",
];

const ID_TOKEN = /^[A-Za-z0-9_-]{1,64}$/;

function firstValue(value) {
  if (Array.isArray(value)) return value.length ? firstValue(value[0]) : null;
  return typeof value === "string" ? value : null;
}

function toParams(input) {
  if (!input) return {};
  if (typeof input === "string") {
    const query = input.includes("?")
      ? input.slice(input.indexOf("?") + 1)
      : input;
    return Object.fromEntries(new URLSearchParams(query));
  }
  if (typeof URLSearchParams !== "undefined" && input instanceof URLSearchParams) {
    return Object.fromEntries(input);
  }
  if (typeof input === "object") return input;
  return {};
}

function validToken(value) {
  const token = firstValue(value);
  return token && ID_TOKEN.test(token) ? token : null;
}

// Parse deep-link state for a role. When role is omitted/null the tab is
// validated against the full tab list only (callers that know the role
// should always pass it, so forbidden tabs collapse to "overview").
export function parseOwnerTab(input, role = null) {
  const params = toParams(input);
  const requested = firstValue(params.tab);
  let tab = OWNER_TABS.includes(requested) ? requested : "overview";
  if (role != null && !visibleTabs(role).includes(tab)) {
    tab = "overview";
  }

  const section = firstValue(params.section);
  const filter = firstValue(params.filter);
  return {
    tab,
    section: OWNER_TAB_SECTIONS[tab].includes(section) ? section : null,
    filter:
      tab === "appointments" && APPOINTMENT_FILTERS.includes(filter)
        ? filter
        : null,
    edit: validToken(params.edit),
    focus: validToken(params.focus),
  };
}

// Build a studio deep link. Invalid tab/section/filter/edit/focus values
// are dropped the same way parseOwnerTab drops them, so hrefs produced
// here always round-trip. A bare overview links to "/owner/" with no query.
export function ownerTabHref(tab, params = {}) {
  const parsed = parseOwnerTab({ ...params, tab });
  const query = new URLSearchParams();
  const isBareOverview =
    parsed.tab === "overview" &&
    !parsed.section &&
    !parsed.filter &&
    !parsed.edit &&
    !parsed.focus;
  if (isBareOverview) return "/owner/";
  query.set("tab", parsed.tab);
  if (parsed.section) query.set("section", parsed.section);
  if (parsed.filter) query.set("filter", parsed.filter);
  if (parsed.edit) query.set("edit", parsed.edit);
  if (parsed.focus) query.set("focus", parsed.focus);
  return `/owner/?${query.toString()}`;
}
