import type { NextConfig } from "next";

// Content-Security-Policy notes:
// - script-src keeps 'unsafe-inline' because Next.js hydration emits inline
//   bootstrap scripts; there is no user-generated script anywhere.
// - img/media allow https: because salon owners may reference externally
//   hosted logo/photo URLs; our own media is served via signed storage URLs.
// - connect-src is limited to self + Supabase (REST/Realtime/Auth).
const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "object-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' https: data: blob:",
  "media-src 'self' https: blob:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Arabic OG fonts are embedded as Base64 text
  // (lib/og-fonts-data.ts), so no file tracing is needed.
  reactStrictMode: true,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        // Private token links (manage + queue TV display): the token
        // is the credential, so the page must never be cached or
        // indexed at the HTTP layer either (page metadata alone is
        // not a header).
        source: "/booking/:token",
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        source: "/queue/:token",
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        // Legacy static template route: now a redirect page to the live
        // salon page, so old shared links keep working.
        { source: "/templates/atelier-09", destination: "/templates/atelier-09/index.html" },
        { source: "/templates/atelier-09/", destination: "/templates/atelier-09/index.html" }
      ]
    };
  }
};

export default nextConfig;
