import type { MetadataRoute } from "next";
import { getMenuunPublicOrigin } from "@/lib/public-origin";

export default function robots(): MetadataRoute.Robots {
  const origin = getMenuunPublicOrigin();
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      // /booking/<token> and /queue/<token> are private token links: never crawl them.
      disallow: ["/owner", "/booking/", "/queue/", "/login", "/signup", "/forgot-password", "/reset-password", "/auth/", "/api/"],
    },
    sitemap: new URL("/sitemap.xml", origin).toString(),
  };
}
