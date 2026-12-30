# Project State — Menuun Salons

Last updated: 2026-12-30 (readiness close). LIVE at salon.menuun.com:
batches 1–8, Majlis premium template (PR #50), legal pages
(/privacy /terms /refunds), published WhatsApp support, guarded manual
deposit, complete backup export + tested restore. The batch-1 notes
below are historical. Weekly operations: docs/ops/weekly-operations.md.

## Identity and boundaries

- Product: salon/barbershop SaaS, men's barbershops first, women's salons
  included. Arabic-first RTL, English LTR supported.
- Public origin: `https://salon.menuun.com` via `MENUUN_PUBLIC_ORIGIN`
  (default in code and `.env.example`). Domain attached and live.
  `site.menuun.com` is a superseded earlier name — do not use it.
- Supabase (salons only): ref `kphypflbkbcvgcaupxxm`. Never touch the
  restaurants project `ublxptcqefujkbeepylc` (Menu_V3) from here.
- Pricing live (59/119/189 SAR/month, final price, manual bank-transfer
  activation, simple receipt — not a ZATCA e-invoice). No payment
  gateway (deferred until budget/revenue).

## Verified state

- Live site before batch 1: `menuun-sites.vercel.app` returned 200 with
  one published salon (atelier-09), 6 services, 3 team members,
  3 templates (read-only inspection 2026-12-30).
- Batch 1 is implemented locally on `feat/batch1-trust-fixes`:
  publish/unpublish with readiness + media consent, zero demo/stock
  content, salon identity (logo no longer says restaurant menu),
  men's-first homepage with labelled examples, measured WCAG contrast
  (`npm run check:contrast`, 30 pairs, zero failures), branded AR/EN
  404, legacy template redirect to `/s/atelier-09`, booking flood limits
  + 24h pending expiry, owner-row protection, reserved slugs + 3-salon
  limit, private media buckets with signed URLs, unified public origin
  (canonical/sitemap/robots/JSON-LD/QR), AI guard + per-salon cap +
  usage measurement, local QR (`uqr` MIT), security headers, lockfile,
  `.gitignore`, honest docs.
- Tests: `npm test` offline suite passes (live public-copy check is
  opt-in via `MENUUN_PUBLIC_COPY_URL`); typecheck and production build
  pass locally. Exact counts are in the batch-1 report.

## Pending owner steps (in order)

1. Preview batch 1 locally / approve push.
2. Apply `supabase/migrations/20261230090000_batch1_trust_fixes.sql` in
   the Supabase dashboard of project `kphypflbkbcvgcaupxxm` **before**
   deploying batch-1 code (copy-paste version with ref check is kept
   outside the repo by the owner).
3. Attach `salon.menuun.com` in Vercel + DNS, **then** deploy. Do not
   deploy the code before the domain is attached: canonical/OG/sitemap/QR
   URLs point at `salon.menuun.com` and are dead links until it is attached.
4. Verify publish/unpublish, private media, booking limits and AI cap
   on the live project.

## Unknowns

- Which earlier migrations are actually applied on the live salons
  database (no salon-scoped read token yet).
- Validity of live AI provider keys.
- Logged-in studio behaviour on live data after batch 1 (untested until
  migration + deploy).
- pgTAP suite `supabase/tests/batch1_trust_fixes.test.sql` is written
  but not yet run against a database.
