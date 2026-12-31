import { createHash } from "node:crypto";
import { DEMO_MEDIA } from "@/lib/demo-media-data";

// Serves the Atelier 09 demo photos from the app itself (embedded
// Base64 assets) so seeding the demo needs no Supabase service-role
// key. Strict allowlist: only the 19 known demo files, nothing else.
//
// Decoded bytes + ETag are computed once per file per instance and
// memoized: repeat requests neither re-decode 2.5MB of Base64 nor
// re-hash, and a matching If-None-Match answers 304 with no body.
export const runtime = "nodejs";

type Entry = { bytes: Buffer; etag: string };
const cache = new Map<string, Entry>();

function entryFor(file: string): Entry | null {
  const hit = cache.get(file);
  if (hit) return hit;
  // Own-property allowlist only: inherited names ("constructor",
  // "toString", "__proto__", …) must never resolve through the
  // prototype chain into a truthy non-string value.
  if (!Object.hasOwn(DEMO_MEDIA, file)) return null;
  const b64 = DEMO_MEDIA[file];
  if (typeof b64 !== "string" || !b64) return null;
  const bytes = Buffer.from(b64, "base64");
  const etag = `"${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}"`;
  const entry = { bytes, etag };
  cache.set(file, entry);
  return entry;
}

const CACHE_CONTROL = "public, max-age=31536000, immutable";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  const { file } = await params;
  const entry = entryFor(file);
  if (!entry) {
    return new Response("Not found", { status: 404 });
  }
  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch && ifNoneMatch.split(",").map((tag) => tag.trim().replace(/^W\//, "")).includes(entry.etag)) {
    return new Response(null, {
      status: 304,
      headers: { "Cache-Control": CACHE_CONTROL, ETag: entry.etag },
    });
  }
  return new Response(new Uint8Array(entry.bytes), {
    headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(entry.bytes.length),
      "Cache-Control": CACHE_CONTROL,
      ETag: entry.etag,
    },
  });
}
