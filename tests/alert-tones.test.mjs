import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BUILT_IN_TONES, CUSTOM_TONE_ID, MAX_CUSTOM_TONE_BYTES,
  chooseTone, enqueueAlert, normalizeToneSettings, reminderState,
  resolvePlayableTone, validateCustomToneFile,
} from "../lib/alert-tones.mjs";

test("built-in tones are synthesized note sets (no audio files)", () => {
  assert.ok(BUILT_IN_TONES.length >= 3);
  for (const tone of BUILT_IN_TONES) {
    assert.ok(tone.id && tone.labelAr && tone.labelEn);
    assert.ok(tone.notes.length >= 2);
    for (const note of tone.notes) {
      assert.ok(note.hz > 100 && note.hz < 4000);
      assert.ok(note.dur > 0 && note.dur <= 1);
    }
  }
});

test("normalizeToneSettings coerces stored junk into safe settings", () => {
  assert.deepEqual(normalizeToneSettings(null), {
    enabled: false, muted: false, toneId: "chime", volume: 0.55, customName: null,
  });
  assert.equal(normalizeToneSettings({ toneId: "nope" }).toneId, "chime");
  assert.equal(normalizeToneSettings({ toneId: CUSTOM_TONE_ID }).toneId, "custom");
  assert.equal(normalizeToneSettings({ volume: 7 }).volume, 1);
  assert.equal(normalizeToneSettings({ volume: -1 }).volume, 0);
  assert.equal(normalizeToneSettings({ enabled: "yes" }).enabled, false);
});

test("chooseTone honours enabled/muted/volume and custom-file presence", () => {
  const on = { enabled: true, muted: false, toneId: "bell", volume: 0.5 };
  assert.equal(chooseTone(on, false).tone.id, "bell");
  assert.equal(chooseTone({ ...on, enabled: false }, false), null);
  assert.equal(chooseTone({ ...on, muted: true }, false), null);
  assert.equal(chooseTone({ ...on, volume: 0 }, false), null);
  assert.deepEqual(chooseTone({ ...on, toneId: "custom" }, true), { kind: "custom" });
  assert.equal(chooseTone({ ...on, toneId: "custom" }, false), null);
  // Missing custom file must not swallow a booking alert.
  const fallback = resolvePlayableTone({ ...on, toneId: "custom" }, false);
  assert.equal(fallback.kind, "builtin");
  assert.equal(fallback.fellBack, true);
  assert.equal(resolvePlayableTone({ ...on, muted: true, toneId: "custom" }, false), null);
});

test("validateCustomToneFile accepts audio up to the local cap only", () => {
  assert.equal(validateCustomToneFile({ type: "audio/mpeg", name: "a.mp3", size: 1000 }), null);
  assert.equal(validateCustomToneFile({ type: "", name: "a.m4a", size: 1000 }), null);
  assert.equal(validateCustomToneFile({ type: "image/png", name: "a.png", size: 1000 }), "not-audio");
  assert.equal(validateCustomToneFile({ type: "audio/mpeg", name: "a.mp3", size: 0 }), "empty");
  assert.equal(
    validateCustomToneFile({ type: "audio/mpeg", name: "a.mp3", size: MAX_CUSTOM_TONE_BYTES + 1 }),
    "too-large");
  assert.equal(validateCustomToneFile(null), "missing");
});

test("reminderState: due inside the announced 2h window, waiting before it", () => {
  const now = Date.parse("2026-12-30T10:00:00Z");
  assert.equal(reminderState("2026-12-30T11:30:00Z", now).state, "due");
  assert.equal(reminderState("2026-12-30T12:00:00Z", now).state, "due");
  const waiting = reminderState("2026-12-30T15:00:00Z", now);
  assert.equal(waiting.state, "waiting");
  assert.equal(waiting.msUntilWindow, 3 * 60 * 60 * 1000);
  assert.equal(reminderState("2026-12-30T09:00:00Z", now).state, "past");
  assert.equal(reminderState("not-a-date", now).state, "past");
});

test("enqueueAlert queues each booking once, in arrival order", () => {
  let queue = [];
  const seen = new Set();
  queue = enqueueAlert(queue, { id: "a" }, seen); seen.add("a");
  queue = enqueueAlert(queue, { id: "b" }, seen); seen.add("b");
  queue = enqueueAlert(queue, { id: "a" }, seen);
  queue = enqueueAlert(queue, { id: "" }, seen);
  assert.deepEqual(queue.map((x) => x.id), ["a", "b"]);
});

test("tone UI: explicit enable, IndexedDB custom file, honest Push limit", () => {
  const panel = readFileSync(
    new URL("../app/components/tone-settings.tsx", import.meta.url), "utf8");
  assert.match(panel, /indexedDB/);
  assert.match(panel, /AudioContext/);
  assert.match(panel, /localStorage/);
  // Locked-screen Push sound is the OS sound; the web cannot choose it.
  assert.match(panel, /شاشة القفل/);
  assert.match(panel, /نغمة النظام/);
  const push = readFileSync(
    new URL("../app/owner/push-panel.tsx", import.meta.url), "utf8");
  assert.match(push, /نغمة النظام/);
});

test("studio popup: queue, confirm/open actions, realtime + poll detection", () => {
  const alerts = readFileSync(
    new URL("../app/owner/new-booking-alerts.tsx", import.meta.url), "utf8");
  assert.match(alerts, /postgres_changes/);
  assert.match(alerts, /notifications/);
  assert.match(alerts, /setInterval/);
  assert.match(alerts, /تأكيد الحجز/);
  assert.match(alerts, /فتح الموعد/);
  assert.match(alerts, /price_sar_snapshot/);
  const owner = readFileSync(
    new URL("../app/owner/page.tsx", import.meta.url), "utf8");
  assert.match(owner, /NewBookingAlerts/);
});

test("client reminder is honest: page-open only, announced window", () => {
  const manage = readFileSync(
    new URL("../app/booking/[token]/manage-booking.tsx", import.meta.url), "utf8");
  assert.match(manage, /ToneSettingsPanel/);
  assert.match(manage, /reminderState/);
  assert.match(manage, /الصفحة مفتوحة/);
});
