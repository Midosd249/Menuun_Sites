# Session Handoff — Menuun Salons

Date: 2026-12-30. Branch: `feat/batch1-trust-fixes` (local only, from
`main 4d80f9e`). Nothing pushed, merged, deployed or applied to live data.

## Decisions in force

- Men's barbershops first; women's salons included, never removed.
- No budget for payment features; pricing/payments deferred.
- Public origin: **`https://salon.menuun.com`** everywhere (canonical,
  sitemap, robots, JSON-LD, public links, QR, docs, `.env.example`),
  switchable via `MENUUN_PUBLIC_ORIGIN`. `site.menuun.com` was the
  earlier name and is superseded — never use it as an origin.
  Domain not attached in Vercel yet; that follows owner preview and
  push approval.
- Supabase salons project only: `kphypflbkbcvgcaupxxm`. Restaurants
  project `ublxptcqefujkbeepylc` (Menu_V3) is out of bounds here.

## Batch 1 implemented locally

Publish/unpublish with readiness + media consent; zero demo/Unsplash
content (empty renders empty, examples labelled); salon identity in
logo and copy; men's-first homepage; measured contrast zero failures
(`npm run check:contrast`); AR/EN branded 404; legacy template redirect;
booking flood limits + 24h pending expiry; owner-row protection;
reserved slugs + 3-salon limit; private media buckets with signed URLs
and consent-gated uploads; unified origin; AI guard + per-salon cap
(60/h, 300/day) + content-free usage measurement; local QR via `uqr`
(MIT, zero dependencies); security headers; lockfile; `.gitignore`;
honest README/PROJECT_STATE/TASKS.

## Migration waiting on owner

`supabase/migrations/20261230090000_batch1_trust_fixes.sql` — apply in
the Supabase dashboard of `kphypflbkbcvgcaupxxm` **before** deploying
batch-1 code. A copy-paste version with a written ref check is kept by
the owner outside the repo. pgTAP checks:
`supabase/tests/batch1_trust_fixes.test.sql` (written, not yet run).

## Next steps

1. Owner preview, approve push/merge.
2. Apply migration (salons ref only), attach `salon.menuun.com` in
   Vercel + DNS, then deploy. Do not deploy before the domain is attached:
   canonical/OG/sitemap/QR URLs are dead links until then.
3. Live-verify publish/unpublish, media privacy, booking limits, AI cap.

## Unknowns

Live migration history, AI key validity, logged-in studio behaviour
after batch 1, and pgTAP results are unverified until the steps above.
