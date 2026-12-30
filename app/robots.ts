import type { MetadataRoute } from "next";
import { getMenuunPublicOrigin } from "@/lib/public-origin";

export default function robots(): MetadataRoute.Robots {
  const origin = getMenuunPublicOrigin();
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      // /booking/<token> is a private manage link: never crawl it.
      disallow: ["/owner", "/booking/", "/login", "/signup", "/forgot-password", "/reset-password", "/auth/", "/api/"],
    },
    sitemap: new URL("/sitemap.xml", origin).toString(),
  };
}
