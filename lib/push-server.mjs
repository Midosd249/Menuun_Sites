// Server-side Web Push sending (RFC 8291 aes128gcm + RFC 8292 VAPID)
// on node:crypto only — no dependency, no paid service.
//
// Keys: NEXT_PUBLIC_VAPID_PUBLIC_KEY (base64url uncompressed P-256 point)
// and VAPID_PRIVATE_KEY (base64url private scalar), VAPID_SUBJECT
// (mailto: or https: URL). The private key is read from the environment
// at send time and never logged or returned.
import crypto from "node:crypto";

const b64url = (buf) => Buffer.from(buf).toString("base64url");

export function vapidPublicKey() {
  return process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || null;
}

export function pushConfigured() {
  const keys = vapidKeys();
  if (!keys) return false;
  try {
    // The private scalar must actually derive the configured public
    // point, otherwise every send would fail at the push service.
    const ecdh = crypto.createECDH("prime256v1");
    ecdh.setPrivateKey(Buffer.from(keys.jwk.d, "base64url"));
    return ecdh.getPublicKey().equals(
      Buffer.from(keys.publicKey, "base64url"));
  } catch {
    return false;
  }
}

function vapidKeys() {
  const publicKey = vapidPublicKey();
  const privateScalar = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateScalar) return null;
  const point = Buffer.from(publicKey, "base64url");
  if (point.length !== 65 || point[0] !== 0x04) return null;
  return {
    publicKey,
    jwk: {
      kty: "EC", crv: "P-256",
      x: b64url(point.subarray(1, 33)),
      y: b64url(point.subarray(33, 65)),
      d: privateScalar,
    },
  };
}

export function vapidAuthorization(endpoint, subject) {
  const keys = vapidKeys();
  if (!keys) return null;
  const audience = new URL(endpoint).origin;
  const header = b64url(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64url(JSON.stringify({
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: subject || process.env.VAPID_SUBJECT?.trim() || "mailto:support@menuun.com",
  }));
  const signingInput = `${header}.${claims}`;
  const signature = crypto.sign("sha256", Buffer.from(signingInput), {
    key: crypto.createPrivateKey({ key: keys.jwk, format: "jwk" }),
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${signingInput}.${b64url(signature)}, k=${keys.publicKey}`;
}

// RFC 8291 encryption. Returns the aes128gcm body:
// salt(16) || recordSize(4) || keyIdLength(1) || ephemeralPublicKey(65) || ciphertext
export function encryptPushPayload(subscription, payloadText) {
  const uaPublic = Buffer.from(subscription.p256dh, "base64url");
  const authSecret = Buffer.from(subscription.auth, "base64url");
  const ecdh = crypto.createECDH("prime256v1");
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);

  const hkdf = (salt, ikm, info, length) => Buffer.from(
    crypto.hkdfSync("sha256", ikm, salt, info, length));
  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0", "utf8"), uaPublic, asPublic,
  ]);
  const ikm = hkdf(authSecret, shared, keyInfo, 32);
  const salt = crypto.randomBytes(16);
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0", "utf8"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0", "utf8"), 12);

  // Single record: plaintext || 0x02 padding delimiter (RFC 8188).
  const plaintext = Buffer.concat([Buffer.from(payloadText, "utf8"), Buffer.from([2])]);
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(16 + 4 + 1);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, ciphertext]);
}

// Send one notification. Returns { ok, status, gone } — gone=true on
// 404/410 so the caller deletes the dead subscription.
export async function sendWebPush(subscription, payload, fetchImpl = fetch) {
  let authorization;
  let body;
  try {
    authorization = vapidAuthorization(subscription.endpoint);
    if (!authorization) return { ok: false, status: 0, gone: false, reason: "not_configured" };
    body = encryptPushPayload(subscription, JSON.stringify(payload));
  } catch {
    // A poisoned subscription/key must fail alone, never the batch.
    return { ok: false, status: 0, gone: false, reason: "invalid_subscription" };
  }
  try {
    const response = await fetchImpl(subscription.endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
      headers: {
        Authorization: authorization,
        "Content-Type": "application/octet-stream",
        "Content-Encoding": "aes128gcm",
        TTL: "86400",
        Urgency: payload.kind === "reminder_due" ? "normal" : "high",
      },
      body,
    });
    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      gone: response.status === 404 || response.status === 410,
    };
  } catch {
    return { ok: false, status: 0, gone: false, reason: "network" };
  }
}
