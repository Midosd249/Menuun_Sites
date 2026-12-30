import type { PushPayload } from "./push.mjs";
export declare function vapidPublicKey(): string | null;
export declare function pushConfigured(): boolean;
export declare function vapidAuthorization(endpoint: string, subject?: string): string | null;
export declare function encryptPushPayload(
  subscription: { p256dh: string; auth: string }, payloadText: string,
): Buffer;
export declare function sendWebPush(
  subscription: { endpoint: string; p256dh: string; auth: string },
  payload: PushPayload,
  fetchImpl?: typeof fetch,
): Promise<{ ok: boolean; status: number; gone: boolean; reason?: string }>;
