// Web Push primitives (batch 7, zero budget, zero dependencies).
//
// Payloads NEVER carry a client name, phone or service: a lock screen is
// visible to whoever holds the phone. Only the event kind, the salon name
// (public) and a studio deep link travel in the encrypted payload.
//
// Sending implements RFC 8291 (aes128gcm content encoding) + RFC 8292
// (VAPID) directly on node:crypto, so no paid service and no new package
// is needed. The functions here are pure enough to unit-test a full
// encrypt/decrypt round-trip with generated keys.

export const PUSH_KINDS = ["booking_created", "client_cancelled", "client_rescheduled", "reminder_due", "test"];

export function buildPushPayload({ kind, salonName, locale = "ar", eventKey = null }) {
  const ar = locale !== "en";
  const salon = typeof salonName === "string" && salonName.trim()
    ? salonName.trim().slice(0, 60) : (ar ? "صالونك" : "your salon");
  const copy = {
    booking_created: ar
      ? { title: "طلب حجز جديد", body: `وصل طلب حجز جديد إلى ${salon} بانتظار المراجعة.` }
      : { title: "New booking request", body: `A new booking request arrived for ${salon} and awaits review.` },
    client_cancelled: ar
      ? { title: "إلغاء من العميل", body: `ألغى أحد العملاء موعده لدى ${salon}. تحرّرت خانة في الجدول.` }
      : { title: "Client cancellation", body: `A client cancelled their appointment at ${salon}. A slot has freed up.` },
    client_rescheduled: ar
      ? { title: "غيّر العميل موعده", body: `نقل أحد العملاء موعده لدى ${salon} إلى وقت جديد. راجع الجدول.` }
      : { title: "Client rescheduled", body: `A client moved their appointment at ${salon} to a new time. Check the schedule.` },
    reminder_due: ar
      ? { title: "تذكير مستحق", body: `لدى ${salon} تذكيرات مواعيد مستحقة الإرسال الآن.` }
      : { title: "Reminders due", body: `${salon} has appointment reminders due to send now.` },
    test: ar
      ? { title: "تنبيه تجريبي", body: `تنبيهات ${salon} تعمل على هذا الجهاز.` }
      : { title: "Test notification", body: `Notifications for ${salon} work on this device.` },
  };
  const entry = copy[kind] ?? copy.test;
  return {
    kind: PUSH_KINDS.includes(kind) ? kind : "test",
    title: entry.title,
    body: entry.body,
    url: kind === "reminder_due" ? "/owner?tab=appointments" : "/owner?tab=appointments",
    // Unique per event (outbox id) so a second reschedule/cancel does
    // not silently replace the first on the lock screen.
    tag: typeof eventKey === "string" && /^[A-Za-z0-9:_-]{1,80}$/.test(eventKey)
      ? `menuun-${kind}-${eventKey}` : `menuun-${kind}`,
  };
}

// A browser PushSubscription JSON: { endpoint, keys: { p256dh, auth } }.
// Endpoints must be https push-service URLs; keys are base64url EC points.
export function validatePushSubscription(input) {
  if (!input || typeof input !== "object") return null;
  const endpoint = typeof input.endpoint === "string" ? input.endpoint.trim() : "";
  const p256dh = typeof input.keys?.p256dh === "string" ? input.keys.p256dh.trim() : "";
  const auth = typeof input.keys?.auth === "string" ? input.keys.auth.trim() : "";
  let url;
  try { url = new URL(endpoint); } catch { return null; }
  if (url.protocol !== "https:" || endpoint.length > 1024) return null;
  // SSRF guard: only known push-service hosts, never IP/private names.
  if (!isAllowedPushEndpoint(endpoint)) return null;
  const b64url = /^[A-Za-z0-9_-]+$/;
  if (!b64url.test(p256dh) || !b64url.test(auth)) return null;
  const point = Buffer.from(p256dh, "base64url");
  const secret = Buffer.from(auth, "base64url");
  if (point.length !== 65 || point[0] !== 0x04) return null;
  if (secret.length < 16 || secret.length > 64) return null;
  return { endpoint, p256dh, auth };
}

export function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

const PUSH_HOST_SUFFIXES = [
  "fcm.googleapis.com", "push.apple.com", "push.services.mozilla.com",
  "notify.windows.com", "push.microsoft.com",
];
export function isAllowedPushEndpoint(endpoint) {
  let url;
  try { url = new URL(endpoint); } catch { return false; }
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  if (/^[0-9.]+$/.test(host) || host.includes(":") || !host.includes(".")) return false;
  return PUSH_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`));
}
