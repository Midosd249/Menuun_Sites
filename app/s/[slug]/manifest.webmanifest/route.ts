// Per-salon PWA manifest: installing from a salon page gives the
// salon's name, icon and colour, opening on the salon page itself.
// Limits (documented in docs/pwa-og.md): scope is the salon path, so
// booking/manage links outside it open in the browser; iOS uses
// apple-touch-icon + title from page metadata and only partially
// honours manifest name/icons; one origin = one installed app per
// scope on Android, separate shortcuts may still collapse on iOS.
import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { resolveSalonBrandNames } from "../salon-branding";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  let name = "Menuun";
  let theme = "#102A22";
  try {
    const db = await createSupabaseServerClient();
    const { data: salon } = await db
      .from("salons")
      .select("name_ar,name_en,primary_color")
      .eq("slug", slug)
      .eq("is_active", true)
      .eq("is_published", true)
      .maybeSingle();
    if (salon) {
      name = resolveSalonBrandNames(salon).nameAr;
      if (/^#[0-9a-fA-F]{6}$/.test(salon.primary_color || "")) {
        theme = salon.primary_color;
      }
    }
  } catch { /* generic manifest */ }
  const base = `/s/${encodeURIComponent(slug)}`;
  return NextResponse.json(
    {
      name,
      short_name: name.slice(0, 24),
      description: `${name} — احجز موعدك عبر Menuun`,
      lang: "ar",
      dir: "rtl",
      start_url: base,
      scope: base,
      display: "standalone",
      background_color: theme,
      theme_color: theme,
      icons: [
        { src: `${base}/icon`, sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
        { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    },
    {
      headers: {
        "Content-Type": "application/manifest+json",
        "Cache-Control": "public, max-age=300, s-maxage=300",
      },
    },
  );
}
