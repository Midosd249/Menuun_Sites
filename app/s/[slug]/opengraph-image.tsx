// Dynamic salon Open Graph image (1200x630): salon logo/hero, name,
// city and a small Menuun mark. Server-side only — the signed media
// URL is consumed by the renderer and never appears in output.
// Unpublished/unknown salons get the generic platform image, so
// nothing about them leaks. Cache-busting hash is added by
// generateMetadata (name/city/logo/hero), long CDN cache here.
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { resolveMediaUrls } from "@/lib/media-url.mjs";
import { isAllowedOgImageUrl } from "@/lib/og-image-url.mjs";
import { renderOgImage, OG_SIZE } from "@/app/og-shared";
import { resolveSalonBrandNames } from "./salon-branding";

export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "صفحة الصالون عبر Menuun";
export const dynamic = "force-dynamic";

export default async function Image({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  try {
    const db = await createSupabaseServerClient();
    const { data: salon } = await db
      .from("salons")
      .select("id,name_ar,name_en,city,logo_url,primary_color,accent_color")
      .eq("slug", slug)
      .eq("is_active", true)
      .eq("is_published", true)
      .maybeSingle();
    if (!salon) {
      return renderOgImage({
        title: "إدارة الصالونات والحجوزات",
        subtitle: "Menuun",
      });
    }
    const { data: media } = await db
      .from("media_assets")
      .select("kind,public_url,created_at")
      .eq("salon_id", salon.id)
      .eq("is_public", true)
      .eq("is_active", true)
      .in("kind", ["hero_poster"])
      .order("created_at", { ascending: false })
      .limit(1);
    const heroUrl = media?.[0]?.public_url || null;
    const stored = heroUrl || salon.logo_url;
    let imageUrl: string | null = null;
    if (stored) {
      const resolved = await resolveMediaUrls([stored], async (bucket, paths) => {
        const { data, error } = await db.storage
          .from(bucket).createSignedUrls(paths, 600);
        if (error || !data) return null;
        return new Map(
          data.filter((item) => item.signedUrl && !item.error)
            .map((item) => [item.path as string, item.signedUrl as string]));
      });
      imageUrl = resolved.get(stored) || null;
      // SSRF guard: only signed storage URLs from this project's
      // Supabase host may reach the renderer. External logo_url
      // values are dropped, never fetched.
      if (!isAllowedOgImageUrl(
            imageUrl, process.env.NEXT_PUBLIC_SUPABASE_URL)) {
        imageUrl = null;
      }
    }
    const names = resolveSalonBrandNames(salon);
    return renderOgImage({
      title: names.nameAr,
      subtitle: salon.city
        ? `${salon.city} · احجز موعدك عبر Menuun`
        : "احجز موعدك عبر Menuun",
      imageUrl,
      imageFit: heroUrl ? "cover" : "contain",
      accent: salon.accent_color || salon.primary_color,
    });
  } catch {
    return renderOgImage({
      title: "إدارة الصالونات والحجوزات",
      subtitle: "Menuun",
    });
  }
}
