import type { MetadataRoute } from "next";
import { getMenuunPublicOrigin } from "@/lib/public-origin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = getMenuunPublicOrigin();
  const entries: MetadataRoute.Sitemap = [{
    url: new URL("/", origin).toString(),
    changeFrequency: "weekly",
    priority: 1,
  }];
  try {
    const db = await createSupabaseServerClient();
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
