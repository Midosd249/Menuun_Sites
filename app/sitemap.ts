import type { MetadataRoute } from "next";
import { getMenuunPublicOrigin } from "@/lib/public-origin";
import { createSupabasePublicClient } from "@/lib/supabase/public";

// Regenerated at most hourly; /api/revalidate-salon also busts it
// on publish/unpublish. Anonymous client: no cookies, cacheable.
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = getMenuunPublicOrigin();
  const entries: MetadataRoute.Sitemap = [{
    url: new URL("/", origin).toString(),
    changeFrequency: "weekly",
    priority: 1,
  }];
  try {
    const db = createSupabasePublicClient();
    const { data } = await db
      .from("salons")
      .select("slug,updated_at")
      .eq("is_active", true)
      .eq("is_published", true)
      .order("updated_at", { ascending: false })
      .limit(1000);
    for (const salon of data ?? []) {
      entries.push({
        url: new URL(`/s/${salon.slug}`, origin).toString(),
        lastModified: salon.updated_at ? new Date(salon.updated_at) : undefined,
        changeFrequency: "weekly",
        priority: 0.8,
      });
    }
  } catch {
    // Sitemap still serves the root entry when the database is unavailable.
  }
  return entries;
}
