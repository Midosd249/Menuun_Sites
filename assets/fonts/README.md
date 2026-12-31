# Bundled OG fonts

Static fonts used only by server-side Open Graph image rendering,
embedded as Base64 text in `lib/og-fonts-data.ts` (the snapshot
push channel is text-only) and decoded in `app/og-shared.tsx`
(`app/s/[slug]/opengraph-image.tsx`), so Arabic salon names render
shaped without a runtime request to Google Fonts.

- Cairo Bold — SIL Open Font License 1.1 (Google Fonts, cairo v31)
- IBM Plex Sans Arabic SemiBold — SIL Open Font License 1.1
  (Google Fonts, ibmplexsansarabic v15)
