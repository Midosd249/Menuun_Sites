// Google Maps directions + safe coordinate extraction (zero budget).
//
// Directions use Google's official Maps URLs format (no API key):
//   https://www.google.com/maps/dir/?api=1&destination=<encoded>
// `origin` is deliberately OMITTED: per Google's documentation the route
// then starts from the most relevant starting location, such as the
// device location, when available — exactly "directions from where I am".
// Docs: https://developers.google.com/maps/documentation/urls/get-started

const NUM = "-?\\d{1,3}(?:\\.\\d+)?";
// Plain decimal only: "" / " " must not become 0 (Number("") === 0 put a
// salon on the equator), and hex/scientific/Infinity spellings are not
// coordinates an owner typed.
const DECIMAL = /^[+-]?\d+(?:\.\d+)?$/;

function coordinateNumber(value) {
  if (typeof value === "number") return value;
  if (typeof value === "string" && DECIMAL.test(value.trim())) {
    return Number(value.trim());
  }
  return NaN;
}

/** Validate a lat/lng pair. Returns {latitude, longitude} or null. */
export function validCoordinates(latitude, longitude) {
  const lat = coordinateNumber(latitude);
  const lng = coordinateNumber(longitude);
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  // 0,0 is in the Atlantic ("Null Island") — always a data mistake here.
  if (lat === 0 && lng === 0) return null;
  return {
    latitude: Math.round(lat * 1e6) / 1e6,
    longitude: Math.round(lng * 1e6) / 1e6,
  };
}

function pair(a, b) {
  return validCoordinates(Number(a), Number(b));
}

/**
 * Real Google Maps hosts only. The registrable domain must be exactly
 * google.<tld> or google.<sld>.<cctld> (google.com, google.com.sa,
 * google.co.uk, maps.google.com): google.com.evil.com, google.evil.com
 * and evilgoogle.com are NOT Google. Plus Google's own shorteners.
 */
export function isGoogleMapsHost(hostname) {
  if (typeof hostname !== "string") return false;
  const host = hostname.toLowerCase();
  if (host === "maps.app.goo.gl" || host === "goo.gl") return true;
  return /^(?:[a-z0-9-]+\.)*google\.(?:[a-z]{2,3}|[a-z]{2,3}\.[a-z]{2})$/.test(host);
}

/** decodeURIComponent that returns null instead of throwing URIError on
 *  a malformed % escape (a pasted/stored broken link must not crash the
 *  public salon or my-appointment page). */
function safeDecode(text) {
  try { return decodeURIComponent(text); } catch { return null; }
}

/**
 * Extract coordinates from owner-pasted input, safely and offline:
 *  - a bare "lat, lng" pair (also Arabic comma / semicolon / space)
 *  - Google Maps URLs carrying coordinates:
 *      .../@24.7136,46.6753,17z
 *      ...!3d24.7136!4d46.6753   (place pin — preferred over viewport @)
 *      ?q=24.7136,46.6753  ?query=  ?destination=  ?ll=  ?center=
 *      /maps/dir/<origin>/24.7136,46.6753
 * Short links (maps.app.goo.gl/...) carry no coordinates in the text and
 * are NOT fetched (no network, no SSRF surface): they return null and the
 * caller falls back honestly to the stored link / text address.
 * Anything unparseable or out of range returns null — never a guess.
 */
export function parseCoordinatesInput(input) {
  if (typeof input !== "string") return null;
  const text = input.trim();
  if (!text || text.length > 2048) return null;

  // Bare pair: "24.7136, 46.6753" / "24.7136،46.6753" / "24.7136 46.6753"
  const bare = text.match(new RegExp(`^(${NUM})\\s*[,،;]\\s*(${NUM})$`)) ||
    text.match(new RegExp(`^(${NUM})\\s+(${NUM})$`));
  if (bare) return pair(bare[1], bare[2]);

  if (!/^https:\/\//i.test(text)) return null;
  let url;
  try { url = new URL(text); } catch { return null; }
  if (!isGoogleMapsHost(url.hostname)) return null;

  const haystack = safeDecode(url.pathname + url.search);
  if (haystack === null) return null;

  // Place pin (!3d lat !4d lng) is the salon itself; the @ viewport
  // centre can be panned away from it, so the pin wins.
  const pin = haystack.match(new RegExp(`!3d(${NUM})!4d(${NUM})`));
  if (pin) return pair(pin[1], pin[2]);

  for (const key of ["destination", "query", "q", "ll", "center"]) {
    const value = url.searchParams.get(key);
    if (!value) continue;
    const m = value.trim().match(new RegExp(`^(${NUM})\\s*,\\s*(${NUM})$`));
    if (m) return pair(m[1], m[2]);
  }

  const viewport = haystack.match(new RegExp(`@(${NUM}),(${NUM})(?:,|/|$)`));
  if (viewport) return pair(viewport[1], viewport[2]);

  // /maps/dir/<something>/lat,lng  (last path segment is the destination)
  const segments = url.pathname.split("/").filter(Boolean);
  const last = segments.length ? safeDecode(segments[segments.length - 1]) : "";
  if (last === null) return null;
  const tail = last.match(new RegExp(`^(${NUM})\\s*,\\s*(${NUM})$`));
  if (tail) return pair(tail[1], tail[2]);

  return null;
}

/**
 * Build the "Directions" href for a salon.
 * Priority: stored coordinates → coordinates extractable from the stored
 * Google Maps link → text address (honest fallback: Google resolves the
 * text) → the stored Maps link itself (opaque short link: opens the
 * place, where the client taps Directions) → null (no location data,
 * show no button rather than a fake one).
 * Returns { href, kind: "coordinates" | "address" | "maps-link" } | null.
 */
export function buildDirections(input) {
  const { latitude, longitude, address, googleMapsUrl } = input || {};
  const coords = validCoordinates(latitude, longitude) ||
    parseCoordinatesInput(typeof googleMapsUrl === "string" ? googleMapsUrl : "");
  if (coords) {
    const destination = `${coords.latitude},${coords.longitude}`;
    return {
      href: "https://www.google.com/maps/dir/?api=1&destination=" +
        encodeURIComponent(destination),
      kind: "coordinates",
    };
  }
  const text = typeof address === "string" ? address.trim() : "";
  if (text) {
    return {
      href: "https://www.google.com/maps/dir/?api=1&destination=" +
        encodeURIComponent(text),
      kind: "address",
    };
  }
  // Opaque-link fallback is restricted to the same Google/shortener
  // hosts as coordinate extraction: an arbitrary stored https URL must
  // never become the salon's public "Directions" button.
  if (typeof googleMapsUrl === "string") {
    const candidate = googleMapsUrl.trim();
    let url = null;
    try { url = new URL(candidate); } catch { url = null; }
    if (url && url.protocol === "https:" && !url.username && !url.password &&
        isGoogleMapsHost(url.hostname)) {
      return { href: candidate, kind: "maps-link" };
    }
  }
  return null;
}
