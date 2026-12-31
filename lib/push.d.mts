export declare const PUSH_KINDS: string[];
export interface PushPayload { kind: string; title: string; body: string; url: string; tag: string }
export declare function buildPushPayload(input: {
  kind: string; salonName?: string | null; locale?: string; eventKey?: string | null;
}): PushPayload;
export declare function validatePushSubscription(input: unknown):
  { endpoint: string; p256dh: string; auth: string } | null;
export declare function urlBase64ToUint8Array(base64String: string): Uint8Array;
export declare function isAllowedPushEndpoint(endpoint: string): boolean;
