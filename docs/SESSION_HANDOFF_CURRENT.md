# Menuun Sites — Current Session Handoff

**Last updated:** 2026-12-02  
**Repository:** `Midosd249/Menuun_Sites`  
**Current verified main:** `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea`  
**Current working branch for documentation:** `docs/f0-baseline-and-master-roadmap`  
**Active phase:** F0 — Repository & Production Baseline (IN PROGRESS)

This file is the entry point for every new ChatGPT conversation working on Menuun Sites. It is not permission to perform production, database or account changes. Always re-fetch current state before acting.

## 1. Read first

Read these files in order:
1. `AGENTS.md`
2. `docs/SESSION_HANDOFF_CURRENT.md` (this file)
3. `docs/reports/F0_REPOSITORY_BASELINE_2026-12-02.md`
4. `docs/roadmap/MASTER_EXECUTION_PLAN.md`
5. `PROJECT_STATE.md`
6. `PLAN.md`
7. `TASKS.md`
8. `SESSION_PROTOCOL.md`
9. `docs/architecture/nextjs-platform-architecture.md`
10. `docs/ops/ci-policy.md`
11. Relevant source, tests, SQL migrations and latest PR diffs for the requested task.

If the current repository has changed since this handoff, the current GitHub main branch and latest direct tool evidence override this document.

## 2. Product identity and repository boundaries

- Product: Menuun Sites.
- Purpose: Arabic-first, bilingual digital presence and appointment platform for salons, barbershops and other appointment-led service businesses.
- Repository: `Midosd249/Menuun_Sites`.
- Production project: Vercel `menuun-sites`.
- Current production alias recorded by Vercel: `https://menuun-sites.vercel.app`.
- Separate repository: `Midosd249/Menu_V3`. Never merge the codebases or share databases directly.
- Use Menu_V3 as a read-only engineering reference only when the specific pattern is relevant.
- AI Agent Foundation is a process/security reference, not automatically a runtime dependency.

## 3. Last known verified baseline

### GitHub
- Default branch: `main`.
- Main SHA: `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea`.
- Last main commit date from GitHub: 2026-11-05 03:39:37 UTC.
- PR #38 merged: homepage aligned to actual owner/public salon product.
- PR #36 merged: bilingual public salon AI assistant.
- PR #37 open draft: TypeSafe Jev routing; branch diverged from main (10 ahead / 1 behind).
- PR #35 open: owner social handle normalization; branch diverged from main (1 ahead / 2 behind).
- PRs #1–#12 include older stacked/historical work. Do not merge or close them blindly.
- GitHub reported main branch protection disabled at last inspection.

### Stack
- Next.js 15.5.x, React 19, TypeScript 5.8.x.
- Supabase JS 2.117.3 and Supabase SSR 0.12.7.
- Playwright 1.55.x.
- Current scripts: `npm test`, `npm run typecheck`, `npm run build`, `npm run test:e2e`.

### Vercel
- Team: `midosd2s-projects`, plan reported as Hobby.
- Project ID: `prj_Dk7gCGFFPQhxK45qFA0R1njT6a1S`.
- Latest production deployment: `dpl_6uePDFYQ2yJfn9SczVDg4CmuEEpf`, READY.
- Deployment SHA matches main: `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea`.
- Production alias: `menuun-sites.vercel.app`.
- Only this Vercel default domain was returned by the project domain list; custom Menuun domains are not verified.
- Deployment metadata returned `framework: null`; investigate only after reading current project settings/config evidence.
- A previous README note records a daily deployment quota HTTP 402. Avoid unnecessary Preview deployments.

### Supabase
- Migration files exist in Git.
- Live migration ledger, schema, RLS, grants, Storage and Auth state were NOT inspected in the latest baseline.
- Do not apply SQL or migrations until F0.5 read-only reconciliation is completed and a separate change is approved.

## 4. Immediate task

Continue F0, not feature implementation:
1. Retrieve exact GitHub check suite / workflow runs for main SHA.
2. Connect to the correct Supabase project and perform read-only migration/schema/RLS/Storage/Auth inspection.
3. Inspect all open PR diffs and classify each as complete, unique, superseded, risky or blocked.
4. Map current product journeys to source, tests, CI and production evidence.
5. Run production browser smoke only if safe and available; do not create a new Vercel deployment solely for this.
6. Update the F0 report and project state with exact evidence.
7. Close F0 only when all exit criteria in the master plan are satisfied.

## 5. Hard constraints

- No direct commits to main.
- Fresh task branch from latest main for each task.
- Squash merges only.
- No PR merge or closure without exact diff review and explicit disposition.
- No production deploy, Vercel settings change, DNS/domain change, Supabase migration, SQL write, Auth/Storage change, destructive action or paid-resource creation without explicit approval.
- No secrets in chat, docs, commits, test output or logs.
- Do not claim a feature is live based on a branch PR description alone.
- Do not treat a migration file as proof of an applied migration.
- Do not treat HTTP 200 as proof of an end-to-end workflow.
- Do not claim AI can book/manage appointments unless the implementation and tests prove it.
- Respect Vercel Hobby quotas; group work to minimize deployment count.
- Do not require OpenCode. Use the connected GitHub and other authorized tools directly when available.

## 6. Evidence language

Use exactly these labels:
- `VERIFIED`
- `INFERRED`
- `PROPOSED`
- `UNKNOWN`
- `BLOCKED`

Every important status claim must be tied to one of:
- GitHub source / commit / PR / diff.
- Test output.
- Exact CI run and SHA.
- Vercel deployment record and SHA.
- Read-only Supabase output.
- Browser evidence with route, viewport and result.

## 7. New-chat instruction prompt

Copy the prompt below into a new conversation:

> Continue the existing Menuun Sites project. Repository: `Midosd249/Menuun_Sites`. Do not confuse it with `Menu_V3`; they are separate applications.
>
> First read `AGENTS.md`, `docs/SESSION_HANDOFF_CURRENT.md`, `docs/reports/F0_REPOSITORY_BASELINE_2026-12-02.md`, `docs/roadmap/MASTER_EXECUTION_PLAN.md`, `PROJECT_STATE.md`, `PLAN.md`, `TASKS.md`, and `SESSION_PROTOCOL.md`.
>
> Then re-fetch current GitHub main SHA, open PRs and diffs, exact CI checks, Vercel deployment/domain state, and read-only Supabase state. Never trust old chat memory or stale docs over live repository evidence. Label findings `VERIFIED`, `INFERRED`, `PROPOSED`, `UNKNOWN`, or `BLOCKED`.
>
> The active phase is F0 (Repository & Production Baseline), not a new feature sprint. The latest known main SHA is `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea`; recheck it before acting. Latest known Vercel production deployment `dpl_6uePDFYQ2yJfn9SczVDg4CmuEEpf` was READY for that exact SHA, with alias `menuun-sites.vercel.app`. Live Supabase migration/schema/RLS/Auth/Storage state remains UNKNOWN.
>
> Do not merge/close PRs, deploy, change domains/settings, apply SQL/migrations, mutate production data, create paid resources, or expose secrets without explicit approval. Do not require OpenCode. Continue with connected GitHub/Supabase/Vercel tools if available, complete all safe read-only work, update the durable docs, and report exact evidence and next action.

## 8. Update discipline

After every meaningful task:
- Update this handoff.
- Update `PROJECT_STATE.md`, `PLAN.md` and `TASKS.md`.
- Update the F0 report or create a dated milestone report.
- Record commit SHA, PR number, workflow IDs, deployment IDs and database migration status.
- Clearly state what was not done.
- Keep previous reports as historical evidence; do not rewrite history.


## 9. Documentation-only Vercel deployment note

Vercel Git integration initially generated multiple Preview deployment records for the documentation branch. One early docs Preview reached READY (`dpl_2QqZn9MviGbu3cMamrV8RCCMxd1o`); eight queued/building records were canceled. The branch's `vercel.json` now includes `"docs/*": false` under `git.deploymentEnabled` to prevent future docs-branch Preview builds. No Production deployment or project dashboard setting was changed. Avoid creating docs Preview deployments.


## 10. Supabase read-only evidence added 2026-12-02

- Project: `Menuun_Site`, ref `kphypflbkbcvgcaupxxm`, `ACTIVE_HEALTHY`, PostgreSQL 17.11.0.003, region `ap-northeast-2`.
- Live migration ledger has 15 versions and matches the 15 migration files currently on main.
- 12 public application tables have RLS enabled; `storage.objects` also has RLS enabled.
- Storage buckets: `salon-media` is private; `salon-public-media` and `salon-public-video` are public.
- Database is not empty: read-only counts include 1 salon, 1 membership, 6 services, 3 barbers, 8 appointments, 11 media assets, 1 site-settings row and 22 notifications. No row contents or customer PII were read.
- Review required: all active salon members can read all salon notifications under a permissive SELECT policy; financial analytics SECURITY DEFINER RPCs check active membership but not manager-only role. This is a role/privacy policy decision requiring review and tests, not a confirmed exploit.
- Supabase linter warnings: leaked-password protection disabled; three authenticated-executable SECURITY DEFINER analytics functions; multiple permissive notifications SELECT policies; 18 unused-index informational findings.
- Auth settings are not fully inspected. No SQL writes, migrations, Auth/Storage setting changes or data mutations were performed.

## 11. Current GitHub checks

- Main SHA `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea`: both Static Quality jobs SUCCESS in run `46760636437`; combined status SUCCESS; Vercel status SUCCESS for production deployment `dpl_6uePDFYQ2yJfn9SczVDg4CmuEEpf`.
- PR #39 current head `84b2395726aebfd015c6d3884e7cc646e01b8425`: both Static Quality jobs succeeded in runs `46761433035` and `46761439203`.
- Current PR #39 remains open; no merge performed.


## 12. Current verified Supabase + PR disposition update (2026-12-02)

Use the F0 addendum in `docs/reports/F0_REPOSITORY_BASELINE_2026-12-02.md` as the authoritative current record. It supersedes the older Supabase UNKNOWN statements and the previous incomplete PR disposition in this handoff.

- Supabase project `Menuun_Site` (`kphypflbkbcvgcaupxxm`) is ACTIVE_HEALTHY; PostgreSQL 17.11.0.003, ap-northeast-2.
- All 15 live migration ledger entries match the 15 migration files in main. All 12 public app tables and `storage.objects` have RLS enabled.
- Existing data counts: 1 salon, 1 membership, 6 services, 3 barbers, 8 appointments, 11 media assets, 1 site settings, 22 notifications. Do not assume this is disposable or read row-level PII.
- Notification SELECT policy is broader than recipient-only; analytics SECURITY DEFINER RPCs check active membership but not owner/manager role. Treat both as role/privacy review items, not confirmed exploits.
- Full Auth settings and complete schema/grant/trigger drift remain UNKNOWN. No SQL writes, migrations, Auth/Storage changes or data mutations were performed.
- Open PRs currently identified: #1, #2, #3, #5, #8, #10, #11, #12, #35, #37, #39. PR #35 is a relevant owner social-handle fix candidate; #37 is a unique Jev routing candidate requiring rebase and live provider smoke; #1–#12 are historical stacked branches and must not be merged wholesale; #39 is the documentation PR.
- Main SHA remains `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea`; run `46760636437` checks passed; production Vercel deployment `dpl_6uePDFYQ2yJfn9SczVDg4CmuEEpf` matches main.
- Documentation PR #39 head `42da210ba2768eeff7ba63967215e81d4e2f69a2`; checks passed in run `46762297938`; PR remains open and unmerged.
- Browser QA was not completed because the connected browser session was unavailable. Do not claim current visual/browser QA.

### Next exact actions
1. Complete read-only Auth configuration inspection and role matrix review.
2. Build feature-to-source/test/CI/production evidence matrix.
3. Run production browser smoke only when browser connection is available; do not trigger a Vercel deployment.
4. Finalize F0 closure report; only then select F1/F2/F3 work based on evidence.


### 13. Additional Supabase metadata — 2026-12-02
- Installed extensions: btree_gist, pg_stat_statements, pgcrypto, plpgsql, supabase_vault, uuid-ossp.
- Twelve public triggers found, including appointment update guard, lifecycle notification, appointment event recording, and updated_at triggers.
- Public grants inventory was read; public-facing anon SELECT grants are on salons/services/barbers/barber_services/business_hours/media_assets. RLS still governs row access.
- No Supabase branches or Edge Functions returned. Cron metadata remains UNKNOWN (cron.job relation not present); full Auth settings remain UNKNOWN.


## 14. Latest F0 verification refresh — 2026-12-02

- PR #39 exact head `d9dda7f16c3fb216d1e0c889ec4c78a66f4415cc`; both Static Quality runs `46764695176` and `46764689703` SUCCESS. PR remains open, unmerged, and main unchanged.
- Current open PR inventory includes #1, #2, #3, #4, #5, #8, #10, #11, #12, #35, #37, #39. #4 is a separate SIMT prototype based on obsolete `analysis/grok-workspace-review`; do not merge it into the current app.
- PR #35 remains a small port candidate for social-handle normalization. PR #37 remains Draft; local QA/Preview recorded in its description, but live external provider request remains unverified.
- Live Supabase advisors: one leaked-password-protection Auth warning; three authenticated SECURITY DEFINER analytics functions; 18 unused-index info findings; one multiple-permissive notification policy warning; no health findings.
- Confirmed role mismatch: Owner workspace only loads owner/manager memberships, but analytics SECURITY DEFINER RPCs check active membership only. Existing analytics SQL test covers owner and outsider, not receptionist/staff.
- Confirmed notification policy mismatch: recipient-or-manager SELECT policy overlaps with all-active-salon-members SELECT policy. PostgreSQL OR semantics make the broad member policy decisive.
- Recommended next security patch: add role-specific tests, then tighten analytics RPC and notification policy only after intended roles are confirmed; no production SQL changes during F0.
- Auth settings remain UNKNOWN because available Supabase tools expose project/database metadata but not Auth configuration. Production browser smoke also remains unperformed.
- No code/SQL/data/config/PR/production changes occurred during this refresh.


---

## 15. Latest execution refresh — 2026-12-02

This section is the newest authoritative handoff and supersedes older counts/statuses above where they conflict.

### GitHub
- PR #39 remains OPEN and unmerged.
- Exact PR head: d9f2a620d28c5e569c7b5f7e8f89a32ba0d6c606.
- Exact-head workflow run 46766033337: SUCCESS. Both app-quality and inline-js-and-assets jobs passed.
- Main remains 4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea; run 46760636437 has both Static Quality jobs SUCCESS; Vercel status SUCCESS for production deployment dpl_6uePDFYQ2yJfn9SczVDg4CmuEEpf.
- PR #39 diff contains 10 documentation/configuration files; no application source or SQL migration files. Do not merge until the owner explicitly approves because the PR also changes vercel.json Git deployment behavior.

### Production HTTP-only smoke
Read-only Vercel fetch:
- /: HTTP 200; HTML is lang=ar, dir=rtl; homepage content present.
- /s/atelier-09: HTTP 200; public salon HTML present in Arabic RTL.
- /login/: HTTP 200.
- /owner/: anonymous response is served through matched route /login.
- /signup/: HTTP 200; this does not prove signup is enabled.
- These are HTTP/server-rendered evidence only, not visual or interaction tests.

### Browser
- Opera Browser Connector returned Browser not connected.
- Mark screenshots, mobile viewport, English LTR, keyboard, console/network and authenticated interaction tests BLOCKED until browser reconnects. Do not describe HTTP fetch as browser QA.

### Supabase refresh
- Project Menuun_Site, ref kphypflbkbcvgcaupxxm, ACTIVE_HEALTHY, PostgreSQL 17.11.0.003, ap-northeast-2.
- 15 live migration ledger entries match 15 migration files by version/name.
- 12 public application tables, all 12 RLS-enabled.
- Current catalog counts: 8 public functions, 10 private functions, 10 non-internal public triggers, 42 public policies, 12 Storage policies, 82 public constraints, 42 public indexes, 0 public views/materialized views.
- The previous report's count of 12 public triggers is superseded by the fresh count of 10.
- Notifications still have two SELECT policies; broad active-member policy remains. Analytics SECURITY DEFINER functions still use active-membership rather than owner/manager-only guard.
- Full object-definition drift comparison and Auth settings remain UNKNOWN. No SQL writes, migrations, data reads beyond metadata/counts, or Auth/Storage changes.

### Next safe actions
1. Finish source-to-test-to-live feature evidence using GitHub main files and exact CI history.
2. Continue read-only schema comparison only where canonical migration/source evidence can be compared reliably; do not infer drift from counts alone.
3. Keep F0 open until Auth evidence, role decisions/tests, browser QA, and final drift review are resolved or explicitly accepted as deferred by the owner.
4. Do not implement or deploy analytics/notification policy changes in F0. Do not merge PR #39 without explicit owner approval.


### Additional migration/test reconciliation — 2026-12-02
- All 15 migration SQL files were fetched from current main and compared by object name with live catalogs.
- Exact name parity: 12/12 public application tables, 42/42 public policies, 12/12 Storage policies, 10/10 public triggers, and all 20 explicit migration-created public indexes exist. Live public index count is 42 because 22 additional indexes back primary/unique/exclusion constraints.
- Live functions total 18 (8 public, 10 private); full signature/body/security/schema-move comparison remains open. Do not infer a function drift from name-only parsing because early functions move into private schema and later migrations replace or overload functions.
- Remaining semantic drift comparison: all columns/defaults/generated expressions/checks/FKs/exclusion constraints, table and column grants, function bodies/SECURITY DEFINER/search_path/ACLs, trigger-to-function bindings, realtime publication membership, and Storage bucket limits/MIME settings.
- Test audit: tenant_authorization.test.sql covers owner/manager/receptionist/inactive/outsider and cross-tenant service mutations; owner_analytics_details.test.sql only covers owner success + outsider denial; notification_payload.test.sql covers payload/trigger shape but not SELECT authorization. Analytics and notifications need explicit role-audience decisions and role-matrix tests.


### Column-name comparison refresh — 2026-12-02
- Parsed all public CREATE TABLE blocks and subsequent ALTER TABLE ADD COLUMN statements across the 15 migrations and compared them with live information_schema.columns.
- Exact name parity: 145/145 expected public application column names across 12 tables; no missing/extra names detected.
- Types, nullability, defaults, generated expressions, constraints and grants still require semantic comparison; do not claim full schema drift closure.


---

## 16. Fresh Supabase authorization/linter refresh — 2026-12-02

- **VERIFIED:** Supabase project `Menuun_Site` (`kphypflbkbcvgcaupxxm`) remains `ACTIVE_HEALTHY`, PostgreSQL 17.11.0.003, `ap-northeast-2`; 15 live migration versions still match the 15 migration files by version/name; all 12 public application tables have RLS enabled.
- **VERIFIED:** Supabase issue checks report complete security/performance/health coverage. Current findings include three authenticated-executable SECURITY DEFINER analytics RPCs, two permissive authenticated SELECT policies on notifications, and 18 unused-index informational findings.
- **OWNER DECISION PRESERVED:** leaked-password protection appeared again in the linter. The owner previously closed this item because it is unavailable on the current Free plan. Do not reopen it or recommend an upgrade.
- **VERIFIED:** all three analytics RPC definitions check active membership through `private.is_salon_member`, not owner/manager through `private.is_salon_manager`. Each is SECURITY DEFINER with empty search_path and executable by authenticated/service_role.
- **VERIFIED:** notification SELECT policies are recipient-or-manager AND all-active-members as two PERMISSIVE policies; effective access is their OR, so any active member can read all salon notifications.
- **BLOCKED:** no role-matrix implementation until the owner confirms analytics and notification audiences. No SQL/migration/database change was made.
- **LIMIT:** a verbose table-list row-estimate field conflicted with earlier exact counts; do not use that estimate to claim business data is absent. Treat existing salon/appointment records as potentially meaningful.
- PR #39 remains OPEN and unmerged at head `fc513c24fd0aaf1cf655c2e1c5d64045e9364d1c`. Exact-head run `46767844626` is SUCCESS. Main and production state remain as previously verified; no deployment or merge was performed.
- **F0 remains IN PROGRESS.** Remaining gates: owner role decisions, Auth dashboard evidence, browser visual/interaction QA, complete semantic schema/grant/function/trigger/storage comparison, and historical PR disposition.

