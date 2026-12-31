import { createHash } from "node:crypto";
import { DEMO_MEDIA } from "@/lib/demo-media-data";

// Serves the Atelier 09 demo photos from the app itself (embedded
// Base64 assets) so seeding the demo needs no Supabase service-role
// key. Strict allowlist: only the 19 known demo files, nothing else.
export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  const { file } = await params;
  const b64 = DEMO_MEDIA[file];
  if (!b64) {
    return new Response("Not found", { status: 404 });
  }
  const bytes = Buffer.from(b64, "base64");
  const etag = `"${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}"`;
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(bytes.length),
      "Cache-Control": "public, max-age=31536000, immutable",
      ETag: etag,
    },
  });
}
