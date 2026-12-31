// Stable salon icon URL for PWA manifest + apple-touch-icon.
// The logo lives in private storage behind short-lived signed URLs,
// which cannot be a manifest icon. This route signs server-side,
// proxies the bytes, and caches — the signed URL never leaves.
// Unpublished/unknown salons fall back to the platform icon.
import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseStoragePublicUrl } from "@/lib/media-url.mjs";
import { isAllowedOgImageUrl } from "@/lib/og-image-url.mjs";
import { ImageResponse } from "next/og";

export const dynamic = "force-dynamic";

const CACHE = "public, max-age=300, s-maxage=300, stale-while-revalidate=3600";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  try {
    const db = await createSupabaseServerClient();
    const { data: salon } = await db
      .from("salons")
      .select("logo_url,primary_color")
      .eq("slug", slug)
      .eq("is_active", true)
      .eq("is_published", true)
      .maybeSingle();
    const parsed = parseStoragePublicUrl(salon?.logo_url);
    if (parsed) {
      const { data, error } = await db.storage
        .from(parsed.bucket).createSignedUrl(parsed.path, 600);
      if (!error && data?.signedUrl
          && isAllowedOgImageUrl(
               data.signedUrl, process.env.NEXT_PUBLIC_SUPABASE_URL)) {
        // Square processed icon: full-bleed salon colour (matches the
        // per-salon manifest background/theme, so splash is seamless)
        // with the logo centred on an ivory rounded plate — dark and
        // light logos both stay visible, no floating split square.
        const primary = salon?.primary_color || "";
        const theme = /^#[0-9a-fA-F]{6}$/.test(primary)
          ? primary : "#102A22";
        return new ImageResponse(
          (
            <div style={{
              width: "100%", height: "100%", display: "flex",
              alignItems: "center", justifyContent: "center",
              background: theme,
              padding: 64,
            }}>
              <div style={{
                width: "100%", height: "100%", display: "flex",
                alignItems: "center", justifyContent: "center",
                background: "#F6F1E7", borderRadius: 84, padding: 36,
              }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={data.signedUrl} alt="" width={312} height={312}
                  style={{ width: "100%", height: "100%",
                           objectFit: "contain" }} />
              </div>
            </div>
          ),
          { width: 512, height: 512,
            headers: { "Cache-Control": CACHE } },
        );
      }
    }
  } catch { /* fall through to platform icon */ }
  return NextResponse.redirect(
    new URL("/icons/icon-512.png", _request.url), 302);
}
