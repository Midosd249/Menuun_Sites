# OG images + PWA identity (2026-12-31)

## Open Graph

- **Salon page** (`/s/[slug]`): dynamic 1200×630 image at
  `/s/[slug]/opengraph-image` — salon hero photo (or logo plate),
  salon name, city, small Menuun mark. Rendered server-side
  (`app/og-shared.tsx`, bundled Cairo/IBM Plex Arabic fonts embedded as Base64 text in
  `lib/og-fonts-data.ts`, decoded server-side). The signed media URL is consumed by the renderer
  only; output is pixels, the URL never appears in HTML or headers.
- **Unpublished/unknown salon**: generic platform image. Nothing
  about the salon leaks (name, logo, existence beyond the slug the
  visitor already typed).
- **Caching**: `max-age=3600, s-maxage=86400, stale-while-revalidate`
  plus a `?v=` hash in metadata over name/city/logo/hero, so a new
  logo busts social caches and unchanged salons stay cached.
- **Manage link** (`/booking/[token]`): generic full-Menuun platform
  image only. **No token, no salon name, no appointment data in OG,
  ever.** A separate `share_id` (salon-logo-only image) was
  considered and rejected for now: it needs a new identifier column,
  rotation/revocation semantics and another enumeration surface, for
  a cosmetic gain on a link that should not be shared publicly in
  the first place. Revisit only with a dedicated security review.
- Twitter card is `summary_large_image` everywhere; English salon
  descriptions use `description_en`/English service names.

## PWA icons

Platform icons regenerated from the **full** Menuun salons logo
(`assets/brand/menuun/final/menuun-logo-en.svg`): mark stacked over
the wordmark on cream `#F6F1E7`, 8% padding, 16% maskable safe zone
(192 / 512 / maskable-512 / apple-180). The lone "m" glyph is gone.
Icons stay base64-embedded in `scripts/generate-icons.mjs` and are
generated into `public/icons/` at build.

## Per-salon manifest

`/s/[slug]/manifest.webmanifest`: salon name/short name, theme and
background from `primary_color`, `start_url` and `scope` = the salon
path, icons = `/s/[slug]/icon` (stable proxy of the private logo,
signed server-side, cached) with platform icons as fallback.

Known limits, honestly:

- **Scope**: only the salon path is in-scope. Booking manage links
  (`/booking/...`), the studio (`/owner`) and other salons open in
  the browser, not the installed salon app.
- **iOS**: Safari uses `apple-touch-icon` + `appleWebApp.title` from
  page metadata (both set per salon) and only partially honours
  manifest name/icons; `display: standalone` works, but multiple
  salon shortcuts on one origin may share storage/cookies and iOS
  may not treat them as fully separate apps.
- **Android**: one installable app per scope; a second salon can
  install separately because its scope differs.
- Push identity is unchanged: notifications still belong to the
  studio subscription, not the salon shortcut.
- A salon with no logo gets the platform icon in its manifest.
