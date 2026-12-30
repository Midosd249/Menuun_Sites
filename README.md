# Menuun Salons — منصة الصالونات

Menuun Salons is an Arabic-first, bilingual (RTL/LTR) SaaS for barbershops
first, with women's salons fully supported. Each salon gets a public page
(services, team, gallery, hours, booking requests, QR share) and an owner
studio to manage everything and publish/unpublish the page themselves.

- Public origin: **https://salon.menuun.com** (decided 2026-12-30; not yet
  attached in Vercel/DNS). **Launch order — do not reorder:** (1) apply the batch-1 migration, (2) attach `salon.menuun.com` in Vercel + DNS, (3) deploy the batch-1 code. Do not deploy the code before the domain is attached: canonical, Open Graph, sitemap and QR URLs all point at `salon.menuun.com`, so they are dead links until the domain is attached. Every public URL — canonical, Open Graph,
  sitemap, robots, JSON-LD, salon links and QR codes — derives from one
  server variable, `MENUUN_PUBLIC_ORIGIN`, defaulting to
  `https://salon.menuun.com`. (`site.menuun.com` was an earlier name and is
  superseded; do not use it.)
- Database/Auth/Storage: Supabase project ref `kphypflbkbcvgcaupxxm`
  (salons only). The restaurants project `ublxptcqefujkbeepylc` (Menu_V3)
  must never be connected, queried or migrated from this repo.
- Stack: Next.js App Router, React, TypeScript, Supabase (Postgres + RLS),
  Vercel hosting.

## What exists today

- Marketing homepage (men's barbershops first, women's salons included;
  previews labelled as examples).
- Auth (signup/login/password reset), owner studio, salon creation
  (reserved slugs blocked, max 3 active owned salons per account).
- Self-service publish/unpublish with a readiness checklist (name, slug,
  at least one active service, one active team member, one open day) and
  explicit photo/video consent.
- Public salon pages in 3 templates (Forge Men, Atelier, Oasis) showing
  **only the salon's own data** — no demo/stock content; empty sections
  render as honest empty states or are omitted.
- Public booking requests with database-enforced flood limits
  (per phone/salon/IP) and automatic expiry of unconfirmed requests
  after 24 hours.
- Media buckets are private; public pages and studio previews use
  short-lived signed URLs, so unpublishing stops new media access
  (already-issued signed URLs expire within one hour).
- QR codes generated locally in the browser (`uqr`, MIT, zero
  dependencies) — salon URLs never go to a third-party QR service.
- Public AI assistant with a deterministic guard (invented prices,
  durations, discounts, phone numbers or availability claims are
  rejected), a per-salon usage cap (60/hour, 300/day) and usage
  measurement without message content. Without the cap RPC or provider
  keys it serves only the grounded deterministic fallback.
- Security headers (CSP, HSTS, frame denial, referrer/permissions
  policy), Arabic/English branded 404, sitemap including published
  salons, robots excluding private routes.
- No pricing page and no electronic payments yet (deferred by decision;
  no budget allocated).

## Local commands

- `npm install`
- `npm run dev`
- `npm test` (offline; the live public-copy check is opt-in via
  `MENUUN_PUBLIC_COPY_URL`)
- `npm run typecheck`
- `npm run check:contrast` (WCAG contrast pairs, must be zero failures)
- `npm run build`
- `npm start`

## Migrations

SQL migrations live in `supabase/migrations/`. They are applied manually
by the project owner in the Supabase dashboard of project
`kphypflbkbcvgcaupxxm` only — never from this repo automatically, and
never against the restaurants project. Apply a migration **before**
deploying the code that depends on it.

Batch 1 (2026-12-30, `20261230090000_batch1_trust_fixes.sql`) is written
and committed locally but **not yet applied to the live database and not
deployed**; see `PROJECT_STATE.md`.

## Engineering boundaries

- Never trust client-provided user, salon, role or entitlement ids;
  authorization lives in RLS/RPCs.
- Only the salon owner manages members; the owner row cannot be edited,
  deleted or duplicated through the API.
- Never expose service-role credentials or provider secrets in client code.
- No feature, browser result or deployment is considered verified
  without evidence.

## Continuity

- `AGENTS.md` — operating and engineering contract
- `PROJECT_STATE.md` — current verified state and blockers
- `TASKS.md` — open work
- `docs/SESSION_HANDOFF.md` — latest handoff
- `docs/AI_TOOLS_CATALOG_AR.md` — AI tools catalog (read before AI work)
