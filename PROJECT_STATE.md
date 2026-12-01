# Current Authoritative Project State — 2026-12-02

> This section supersedes older October status snapshots below where they conflict. Historical entries are retained as history, not current status. Always re-fetch GitHub, CI, Vercel and Supabase before acting.

## Current verified baseline

- **Repository:** `Midosd249/Menuun_Sites`
- **Default branch:** `main`
- **Main SHA:** `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea`
- **Current phase:** F0 — Repository & Production Baseline (**IN PROGRESS**)
- **Production project:** Vercel `menuun-sites`
- **Latest production deployment:** `dpl_6uePDFYQ2yJfn9SczVDg4CmuEEpf`, state READY, source SHA matches current main.
- **Production alias returned by Vercel:** `https://menuun-sites.vercel.app`
- **Current domain list:** only `menuun-sites.vercel.app` returned; custom Menuun domains are not verified.
- **GitHub branch protection:** disabled at last inspection.
- **Current working documentation branch:** `docs/f0-baseline-and-master-roadmap`.

## Current PR facts

- PR #38 homepage product alignment: MERGED.
- PR #36 bilingual public salon AI assistant: MERGED.
- PR #37 TypeSafe Jev routing: OPEN / DRAFT; branch diverged from main (10 ahead / 1 behind).
- PR #35 social handle normalization: OPEN; branch diverged from main (1 ahead / 2 behind).
- PRs #1–#12 include old stacked or prototype work; no blind merges/closures.

## Current unknowns / blockers

- **VERIFIED:** live Supabase migration ledger contains 15 versions matching the 15 files in main; 12 public application tables have RLS enabled and storage.objects has RLS enabled.
- **VERIFIED:** database contains existing salon/business data (1 salon, 8 appointments, 22 notifications among counted tables); do not treat it as disposable.
- **REVIEW REQUIRED:** active salon members can read all salon notifications under a permissive policy; analytics SECURITY DEFINER RPCs enforce active membership but not manager-only role.
- **UNKNOWN:** full Auth settings, complete schema/grant/trigger drift, and data classification.
- **VERIFIED:** main SHA Static Quality checks and Vercel status are SUCCESS (run 46760636437; deployment dpl_6uePDFYQ2yJfn9SczVDg4CmuEEpf).
- **UNKNOWN:** full current production browser QA and authenticated owner journey.
- **UNKNOWN:** whether every old open PR has unique work not yet represented in main.
- **UNKNOWN:** current live Vercel framework metadata is null in deployment response; investigate before changing project settings.
- **BLOCKED:** database changes until notification/analytics role decisions, complete Auth/schema review and backup/restore readiness are resolved.

## Product and technical boundary

Menuun Sites is an Arabic-first bilingual salon/barbershop and appointment-led business platform. It is a separate application from Menu_V3. Current main declares Next.js 15, React 19, TypeScript, Supabase SSR/client and Playwright. Source declarations do not prove every capability is production-ready.

PR #38 makes the marketing homepage accurately describe the owner workspace and public salon page. Homepage demo previews are illustrative static content, not live owner/customer/appointment data.

PR #36 adds a public salon AI assistant with server-side provider adapters and grounded fallback. The merged description says it cannot mutate appointments. Rate limiting is per serverless instance, not a globally shared limit.

## Authoritative current documents

1. [Current session handoff](docs/SESSION_HANDOFF_CURRENT.md)
2. [F0 repository and production baseline](docs/reports/F0_REPOSITORY_BASELINE_2026-12-02.md)
3. [Master execution plan F0–F9](docs/roadmap/MASTER_EXECUTION_PLAN.md)
4. [Active plan](PLAN.md)
5. [Current task queue](TASKS.md)
6. [Session protocol](SESSION_PROTOCOL.md)

## Historical records

The older October entries below remain as historical evidence. Their branch names, commit SHAs, migration statements, deployment IDs and next-task descriptions must not be reused as current truth without re-verification.

---



## F0 evidence update — 2026-12-02

The current F0 baseline report addendum is authoritative for Supabase and PR disposition.

- Supabase project `Menuun_Site` / `kphypflbkbcvgcaupxxm`: ACTIVE_HEALTHY; PostgreSQL 17.11.0.003; ap-northeast-2.
- Live migration ledger: 15 versions matching all 15 main migration files.
- RLS enabled on all 12 public app tables and `storage.objects`.
- Existing business data is present: 1 salon, 1 membership, 6 services, 3 barbers, 8 appointments, 11 media assets, 1 settings row and 22 notifications. Treat as potentially meaningful data.
- Review items: notification SELECT policy allows all active salon members to read salon notifications; three authenticated SECURITY DEFINER analytics RPCs check membership but do not impose manager-only role. No exploit confirmed; role policy and regression tests required.
- Full Auth settings and complete object/grant/trigger drift remain UNKNOWN.
- Main checks run `46760636437`: both Static Quality jobs SUCCESS. Vercel production deployment `dpl_6uePDFYQ2yJfn9SczVDg4CmuEEpf` matches main SHA.
- Open PR inventory: #1, #2, #3, #5, #8, #10, #11, #12, #35, #37, #39. PR #35 and #37 are unique candidates needing rebase/review; historical #1–#12 stacks must not be merged wholesale; #39 is documentation-only and still open.
- PR #39 current head `42da210ba2768eeff7ba63967215e81d4e2f69a2`, both Static Quality jobs passed in run `46762297938`.
- Browser QA remains UNKNOWN because browser connector was unavailable.
- No production/database writes, migrations, setting changes, merges or PR closures were performed.


## Latest execution state — 2026-12-02

- PR #39 remains OPEN and unmerged; current head before this task-queue update was d9f2a620d28c5e569c7b5f7e8f89a32ba0d6c606. Re-fetch the final PR head after all documentation commits.
- Exact PR-head workflow run 46766033337 passed both app-quality and inline-js-and-assets. Main run 46760636437 passed both jobs; production Vercel status is SUCCESS for deployment dpl_6uePDFYQ2yJfn9SczVDg4CmuEEpf at main SHA 4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea.
- Production HTTP-only checks returned 200 for homepage, public salon page, login and signup. Anonymous /owner/ resolved to /login. These are HTTP route checks, not visual/browser or authenticated workflow tests.
- Opera browser connector is currently disconnected; visual/mobile/keyboard/console/English LTR QA is BLOCKED.
- Fresh Supabase catalog counts: 12 public app tables with RLS, 8 public + 10 private functions, 10 non-internal public triggers, 42 public policies, 12 Storage policies, 82 public constraints, 42 public indexes and 0 public views/materialized views. 15 migration ledger entries match 15 migration files by version/name.
- The earlier report's public trigger count of 12 is superseded by the fresh count of 10.
- Analytics SECURITY DEFINER role scope and broad notifications SELECT policy remain review items. Do not change live SQL without role decisions, tests, drift reconciliation and explicit approval.
- Full Auth configuration and exhaustive migration-to-object drift comparison remain UNKNOWN/OPEN. F0 remains IN PROGRESS.
- No application code, SQL, data, Auth/Storage settings, domain, production deployment, merge or PR closure was changed.

See docs/SESSION_HANDOFF_CURRENT.md and docs/reports/F0_REPOSITORY_BASELINE_2026-12-02.md for the full evidence and exact remaining gates.


## Fresh read-only audit — 2026-12-02

- Supabase issue checks are complete for security, performance and health. Three authenticated-executable SECURITY DEFINER analytics RPCs, two permissive notifications SELECT policies, and 18 unused-index informational findings were returned.
- The analytics RPCs explicitly use active-membership authorization, not the owner/manager helper. Notification policies combine permissively with OR semantics, so the active-member policy broadens access beyond direct recipients/managers.
- Analytics and notification audience decisions remain **BLOCKED / OWNER DECISION REQUIRED**. No database changes were made.
- The leaked-password-protection warning reappeared but remains **CLOSED BY OWNER** due to the current Free-plan limitation; do not reopen or recommend upgrade.
- PR #39 remains OPEN/unmerged at head `fc513c24fd0aaf1cf655c2e1c5d64045e9364d1c`; exact-head run `46767844626` SUCCESS. Do not merge without explicit approval because it includes Vercel Git deployment behavior.
- F0 remains IN PROGRESS. Full semantic drift, Auth settings, browser QA and historical PR disposition remain unresolved.
