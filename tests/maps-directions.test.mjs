import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildDirections, isGoogleMapsHost, parseCoordinatesInput, validCoordinates,
} from "../lib/maps.mjs";

const RIYADH = { latitude: 24.7136, longitude: 46.6753 };

test("validCoordinates accepts in-range pairs and rejects junk", () => {
  assert.deepEqual(validCoordinates(24.7136, 46.6753), RIYADH);
  assert.deepEqual(validCoordinates("24.7136001", "46.6753"), RIYADH);
  assert.equal(validCoordinates(91, 46), null);
  assert.equal(validCoordinates(24, 181), null);
  assert.equal(validCoordinates(0, 0), null);
  assert.equal(validCoordinates(null, 46), null);
  assert.equal(validCoordinates("abc", 46), null);
  assert.equal(validCoordinates(NaN, 46), null);
});

test("parseCoordinatesInput reads a bare pair in common separators", () => {
  assert.deepEqual(parseCoordinatesInput("24.7136, 46.6753"), RIYADH);
  assert.deepEqual(parseCoordinatesInput("24.7136،46.6753"), RIYADH);
  assert.deepEqual(parseCoordinatesInput(" 24.7136 46.6753 "), RIYADH);
  assert.equal(parseCoordinatesInput("الرياض حي الياسمين"), null);
  assert.equal(parseCoordinatesInput(""), null);
  assert.equal(parseCoordinatesInput(null), null);
  assert.equal(parseCoordinatesInput("999, 999"), null);
});

test("parseCoordinatesInput extracts coordinates from Google Maps URLs", () => {
  assert.deepEqual(
    parseCoordinatesInput("https://www.google.com/maps/place/Salon/@24.7000,46.6000,17z/data=!3m1!4b1!4m6!3m5!8m2!3d24.7136!4d46.6753"),
    RIYADH, "place pin !3d/!4d wins over the @ viewport centre");
  assert.deepEqual(
    parseCoordinatesInput("https://www.google.com/maps/@24.7136,46.6753,17z"),
    RIYADH);
  assert.deepEqual(
    parseCoordinatesInput("https://maps.google.com/?q=24.7136,46.6753"),
    RIYADH);
  assert.deepEqual(
    parseCoordinatesInput("https://www.google.com/maps/dir/?api=1&destination=24.7136%2C46.6753"),
    RIYADH);
  assert.deepEqual(
    parseCoordinatesInput("https://www.google.com/maps/dir/Riyadh/24.7136,46.6753"),
    RIYADH);
});

test("parseCoordinatesInput never guesses: short links and foreign hosts", () => {
  assert.equal(parseCoordinatesInput("https://maps.app.goo.gl/AbC123xYz"), null);
  assert.equal(parseCoordinatesInput("https://evil.example/maps/@24.7136,46.6753,17z"), null);
  assert.equal(parseCoordinatesInput("javascript:alert(1)"), null);
  assert.equal(parseCoordinatesInput("http://www.google.com/maps/@24.7136,46.6753,17z"), null);
});

test("buildDirections: official dir format, origin omitted (device location)", () => {
  const byCoords = buildDirections({ ...RIYADH, address: "حي الياسمين، الرياض" });
  assert.equal(byCoords.kind, "coordinates");
  assert.equal(
    byCoords.href,
    "https://www.google.com/maps/dir/?api=1&destination=24.7136%2C46.6753");
  assert.ok(!byCoords.href.includes("origin="), "origin omitted on purpose");

  const fromLink = buildDirections({
    googleMapsUrl: "https://www.google.com/maps/place/X/@24.7136,46.6753,17z",
    address: "حي الياسمين",
  });
  assert.equal(fromLink.kind, "coordinates");

  const byAddress = buildDirections({ address: "طريق الملك فهد، الرياض" });
  assert.equal(byAddress.kind, "address");
  assert.ok(byAddress.href.startsWith(
    "https://www.google.com/maps/dir/?api=1&destination="));
  assert.ok(!byAddress.href.includes("origin="));

  const opaque = buildDirections({ googleMapsUrl: "https://maps.app.goo.gl/AbC123" });
  assert.deepEqual(opaque, { href: "https://maps.app.goo.gl/AbC123", kind: "maps-link" });

  assert.equal(buildDirections({}), null);
  assert.equal(buildDirections({ address: "  ", googleMapsUrl: "javascript:x" }), null);
});

test("directions buttons are wired on the public salon and my-appointment pages", () => {
  const publicPage = (readFileSync(new URL("../app/s/[slug]/page.tsx", import.meta.url), "utf8") + readFileSync(new URL("../app/s/[slug]/public-salon-view.tsx", import.meta.url), "utf8"));
  assert.match(publicPage, /buildDirections/);
  assert.match(publicPage, /الاتجاهات/);
  assert.match(publicPage, /latitude/);
  const manage = readFileSync(
    new URL("../app/booking/[token]/manage-booking.tsx", import.meta.url), "utf8");
  assert.match(manage, /buildDirections/);
  assert.match(manage, /directions/);
  const manageData = readFileSync(
    new URL("../app/booking/[token]/manage-data.tsx", import.meta.url), "utf8");
  assert.match(manageData, /latitude/);
  assert.match(manageData, /googleMapsUrl/);
});

test("coordinates migration is documented, salon-project only, additive", () => {
  const sql = readFileSync(new URL(
    "../supabase/migrations/20270107090000_salon_coordinates_directions.sql",
    import.meta.url), "utf8");
  assert.match(sql, /kphypflbkbcvgcaupxxm/);
  assert.match(sql, /add column if not exists latitude/);
  assert.match(sql, /add column if not exists longitude/);
  assert.match(sql, /grant select \(latitude, longitude\)/);
  assert.match(sql, /grant update \(latitude, longitude\)/);
  assert.match(sql, /'latitude', v_salon\.latitude/);
  assert.match(sql, /'google_maps_url', v_salon\.google_maps_url/);
  assert.doesNotMatch(sql, /drop table|drop column/i);
});

test("validCoordinates rejects empty/non-decimal strings (never 0)", () => {
  assert.equal(validCoordinates("", 46.6753), null);
  assert.equal(validCoordinates("   ", 46.6753), null);
  assert.equal(validCoordinates(24.7136, ""), null);
  assert.equal(validCoordinates("0x18", 46), null);
  assert.equal(validCoordinates("2.47136e1", 46), null);
  assert.equal(validCoordinates("Infinity", 46), null);
  assert.equal(validCoordinates("24,7136", 46), null);
  assert.equal(validCoordinates(true, 46), null);
  assert.deepEqual(validCoordinates(" 24.7136 ", "46.6753"), RIYADH);
  assert.deepEqual(validCoordinates("-33.8688", "151.2093"),
    { latitude: -33.8688, longitude: 151.2093 });
});

test("malformed % escapes return null instead of crashing the page", () => {
  // Stored/pasted broken links: decodeURIComponent would throw URIError.
  assert.equal(
    parseCoordinatesInput("https://www.google.com/maps/place/%"), null);
  assert.equal(
    parseCoordinatesInput("https://www.google.com/maps/place/%zz/@24.7136,46.6753,17z"),
    null);
  assert.equal(
    parseCoordinatesInput("https://www.google.com/maps/dir/Riyadh/%"), null);
  assert.equal(
    parseCoordinatesInput("https://www.google.com/maps/dir/Riyadh/24.7136%2"), null);
  // buildDirections must also survive them (falls back to address/none).
  assert.equal(buildDirections({
    googleMapsUrl: "https://www.google.com/maps/place/%",
  })?.kind, "maps-link");
  assert.equal(buildDirections({
    address: "حي الياسمين",
    googleMapsUrl: "https://www.google.com/maps/place/%zz",
  })?.kind, "address");
});

test("google host check accepts only real google.<tld> domains", () => {
  for (const ok of [
    "google.com", "www.google.com", "maps.google.com", "google.com.sa",
    "www.google.com.sa", "google.sa", "maps.google.co.uk", "google.de",
    "maps.app.goo.gl", "goo.gl",
  ]) assert.equal(isGoogleMapsHost(ok), true, ok);
  for (const bad of [
    "google.com.evil.com", "google.evil.com", "evilgoogle.com",
    "google.com.attacker.io", "maps.google.com.evil.com", "goo.gl.evil.com",
    "evilgoo.gl", "google", "google.c", "example.com", "", null, 42,
  ]) assert.equal(isGoogleMapsHost(bad), false, String(bad));
  assert.equal(
    parseCoordinatesInput("https://google.com.evil.com/maps/@24.7136,46.6753,17z"),
    null);
  assert.deepEqual(
    parseCoordinatesInput("https://www.google.com.sa/maps/@24.7136,46.6753,17z"),
    RIYADH);
});

test("directions fallback link is restricted to Google/shortener hosts", () => {
  assert.equal(buildDirections({ googleMapsUrl: "https://evil.example/phish" }), null);
  assert.equal(buildDirections({ googleMapsUrl: "https://google.com.evil.com/maps" }), null);
  assert.equal(buildDirections({ googleMapsUrl: "https://example.com@evil.example/" }), null);
  assert.equal(buildDirections({ googleMapsUrl: "http://maps.app.goo.gl/AbC123" }), null);
  assert.deepEqual(
    buildDirections({ googleMapsUrl: "https://www.google.com/maps/place/Salon" }),
    { href: "https://www.google.com/maps/place/Salon", kind: "maps-link" });
  assert.deepEqual(
    buildDirections({ googleMapsUrl: "https://goo.gl/maps/AbC123" }),
    { href: "https://goo.gl/maps/AbC123", kind: "maps-link" });
});
