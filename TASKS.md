# Tasks — Menuun Salons

Updated 2026-12-30. Domain: `salon.menuun.com` (via
`MENUUN_PUBLIC_ORIGIN`, not yet attached). Supabase salons ref:
`kphypflbkbcvgcaupxxm` only.

## Done locally (batch 1, branch `feat/batch1-trust-fixes`, not pushed)

- [x] Self-service publish/unpublish + readiness checklist + media consent
- [x] Zero demo/stock content on public salon pages; examples labelled
- [x] Salon identity in logo/copy; men's-first homepage, women's included
- [x] WCAG contrast measured (`npm run check:contrast`), zero failures
- [x] Branded Arabic/English 404
- [x] Legacy Atelier template redirect to `/s/atelier-09`; dead
      `/api/supabase-config` route removed
- [x] Booking flood limits (phone/salon/IP) + 24h pending expiry (migration)
- [x] Owner protection in member policies + trigger (migration)
- [x] Reserved slugs + max 3 active owned salons (UI + migration)
- [x] Private media buckets + signed URLs; consent before upload/publish
- [x] Canonical/sitemap/robots/JSON-LD/QR on `salon.menuun.com` origin
- [x] AI deterministic guard + per-salon cap + usage measurement
- [x] Local QR generation (`uqr`, MIT)
- [x] Security headers, lockfile, `.gitignore`, honest docs

## Waiting on owner

- [ ] Preview batch 1 and approve push/merge
- [ ] Apply batch-1 migration on `kphypflbkbcvgcaupxxm` before deploy
- [ ] Deploy, then attach `salon.menuun.com` (Vercel + DNS)
- [ ] Live verification: publish/unpublish, media privacy, booking
      limits, AI cap, studio on real account

## Later batches (not started)

- [ ] Appointments depth (client self-service reschedule/cancel)
- [ ] Activation/selling flow and pricing decision
- [ ] Deposits/payments — deferred, no budget currently
- [ ] Push notifications, loyalty, reports
- [ ] Run pgTAP suite against a local/staging database
