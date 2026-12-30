import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { appointmentInsertIsNewPending, notificationInsertIsNewBooking } from "../app/owner/notification-sound.mjs";
const soundSource = readFileSync(new URL("../app/owner/notifications-stats.tsx", import.meta.url), "utf8");
const alertsSource = readFileSync(new URL("../app/owner/new-booking-alerts.tsx", import.meta.url), "utf8");
const toneSource = readFileSync(new URL("../app/components/tone-settings.tsx", import.meta.url), "utf8");

test("database appointment INSERT shape only chimes for a pending appointment in this salon", () => {
  const base = { new: { id: "appointment-1", salon_id: "salon-1", status: "pending" } };
  assert.equal(appointmentInsertIsNewPending(base, "salon-1"), true);
  assert.equal(appointmentInsertIsNewPending(base, "salon-2"), false);
  assert.equal(appointmentInsertIsNewPending({ new: {...base.new, status: "confirmed"} }, "salon-1"), false);
  assert.equal(appointmentInsertIsNewPending({ old: base.new }, "salon-1"), false);
});

test("notification insert deduplication uses appointment_id and ignores lifecycle updates", () => {
  const row = { new: { id: "notice-1", salon_id: "salon-1", kind: "appointment_created", appointment_id: "appointment-1" } };
  assert.equal(notificationInsertIsNewBooking(row, "salon-1"), true);
  assert.equal(notificationInsertIsNewBooking({new:{...row.new,kind:"appointment_updated"}}, "salon-1"), false);
  assert.equal(notificationInsertIsNewBooking({new:{...row.new,salon_id:"salon-2"}}, "salon-1"), false);
});

test("sound+popup live in the global alerts component; panel enables audio by gesture", () => {
  // Detection: notifications Realtime + 15s visible-tab poll fallback,
  // only bookings created after mount, deduped by appointment id.
  assert.match(alertsSource, /postgres_changes/);
  assert.match(alertsSource, /notificationInsertIsNewBooking/);
  assert.match(alertsSource, /startedAtRef/);
  assert.match(alertsSource, /15000/);
  assert.match(alertsSource, /seenRef/);
  // The overview panel hosts the tone settings (no second sound engine).
  assert.match(soundSource, /ToneSettingsPanel/);
  assert.doesNotMatch(soundSource, /AudioContext/);
  // Explicit enable resumes the AudioContext inside the user gesture.
  assert.match(toneSource, /ctx\?\.resume\(\)|ctx\.resume\(\)/);
  assert.match(toneSource, /تفعيل النغمة/);
});
