# F0 — Repository & Production Baseline

**Assessment date:** 2026-12-02  
**Repository:** `Midosd249/Menuun_Sites`  
**Default branch:** `main`  
**Baseline commit:** `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea`  
**Assessment branch:** `docs/f0-baseline-and-master-roadmap`  
**Scope:** Read-only repository, PR, GitHub and Vercel inspection plus documentation planning.  
**Not performed:** application code changes, database queries or writes, Supabase configuration changes, migrations, Vercel configuration changes, deployment, domain/DNS changes, PR merges, or PR closures.

## 1. Executive assessment

Menuun Sites has moved materially beyond the old Phase 1-only description in several respects. The current main branch includes a Next.js 15 / React 19 application, a protected owner workspace foundation, public salon pages and appointment-request/availability paths, owner-facing media/social functionality, owner analytics-related work, and a bilingual public salon AI assistant. PR #36 is merged and PR #38 is merged. The marketing homepage was aligned to the actual product in PR #38.

The repository's continuity documents have not kept pace with this progress. In particular, `PROJECT_STATE.md`, `PLAN.md`, `TASKS.md`, and `docs/SESSION_HANDOFF.md` contain older October snapshots and instructions that no longer describe the December baseline. This is a material continuity risk: a new session could repeat completed work, reopen obsolete work, or assume that staged migrations are applied.

**Overall status:**
- **VERIFIED:** main is at `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea`; latest recorded production deployment is READY for that exact SHA.
- **VERIFIED:** the Vercel project is linked to this repository and the production alias is `menuun-sites.vercel.app`.
- **VERIFIED:** the public marketing homepage was merged through PR #38; the bilingual salon AI assistant was merged through PR #36.
- **VERIFIED:** PR #37 and PR #35 remain open; both branches have diverged from main.
- **VERIFIED:** old stacked PRs #5, #8, #10, #11 and #12 remain open as drafts and are not based on current main.
- **VERIFIED:** GitHub reports main as unprotected; branch protection / required checks are not enforced by GitHub branch protection at the time of inspection.
- **UNKNOWN:** actual live Supabase migration history, deployed schema, RLS policies, Storage bucket state, and current Auth settings.
- **UNKNOWN:** current real customer/tenant count, successful real-world appointment completion, email deliverability, payment settlement, and commercial readiness.
- **UNKNOWN:** current live Vercel framework metadata; the deployment API returned `framework: null` even though the repository uses Next.js and `vercel.json` should be checked as the source configuration.
- **NOT VERIFIED:** fresh browser-based visual QA of the current production homepage and authenticated owner flows in this assessment.

## 2. Repository and source baseline

### 2.1 Repository metadata

| Item | Finding | Evidence |
|---|---|---|
| Repository | `Midosd249/Menuun_Sites` | GitHub repository metadata |
| Visibility | Public | GitHub repository metadata |
| Default branch | `main` | GitHub repository metadata |
| Main SHA | `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea` | GitHub branch API |
| Main commit date | 2026-11-05 03:39:37 UTC | GitHub branch API |
| Main commit message | `feat: align Menuun homepage with the live owner product` | GitHub commit metadata |
| GitHub repository permissions | Admin / maintain / push available to connected identity | GitHub repository metadata |
| Branch protection | Disabled / not configured | GitHub branch API reports `protected: false` and protection disabled |
| Repository archive status | Not archived | GitHub repository metadata |

The main commit is signed and GitHub reports its signature as valid.

### 2.2 Technology baseline

**VERIFIED from current main's `package.json`:**
- Next.js `^15.5.4`
- React / React DOM `^19.1.0`
- TypeScript `^5.8.3`
- Supabase JS `2.117.3`
- Supabase SSR `0.12.7`
- Playwright `^1.55.0`
- Node test runner via `node --test`

Scripts:
- `npm test`
- `npm run typecheck`
- `npm run build`
- `npm run test:e2e`

The active build script copies static assets, runs TypeScript checking, and runs the Next.js build.

**Important distinction:** package dependencies and source configuration prove what is declared in Git. They do not prove the production runtime, environment variables, database schema, or every feature's operational behavior.

### 2.3 Product structure and scope visible in repository

The README and current merged PR descriptions establish the intended product as an Arabic-first, bilingual platform for salons, barbershops, and appointment-led service businesses. Its product surfaces include:
1. Public Menuun marketing website.
2. Public salon/business pages.
3. Authenticated owner workspace.
4. Appointment availability and request workflow.
5. Owner media and social-link management.
6. Public salon AI assistant.
7. Platform operations surface as a separately authorized future/controlled surface.

The README explicitly warns that identity is not equivalent to tenant membership, that secrets must remain server-side, and that database/auth/RLS behavior must be verified before enabling signup. Those boundaries remain binding.

### 2.4 Product truth and homepage

PR #38 is merged. It aligned the public homepage with the owner workspace and customer-facing salon page, including bilingual copy, product sections, template labels, responsive/interaction tests, accessibility semantics, and SEO metadata.

PR #38 explicitly states that homepage previews are static CSS/HTML with illustrative sample content; they do not fetch live owner, customer, or appointment data. It also explicitly avoids claims of online payment gateway support, fabricated testimonials, adoption counts, ratings, or operating metrics.

**Do not confuse homepage product previews with live application functionality.**

### 2.5 AI assistant

PR #36 is merged. Its description documents:
- Bilingual floating assistant on public salon pages.
- Server-side provider adapters.
- Bounded request/message/output sizes.
- Sequential provider fallback within a shared 11-second budget.
- In-memory per-instance rate limiting.
- Grounded fallback responses using published salon data.
- Explicit boundary: the assistant cannot create, modify, confirm, or cancel appointments.

The merged PR description also records limitations:
- Per-instance rate limiting is not a globally shared limit.
- Historical provider diagnostics are time-bound and do not prove current credentials.
- A successful user preview does not prove every provider credential/model works.
- A direct runtime test of the currency formatter was still recommended.

PR #37 adds TypeSafe Jev provider selection/routing but remains an open draft. Its branch is 10 commits ahead and 1 behind main, with a divergent history. It reports a READY Preview for its exact head but explicitly says a real provider-backed request against a known published salon using current configured credentials remains unverified. Do not merge it solely because its CI/Preview was reported green.

## 3. GitHub pull request inventory

The following is the current inventory of relevant open PRs found during this assessment.

| PR | Current state | Base / branch condition | Initial disposition |
|---|---|---|---|
| #38 Homepage product alignment | Merged | Main contains merge commit `4d80f9e...` | **VERIFIED COMPLETE** |
| #36 Public salon AI assistant | Merged | Main contains merge commit `81248b3...` | **VERIFIED MERGED; runtime limits remain** |
| #37 TypeSafe Jev provider routing | Open, Draft | 10 commits ahead, 1 behind; diverged | **REVIEW / REBASE DECISION REQUIRED** |
| #35 Owner social handle normalization | Open, Ready for review | 1 commit ahead, 2 behind; diverged | **REVIEW / REBASE DECISION REQUIRED** |
| #5 Next.js migration | Open, Draft | Historical stacked branch; base is not current main | **LIKELY SUPERSEDED; verify before closure** |
| #8 Supabase SSR auth foundation | Open, Draft | Stacked on historical PR #5 line | **LIKELY SUPERSEDED BY MAIN; verify exact diff** |
| #10 Tenant RLS integration foundation | Open, Draft | Stacked on historical PR #8 line | **LIKELY SUPERSEDED BY MAIN; verify exact diff** |
| #11 First data-driven salon template | Open, Draft | Stacked on historical PR #10 line | **LIKELY SUPERSEDED BY MAIN; verify exact diff** |
| #12 QR destinations + WhatsApp booking | Open, Draft | Stacked on historical PR #11 line | **LIKELY SUPERSEDED BY MAIN; verify exact diff** |
| #4 SIMT barber showcase | Open | Historical prototype branch | **ARCHIVE / CLOSE ONLY AFTER DIFF REVIEW** |
| #3 SIMT design polish | Open | Stacked prototype branch | **ARCHIVE / CLOSE ONLY AFTER DIFF REVIEW** |
| #2 Salon vertical slice | Open, Draft | Historical prototype branch | **ARCHIVE / CLOSE ONLY AFTER DIFF REVIEW** |
| #1 Engineering foundation | Open | Historical bootstrap branch | **ARCHIVE / CLOSE ONLY AFTER DIFF REVIEW** |

This is a disposition proposal, not an instruction to close or merge any PR. The old stacked PRs should be checked for unique commits and unique changes before closure. The repository's own operating contract says to preserve archive branch tips and never merge old long-lived branches into main.

### 3.1 PR #37 comparison

- PR head: `85938008d206db3c225e93fc7696e0ac7febeba9`
- Main: `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea`
- Compare status: `diverged`
- PR head: 10 commits ahead, 1 behind
- Files reported by compare: public salon assistant route, owner media editor, AI documentation, booking realtime E2E, AI assistant contract tests.

Required next action: inspect the current diff and review the single main-side commit before deciding whether to update/rebase the branch. Re-run the full required CI on the exact final head. Then perform one live assistant smoke test using an actual published salon and configured provider; never expose keys or log user prompts/answers.

### 3.2 PR #35 comparison

- PR head: `c59884d14ebadc196b33a50aa0b166308fd637e0`
- Main: `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea`
- Compare status: `diverged`
- PR head: 1 commit ahead, 2 behind
- Changed files: `app/owner/media-editor.tsx`, `tests/owner-copy-safety.test.mjs`.

Required next action: inspect whether the current main already contains the intended normalizer or whether this one-commit fix remains unique. Rebase/update only after confirming the exact behavior and tests. If main already contains the behavior, close as superseded with a precise explanation rather than merging duplicate history.

## 4. Vercel production baseline

### 4.1 Linked project

**VERIFIED:**
- Team: `midosd2s-projects`
- Plan reported by Vercel context: `hobby`
- Project: `menuun-sites`
- Project ID: `prj_Dk7gCGFFPQhxK45qFA0R1njT6a1S`
- Git source: `Midosd249/Menuun_Sites`

### 4.2 Latest production deployment returned by Vercel

| Field | Value |
|---|---|
| Deployment ID | `dpl_6uePDFYQ2yJfn9SczVDg4CmuEEpf` |
| State | `READY` |
| Target | `production` |
| Created | 2026-11-05 (UTC timestamp from Vercel record) |
| Git branch | `main` |
| Git SHA | `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea` |
| Deployment URL | `menuun-sites-q5qb90ezc-midosd2s-projects.vercel.app` |
| Production alias | `menuun-sites.vercel.app` |

The deployment record's Git SHA exactly matches the current main SHA. This is strong deployment-source evidence, but does not substitute for fresh browser-based functional QA.

### 4.3 Domains

The Vercel project domain list returned only:
- `menuun-sites.vercel.app` — verified.

**UNKNOWN / NOT CONFIGURED IN RETURNED PROJECT DOMAIN LIST:**
- `site.menuun.com`
- `menuun.com`
- `www.menuun.com)

Do not change DNS, custom domains, Supabase redirect allowlists, or production origin without a separately approved domain rollout plan.

### 4.4 Vercel metadata and deployment budget

The deployment API returned `framework: null` at project metadata level. This is inconsistent with the repository's Next.js source and configuration intent and should be investigated as a configuration/evidence discrepancy. Do not change the project setting based on this single field; first inspect the current `vercel.json`, project build settings, and deployment build metadata.

The Vercel team is on Hobby. The README records a prior HTTP 402 daily deployment quota failure. Therefore:
- Do not create a Preview deployment merely to check a documentation-only branch.
- Do not rerun or create deployments without a concrete need.
- Batch compatible changes into a single release candidate.
- Prefer existing CI and the current production deployment for baseline evidence.
- Re-check quota only when a deployment is genuinely needed.

## 5. Supabase and database baseline

### 5.1 What Git proves

The repository contains a sequence of SQL migrations under `supabase/migrations/`, including:
- Salon foundation and security hardening.
- Policy cleanup.
- Booking and media.
- Public booking availability.
- Salon templates/public media.
- Owner video, payments, notifications and statistics.
- Owner grants, scheduled jobs, appointment constraints and realtime.
- Further owner analytics / notification payload work.

The migration filenames and SQL content in Git prove only that migration files are committed to the repository.

### 5.2 Live read-only baseline — VERIFIED 2026-12-02

The connected Supabase project was identified as `Menuun_Site`, ref `kphypflbkbcvgcaupxxm`, and returned `ACTIVE_HEALTHY`. PostgreSQL is 17.11.0.003 in `ap-northeast-2`.

**Migration reconciliation:**
- Live migration ledger contains 15 versions.
- Current main contains 15 migration files under `supabase/migrations/`.
- The 15 versions and names match exactly, from `20261012181200_salon_foundation` through `20261016042937_structured_notification_payload`.
- This verifies the migration ledger matches the migration files currently listed in main. It does not prove every object in the database is free of manual drift.

**Schema and tenant data:**
- 12 application tables were returned in the `public` schema; all 12 have RLS enabled.
- `storage.objects` has RLS enabled.
- Read-only counts show the database is not empty: 1 salon, 1 salon membership, 6 services, 3 barbers, 8 appointments, 11 media assets, 1 site-settings row and 22 notifications. Counts were queried only; no customer names, phone numbers, message bodies or other row contents were read.
- Do not treat this data as disposable test data. Confirm ownership and business purpose before any destructive or schema operation.

**Storage:**
- `salon-media`: private bucket; 100 MiB limit; image and video MIME types allowed.
- `salon-public-media`: public bucket; 10 MiB limit; image MIME types allowed.
- `salon-public-video`: public bucket; 100 MiB limit; video and image MIME types allowed.
- Storage policies are present for member/manager access. The public video bucket has an anonymous/authenticated SELECT policy scoped to that bucket, consistent with public media delivery. Confirm that only intentionally public assets are placed there.

**RLS and policy review:**
- 54 policies were returned across `public` and `storage`; no public-schema policy using command `ALL` was found.
- All 12 application tables have RLS enabled.
- The Supabase linter reports multiple permissive SELECT policies on `public.notifications`. Two SELECT policies combine with OR semantics: one permits recipient/manager reads and another permits any active salon member to read all notifications for that salon. This may be intentional for team-wide operations, but it is broader than recipient-only visibility and requires an explicit product/privacy decision.
- The private membership helper checks `auth.uid()` and active membership. The manager helper additionally restricts roles to `owner` and `manager`.

**Security-definer analytics RPCs:**
- `public.get_salon_analytics_details`, `public.get_salon_revenue_stats_base` and `public.get_salon_revenue_stats` are SECURITY DEFINER functions and executable by `authenticated`.
- All three functions check that the caller is authenticated and is an active salon member; their search path is empty.
- They do not use the manager-only helper. Consequently, any active salon member role can call the revenue/analytics RPCs unless a separate server-side restriction prevents it. The current database function itself does not impose an owner/manager-only check.
- Existing pgTAP coverage verifies a non-member is rejected, but the inspected tests do not establish that receptionist/staff members are denied analytics. Confirm the intended role matrix before treating this as a confirmed defect. Track it as a high-priority authorization review, not as a proven exploit.

**Supabase issues/advisors returned:**
- Security warning: leaked-password protection is disabled.
- Security warning: three authenticated-executable SECURITY DEFINER analytics functions (reviewed above; membership guard exists, role scope remains open).
- Performance warning: multiple permissive notifications SELECT policies.
- 18 unused-index informational findings; do not drop indexes solely from this signal, especially with low table usage.
- Security, performance and health issue checks all reported `complete`.
- No Supabase Edge Functions were listed.

### 5.3 Still UNKNOWN

- Full Auth configuration: Site URL, redirect allowlist, email provider/delivery, recovery templates, rate limits, MFA and signup settings.
- Whether the single salon and associated rows are owner test data, pilot data or customer data.
- Whether every live object, grant, trigger, function and policy matches the full intended source contract; migration-ledger equality is not a complete schema diff.
- Whether scheduled jobs, notification delivery, realtime behavior, booking concurrency and real email delivery work end-to-end.
- Whether backups and restore are configured and tested.

### 5.4 Required follow-up

1. Review the role policy for financial analytics and notifications. Add role-specific regression tests before any proposed SQL change.
2. Confirm the data owner and classification of the existing salon/appointment records.
3. Complete Auth configuration inspection without changing settings.
4. Inspect all grants, functions, triggers, cron jobs and Storage object metadata/policies against migrations and tests.
5. Obtain explicit approval and a tested backup/restore path before any database write.
6. Do not apply any migration as part of F0.

## 6. CI and quality baseline

The current main branch includes:
- Static Quality workflow.
- Browser QA workflow.
- Supabase RLS/pgTAP workflow.

The current main commit's PR-triggered workflow-run lookup returned no records because that connector endpoint filters to pull-request-triggered runs. This is **not** evidence that main has no workflow runs or that checks failed. The current main SHA's exact check suite was not independently verified in this pass.

**VERIFIED:** repository CI policy distinguishes blocking tests from advisory owner-workspace smoke tests. The policy says advisory tests should be promoted after 10 consecutive green runs, with run IDs recorded.

**UNKNOWN:** latest main checks, exact workflow run IDs, final conclusions, artifacts, and whether every required workflow completed on the exact main SHA.

Next: query the GitHub commit status/check suite or Actions workflow-runs endpoint directly and record exact run IDs, head SHA, conclusion and timestamps. Do not rerun workflows just to obtain evidence.

## 7. Current product and release risks

| Risk | Severity | Evidence / reason | Required treatment |
|---|---|---|---|
| Continuity docs stale | High | Top-level state and task docs still describe October Phase 1 as current | Update authoritative state and handoff |
| Unknown live DB migration state | Critical | No Supabase live inspection performed | Read-only reconciliation before DB work |
| Branch protection disabled | High | GitHub reports main `protected: false` | Propose minimum safeguards; owner approval for settings |
| Old stacked PRs remain open | Medium | PRs #1–#12 include old branches based on historical commits | Diff-based disposition, no blind merges |
| PR #37 diverged | Medium | 10 ahead / 1 behind | Reconcile, rebase, re-test, provider smoke |
| PR #35 diverged | Low/Medium | 1 ahead / 2 behind | Check whether main already contains fix |
| Vercel framework metadata null | Medium | Deployment metadata discrepancy | Inspect settings and build evidence before change |
| Only Vercel default domain listed | Medium | No custom domain in returned project domain list | Keep current domain; plan custom domain separately |
| AI rate limit is per instance | Medium | Merged PR #36 description | Shared rate limiter before meaningful multi-instance traffic |
| Provider credentials/model validity | Medium | Historical failures and unverified provider-specific smoke | Safe provider telemetry and live test |
| Commercial/payment readiness unknown | High | No verified real paid customer/payment lifecycle | Pilot and pricing validation; do not claim payment gateway |
| Browser visual QA stale | Medium | No current production browser run in this baseline | Fresh production smoke on key routes and viewports |

## 8. Immediate recommendations

1. **Make repository documentation authoritative.** This assessment and the master plan should supersede stale October progress notes.
2. **Do not begin a broad feature sprint yet.** Close the F0 unknowns around main checks, Supabase drift and PR disposition first.
3. **Treat booking correctness as the next core product gate.** Verify availability calculation, timezone handling, concurrency/double booking prevention, appointment state transitions, cancellation/rescheduling, notifications and tenant isolation.
4. **Verify the owner workflow end-to-end.** On a test tenant, confirm profile, services, staff, hours, template, media, social links, publish/unpublish, QR and public booking.
5. **Harden tenant authorization before onboarding real customers.** Identity, membership, role, active tenant, branch/business context and RLS must be independently enforced server-side and database-side.
6. **Keep AI advisory.** It may answer grounded questions but cannot mutate appointments or bypass availability/authorization.
7. **Pilot with a small number of real businesses only after release gates pass.** Collect booking conversion, owner setup time, appointment completion, cancellations/no-shows, repeat usage and support burden.

## 9. F0 completion criteria

F0 is complete only when all of the following are evidenced:
- [x] Current repository and main SHA identified.
- [x] Current open PR inventory retrieved.
- [x] Main/PR divergence inspected for PR #35 and #37.
- [x] Current Vercel project and production deployment matched to main SHA.
- [x] Current Vercel project domain list retrieved.
- [x] Exact GitHub checks for current main SHA recorded (Static Quality jobs and Vercel status succeeded).
- [x] Read-only Supabase migration ledger, public schema/RLS, Storage buckets/policies and key security warnings inspected; Auth settings remain partly UNKNOWN.
- [ ] All open PRs #1–#37 classified by exact diff and commit ancestry.
- [ ] Current production browser smoke and responsive evidence recorded.
- [ ] Product feature matrix mapped to source, tests, CI, Preview and Production evidence.

**F0 status: IN PROGRESS — repository/Vercel/documentation substage completed; Supabase, CI, full PR disposition and browser evidence remain open.**

## 10. Source references

- Main branch: https://github.com/Midosd249/Menuun_Sites/tree/main
- Main commit: https://github.com/Midosd249/Menuun_Sites/commit/4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea
- PR #38 homepage: https://github.com/Midosd249/Menuun_Sites/pull/38
- PR #36 public salon AI: https://github.com/Midosd249/Menuun_Sites/pull/36
- PR #37 TypeSafe Jev: https://github.com/Midosd249/Menuun_Sites/pull/37
- PR #35 social handle normalization: https://github.com/Midosd249/Menuun_Sites/pull/35
- Production alias: https://menuun-sites.vercel.app
- Vercel project: https://vercel.com/midosd2s-projects/menuun-sites


## 11. Documentation-branch deployment side effect

During the documentation branch push, Vercel Git integration automatically created multiple Preview deployment records even though the change did not alter application code. One early documentation-only Preview reached READY (`dpl_2QqZn9MviGbu3cMamrV8RCCMxd1o`); it is not a production deployment and does not represent a release candidate. Eight other queued/building Preview attempts for this branch were canceled to avoid unnecessary build work:
- `dpl_3Rqv1oeggPzMiScQKcvC7g9vjXDX`
- `dpl_9EqXfgT9zgmuhVSRAxjcWrPfac5u`
- `dpl_DExVDVU1s87TRwUam9LTZEkjbiYt`
- `dpl_DegokysyPkwg5HqygNG5poFacrXg`
- `dpl_36dvPNZ2yazMJ6fTxY5Bdt1TmQd9`
- `dpl_B8TEvgybYP4VA9uaXxowSrC2LG6d`
- `dpl_A1a2ooYzM1WPsZGukvwjyMHiSV95`
- `dpl_ChvJ8UzocrWuVEwBh1NVmZ7mPaUS`

To prevent repeat quota consumption, `vercel.json` now disables automatic Vercel Git deployments for `docs/*` branches, alongside the existing `feat/*`, `fix/*` and `archive/*` exclusions. This is a repository configuration change on the documentation branch only; no Vercel dashboard/project setting or production alias was changed. The final branch head did not produce a new Preview record in the follow-up check.

**Operational note:** do not use Preview deployments for documentation-only branches. Keep the branch exclusion in place unless the owner explicitly requests a docs Preview.


## 12. GitHub check evidence and updated F0 status

**Current main SHA:** `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea`.
- Static Quality `app-quality`: SUCCESS.
- Static Quality `inline-js-and-assets`: SUCCESS.
- Latest run: `46760636437`, completed 2026-12-01 UTC.
- Earlier main run: `41962975839`, both jobs SUCCESS.
- Combined commit status: SUCCESS.
- Vercel deployment status for this SHA: SUCCESS, target `dpl_6uePDFYQ2yJfn9SczVDg4CmuEEpf`.

**Documentation PR #39 head:** `84b2395726aebfd015c6d3884e7cc646e01b8425`.
- Both Static Quality jobs completed successfully in runs `46761433035` and `46761439203`.
- No Vercel status check is expected for this docs-only branch because `vercel.json` now disables `docs/*` deployments.
- PR #39 is open and its branch is 12 commits ahead, 0 behind main; mergeability was reported true on the latest PR metadata read.

**F0 status:** IN PROGRESS. Repository, main CI, Vercel source mapping and read-only Supabase migration/schema baseline are now evidenced. Full open-PR diff disposition, intended role/privacy decisions, complete Auth inspection, product journey matrix and fresh production browser QA remain outstanding.


---

# F0 Evidence Addendum — 2026-12-02 (authoritative correction)

This addendum supersedes contradictory earlier paragraphs in this report. The initial assessment text above was written before the live Supabase read-only inspection and before the latest PR inventory/diff review. Use this addendum as the current evidence record.

## A. Supabase live baseline — VERIFIED

- Connected project: `Menuun_Site`, project ref `kphypflbkbcvgcaupxxm`, status `ACTIVE_HEALTHY`.
- PostgreSQL: 17.11.0.003; region `ap-northeast-2`.
- Live migration ledger: 15 versions; current `main` has 15 migration files. Version/name pairs match exactly from `20261012181200_salon_foundation` to `20261016042937_structured_notification_payload`.
- 12 application tables in `public` have RLS enabled; `storage.objects` has RLS enabled.
- Read-only row counts: 1 salon, 1 salon membership, 6 services, 3 barbers, 8 appointments, 11 media assets, 1 site-settings row, 22 notifications. No row contents or personal data were read. Treat these as potentially meaningful business data, not disposable fixtures.
- Buckets: `salon-media` private (100 MiB, images/video); `salon-public-media` public (10 MiB, images); `salon-public-video` public (100 MiB, video/image).
- 54 policies returned across public and storage; no public policy with command `ALL` found.
- Notification privacy review: multiple permissive SELECT policies exist on `public.notifications`. One permits recipient/manager access; another permits any active salon member to read all notifications for the salon. PostgreSQL permissive policies combine with OR semantics. Confirm intended visibility before changing anything.
- Analytics authorization review: `public.get_salon_analytics_details`, `public.get_salon_revenue_stats_base`, and `public.get_salon_revenue_stats` are SECURITY DEFINER and executable by `authenticated`. They check authenticated active salon membership but do not enforce owner/manager role within the function. Staff/receptionist access to financial analytics is therefore a policy question requiring role-specific tests. This is a potential authorization overbreadth, not a confirmed exploit.
- Supabase advisor findings: leaked-password protection disabled; three authenticated-executable SECURITY DEFINER analytics functions; multiple permissive notification SELECT policies; 18 unused-index informational findings. Do not upgrade the plan or attempt to enable unavailable Free-plan features without a separate owner decision.
- Full Auth settings, data classification, complete grants/triggers/schema drift, cron/realtime behavior and backup/restore remain UNKNOWN.
- No SQL writes, migrations, Auth/Storage changes or data mutations were performed.

## B. GitHub and CI evidence — VERIFIED

- Main remains `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea`.
- Main Actions run `46760636437`: `app-quality` and `inline-js-and-assets` both SUCCESS; combined commit status SUCCESS.
- Vercel status for main: SUCCESS, production deployment `dpl_6uePDFYQ2yJfn9SczVDg4CmuEEpf`, source SHA matches main.
- Documentation PR #39 current head is `42da210ba2768eeff7ba63967215e81d4e2f69a2`. Both jobs passed in run `46762297938` and also in `46762285814`. No successful Vercel status is required for this docs branch; `vercel.json` excludes `docs/*` from Git deployments. PR #39 remains open; it has not been merged.
- PR #39 diff contains documentation/continuity/roadmap updates plus the `docs/*` Vercel Git-deployment exclusion. No app code, SQL, migration, database or production alias changes are included.
- PR #39's branch has 13 commits ahead and 0 behind main at the last compare. No merge performed.

## C. Open PR inventory and disposition

The latest open PR search and direct PR metadata reads returned these open PRs: #1, #2, #3, #5, #8, #10, #11, #12, #35, #37 and #39. PR #36 and #38 are merged (AI assistant and homepage alignment). PR #4 did not appear in the latest open inventory; verify its closed/merged state before any archive action.

| PR | Current base / head | Main comparison | Evidence-based disposition |
|---|---|---:|---|
| #1 Bootstrap engineering foundation | main / `a9b7a552` | 11 ahead / 19 behind; 11 files | **SUPERSEDED / HISTORICAL.** Main already has the operating contracts, docs and quality workflow. Do not merge its old base. |
| #2 SIMT barber prototype | stacked on old #1 / `442d049f` | 100 ahead / 19 behind; 41 files | **PROTOTYPE / SUPERSEDED AS PRODUCT IMPLEMENTATION.** Preserve only useful design/media provenance; current Next.js salon product is materially different and has data-backed public pages. |
| #3 SIMT visual polish | stacked on #2 / `48a332df` | 106 ahead / 19 behind; 6 unique files in its branch diff summary | **PROTOTYPE / DESIGN REFERENCE.** Do not merge the old React prototype wholesale. Any isolated design insight must be reimplemented against current components and re-tested. |
| #5 Next.js migration | stacked on historical foundation / `242f41a1` | 131 ahead / 19 behind; broad legacy diff | **SUPERSEDED.** Current main is already Next.js 15 and production is built from main. |
| #8 Supabase SSR auth foundation | stacked on #5 / `5495b90b` | 156 ahead / 19 behind | **SUPERSEDED AS A STACKED PR.** Current main already has Supabase browser/server clients, middleware, verified claims, callback/signout routes and private-route fail-closed behavior. Do not merge the old stack; review any missing edge cases directly on main if evidence finds them. |
| #10 tenant RLS integration tests | stacked on #8 / `ac6cd7a3` | 228 ahead / 19 behind | **HISTORICAL TEST SOURCE; NOT MERGEABLE AS-IS.** Main has current Supabase migrations and test suites; individual SQL tests may still offer useful cases. Compare each test case against current tests before selectively porting. |
| #11 data-driven salon template + QR | stacked on #10 / `d769259b` | 248 ahead / 19 behind | **SUPERSEDED AS A STACKED PR.** Current main contains the public salon route, data-backed service/team/hours/media, saved templates, QR sharing and booking RPC integration. Do not merge old stack. |
| #12 QR + WhatsApp booking | stacked on #11 / `3da1ca66` | 251 ahead / 19 behind | **SUPERSEDED AS A STACKED PR.** Current main has QR sharing and WhatsApp actions. Do not merge old stack. |
| #35 social handle normalization | main / `c59884d1` | 1 ahead / 2 behind; 2 files | **RELEVANT UNIQUE FIX — REBASE/PORT CANDIDATE.** Main has `normalizeSocialUrl` and unit tests, but `app/owner/media-editor.tsx` still calls its generic HTTPS-only `normalizeUrl` for all six fields. PR #35 switches the form to the existing platform-aware helper and updates the owner-workspace contract test. This addresses a real remaining save-path mismatch. Rebase/port onto latest main and inspect exact final diff; do not merge the stale branch as-is. |
| #37 TypeSafe Jev provider routing | main / `85938008` | 10 ahead / 1 behind; 5 files | **UNIQUE FEATURE — REVIEW/REBASE CANDIDATE, NOT READY TO MERGE.** Adds Jev Choice-based selection among configured providers, validates returned IDs, preserves provider fallback and the shared 11-second budget. Existing head CI jobs and browser check passed on 2026-10-27; Vercel Preview status was SUCCESS. However a live end-to-end assistant request using actual configured credentials was explicitly not verified. It also contains a narrower Instagram normalization change in `media-editor.tsx`, overlapping the intent of #35; resolve that overlap against the shared `normalizeSocialUrl` helper during rebase. Keep Draft until real provider smoke is completed and the diff is revalidated. |
| #39 baseline and roadmap | main / `42da210b` | 13 ahead / 0 behind; 10 files | **DOCUMENTATION PR — OPEN, CHECKS GREEN.** Contains current continuity docs, detailed roadmap and docs-branch Vercel deployment exclusion. Awaiting review/merge; no production deployment intended. |

Important: GitHub compare counts for stacked historical PRs include ancestor commits and are not a count of independently authored feature commits. The disposition above is a decision aid, not permission to close PRs. No PR was merged or closed during this assessment.

## D. Current product capability map — source-level, not full E2E proof

| Capability | Main source evidence | What is not yet proven |
|---|---|---|
| Marketing site | PR #38 merged; homepage code and metadata on main | Current browser visual QA across devices/locales |
| Public salon page | `app/s/[slug]/page.tsx`; active + published slug lookup; data-backed services, team, hours, media, locale, social links | Full customer journey on production for every template |
| Templates | Current page supports saved `atelier`, `oasis`, `rose` variants; owner TemplatePicker | Complete editor parity and visual QA of every variant |
| Owner workspace | `app/owner/page.tsx`; owner/manager memberships, salon selector, services, team, appointments, hours, settings, media editor, template picker, QR card | Authenticated production browser journey and permission matrix for every role |
| Public booking | `app/s/[slug]/booking-form.tsx`; `get_public_booking_slots` and `request_salon_appointment` RPCs | Production double-booking race/concurrency, time-zone boundaries, cancellation/reschedule lifecycle, end-to-end notifications |
| QR / WhatsApp | Current QR share components and WhatsApp links | Real device scan and live salon contact verification |
| Public AI assistant | PR #36 merged; `app/api/public-salon-assistant/route.ts`; server-side providers, grounded fallback | Actual provider credentials/latency/cost and production per-instance rate-limit behavior |
| Analytics | Owner workspace and SECURITY DEFINER analytics RPCs | Intended role access, financial data exposure, reconciliation against source data |
| Auth | Supabase SSR clients, middleware, verified claims, callback/signout | Full Auth settings, email delivery, recovery click-through, MFA, signup lifecycle |
| Media | Owner editor and Supabase Storage buckets | Upload/replace/delete lifecycle and asset privacy on real production accounts |
| Subscription/payment | No verified complete billing lifecycle | Do not claim online payment gateway or automated subscription billing |

## E. Remaining F0 tasks — no writes

1. Complete the Auth settings inspection and confirm the identity of the salon/data owner without reading customer PII.
2. Resolve the intended analytics/notification role matrix; add role-specific tests before proposing any SQL change.
3. Finish complete schema/grants/triggers/functions/Storage policy drift review; migration-ledger equality alone is not full drift proof.
4. Perform safe production browser smoke for public homepage, public salon page, login and anonymous owner redirect. Browser connector was unavailable in this session; do not claim browser QA.
5. Build a feature/evidence matrix with source, tests, CI, preview and production references.
6. Verify PR #4's current state and inspect any newly opened PRs.
7. Update the handoff and task queue; close F0 only when every exit criterion is evidenced.

**F0 remains IN PROGRESS.** Do not start feature implementation, run migrations, mutate records, change Auth/Storage settings, merge/close PRs, or trigger deployment as part of this diagnostic stage.


## F. Additional read-only database metadata — VERIFIED 2026-12-02

- Installed PostgreSQL extensions returned: `btree_gist`, `pg_stat_statements`, `pgcrypto`, `plpgsql`, `supabase_vault`, `uuid-ossp`.
- 12 public-schema triggers were returned across appointments, barbers, business_hours, notifications, salons, services and site_settings. Appointment triggers include update guard, lifecycle notification and appointment-event recording; updated_at triggers are present for the expected mutable entities.
- Public grants show anonymous SELECT is limited to the public-facing data tables returned (salons, services, barbers, barber_services, business_hours, media_assets); authenticated access is granted according to the table-level grant listing and remains subject to RLS. Service-role grants are broad as expected for the privileged server role. This is a grant inventory, not a proof that every policy predicate is correct.
- No Supabase development branches or Edge Functions were returned.
- Attempt to query `cron.job` returned relation-not-found; this means the expected pg_cron catalog was not available at that path, not proof that no external scheduled jobs exist. Cron/scheduled-job state remains UNKNOWN.
- Full Auth project settings are not exposed by the available read-only project/database tools and remain UNKNOWN.


## G. Final F0 verification refresh — 2026-12-02

### GitHub checks — VERIFIED
- Documentation PR #39 remains OPEN and mergeable; current head `d9dda7f16c3fb216d1e0c889ec4c78a66f4415cc`, base `main` at `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea`.
- Both Static Quality workflow runs for the exact PR head completed SUCCESS: `46764695176` and `46764689703`.
- Main SHA remains unchanged. Main production status remains the previously verified Vercel deployment; no new Production deployment was triggered.
- PR #39 has 20 commits, 10 changed files, 1,338 additions and 194 deletions. No merge has been performed.
- Current open PR inventory now includes #1, #2, #3, #4, #5, #8, #10, #11, #12, #35, #37 and #39. PR #4 is confirmed OPEN and based on obsolete `analysis/grok-workspace-review`, not `main`; it is an isolated SIMT prototype branch and is not suitable for merging into the current product.
- PR #35 remains OPEN, one commit ahead and two commits behind its recorded base; it is a narrowly scoped candidate to port after current-main refresh. Its change is valid in intent: owner editor currently uses generic HTTPS-only normalization while the shared platform-aware helper already exists.
- PR #37 remains OPEN and Draft, ten commits ahead and one behind its recorded base. It includes Jev Choice routing and a small social-editor overlap. Its description records successful Static Quality, local Browser QA and a Vercel Preview for its head, but the actual live provider-key assistant request is explicitly unverified. Rebase and re-review before any merge decision.
- Historical stacked PRs #1–#12 (excluding separately assessed #4) must not be merged wholesale. Their current base branches are historical and comparisons include stacked commits.

### Supabase advisor refresh — VERIFIED
- Security advisor findings (observed 2026-12-01): `auth_leaked_password_protection` warning and three authenticated-executable SECURITY DEFINER analytics functions. No health advisor findings were returned.
- Performance advisor findings: 18 unused-index informational findings and one multiple-permissive-policy warning on `public.notifications`.
- Do not remove indexes based only on unused-index advisories; low traffic and recently created databases can produce zero-use counters. Reassess after meaningful production workload.
- The Leaked Password Protection finding is an Auth configuration warning. The connected Supabase tools do not expose the project's Auth settings or a supported way to change this setting. It remains UNKNOWN whether this plan tier supports enabling it. No upgrade or setting change is recommended or performed.

### Confirmed analytics authorization overbreadth — VERIFIED
- The current owner workspace source filters salon memberships to roles `owner` and `manager` before loading the workspace.
- The three SECURITY DEFINER analytics functions currently check only `auth.uid() IS NOT NULL AND private.is_salon_member(p_salon_id)`; they do not enforce `private.is_salon_manager(p_salon_id)`.
- The live definitions are owned by `postgres`, have empty search_path, reject unauthenticated/non-member callers and validate date range. They still allow any active salon member who can invoke the RPC to receive detailed financial/operational analytics. This is a confirmed mismatch with the Owner/Manager-only workspace boundary, not proof of cross-tenant access.
- Existing SQL regression test `supabase/tests/owner_analytics_details.test.sql` tests owner success and outsider denial only; it does not test receptionist/staff denial.
- Recommended remediation for a later controlled security patch: add role-specific tests (owner allowed, manager allowed, receptionist denied, staff denied, outsider denied) then change the authorization guard in all three functions to the manager/owner predicate, generate a reviewed migration, test against an isolated local/test database, reconcile live migration state, and only then request a separately approved production migration. Do not apply SQL during F0.

### Confirmed notification policy overbreadth — VERIFIED
- Live policies on `public.notifications` include:
  - `notifications_read_recipient_or_manager`: recipient OR salon manager.
  - `notifications_read_salon_members`: any active salon member.
- PostgreSQL permissive policies combine with OR semantics; the second policy makes the recipient/manager restriction ineffective for any active member.
- The current owner workspace reads notifications by `salon_id`; its main route only loads owner/manager roles. This reduces exposure through the current UI but does not remove direct API/RLS access by other authenticated active members.
- Recommended remediation: first decide whether notifications are intended for owner/manager only or a wider set of roles; then add SQL tests for each role and payload fields. If owner/manager only is intended, remove or narrow the broad policy in a reviewed migration. No policy was changed during F0.

### Remaining F0 blockers
1. Supabase Auth configuration remains unavailable through the connected read-only tool surface; obtain settings evidence through an authorized dashboard review or owner-provided export. Do not change settings.
2. Production browser smoke was not performed in this session; no connected browser session was available.
3. Full object-level schema/grant/policy/function/trigger comparison against migration history is not yet complete. The findings above are targeted evidence, not an exhaustive drift proof.
4. A final source/test/CI/Preview/Production feature matrix and F0 exit review remain outstanding.

**F0 remains IN PROGRESS.** No code, migration, data, Auth/Storage configuration, PR state, production alias or production deployment was changed by this refresh.


---

## 2026-12-02 execution refresh — exact-head CI, production HTTP smoke and object inventory

This addendum supersedes earlier counts/statuses in this report where they conflict. It is based on a second read-only pass after the original F0 assessment.

### GitHub and PR #39

- **VERIFIED:** PR #39 remains OPEN, not merged, base main, head branch docs/f0-baseline-and-master-roadmap, exact head d9f2a620d28c5e569c7b5f7e8f89a32ba0d6c606.
- **VERIFIED:** PR #39 changed files are exactly: AGENTS.md, PLAN.md, PROJECT_STATE.md, README.md, SESSION_PROTOCOL.md, TASKS.md, docs/SESSION_HANDOFF_CURRENT.md, this report, docs/roadmap/MASTER_EXECUTION_PLAN.md, and vercel.json.
- **VERIFIED:** workflow run 46766033337 completed SUCCESS on the exact PR head. Both jobs passed: app-quality (platform contract tests, TypeScript typecheck and Next.js production build) and inline-js-and-assets (inline JavaScript/local asset checks).
- **VERIFIED:** main SHA remains 4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea; run 46760636437 has both app-quality and inline-js-and-assets SUCCESS. The Vercel status on main is SUCCESS for production deployment dpl_6uePDFYQ2yJfn9SczVDg4CmuEEpf.
- **VERIFIED:** PR #39 has not been merged or closed. The docs branch has no current Vercel deployment requirement. Existing docs-branch deployment records include canceled builds and one older READY Preview; the current project deployment snapshot reports the latest deployment CANCELED. Do not create a replacement Preview for documentation-only changes.

### Fresh production HTTP smoke (not browser QA)

Read-only Vercel URL fetches returned:

| Route | HTTP / matched route | Evidence | Limit |
|---|---|---|---|
| / | 200 | Arabic document language and RTL direction; homepage content rendered; product previews explicitly labeled illustrative | No visual viewport, interaction, console or accessibility browser test |
| /s/atelier-09 | 200 | Arabic RTL public salon page HTML rendered with public service/team/gallery/hours/contact sections | No booking submission, data ownership verification or interaction test |
| /login/ | 200 | Login route HTML rendered in Arabic RTL | No credential submission or session lifecycle test |
| /owner/ | 200 response, matched route /login | Anonymous request was routed to login; this is positive boundary evidence | Does not prove authenticated owner workspace works |
| /signup/ | 200 | Signup route HTML rendered | No signup submitted; do not infer public signup is enabled |

**BLOCKED:** the Opera browser connector is not connected. No screenshot, viewport, keyboard, console, network-interaction, English LTR or mobile visual QA was performed. HTTP fetch is not a substitute for browser QA.

### Fresh Supabase metadata inventory

Project identity re-confirmed as Menuun_Site, ref kphypflbkbcvgcaupxxm, ACTIVE_HEALTHY, PostgreSQL 17.11.0.003, region ap-northeast-2.

- **VERIFIED:** live migration ledger contains 15 versions, matching the 15 migration files previously enumerated on main by version/name. This is migration-ledger parity only, not a full object-definition diff.
- **VERIFIED:** 12 public application tables; RLS enabled on all 12.
- **VERIFIED:** catalog aggregate counts: 8 public functions + 10 private functions; 10 non-internal public triggers; 42 public policies; 12 Storage policies; 82 public constraints; 42 public indexes; zero public views/materialized views.
- **VERIFIED:** public application table names: appointment_events, appointments, barber_services, barbers, business_hours, media_assets, notifications, salon_members, salons, services, site_revisions, site_settings.
- **VERIFIED:** the two notification SELECT policies remain notifications_read_recipient_or_manager and notifications_read_salon_members; the latter is broad for active salon members and PostgreSQL permissive-policy OR semantics apply.
- **VERIFIED:** appointment overlap exclusion constraint appointments_no_active_overlap exists. Other appointment constraints include tenant-scoped FKs, status/source/payment checks and customer input length checks.
- **VERIFIED:** Storage policies are scoped across the private/public salon media buckets and public-video bucket; 12 policies are currently catalogued. Bucket visibility is documented in the preceding Supabase section.
- **CORRECTION:** an earlier narrative described 12 public triggers. The fresh catalog query counts 10 non-internal triggers in schema public. The earlier count is not retained as current evidence.
- **CORRECTION:** an earlier narrative counted 18 functions across public/private, which is consistent with the fresh split of 8 public + 10 private.
- **UNKNOWN:** complete migration-to-catalog reconciliation of every column/default/check/index/policy/grant/function body/trigger definition is still not complete. The connector's table inventory was reviewed, but a full canonical dump comparison was not produced.
- **UNKNOWN:** Auth settings remain unavailable via the connected Supabase connector. No Auth, Storage, SQL, migration or data mutation was performed.

### F0 feature evidence matrix (current production surface)

| Capability / journey | Current evidence | Status | Not established |
|---|---|---|---|
| Marketing homepage | Production HTTP 200; Arabic RTL HTML; merged PR #38 documented homepage scope | VERIFIED — HTTP only | Visual QA, mobile, EN LTR, interactions |
| Public salon page | Production HTTP 200 at /s/atelier-09; rendered RTL page sections | VERIFIED — HTTP only | Data classification/owner approval, interactive behavior |
| Login route | Production HTTP 200 | VERIFIED — route only | Credential sign-in, verification, recovery delivery |
| Anonymous owner boundary | /owner/ request matched /login | VERIFIED — anonymous routing only | Authenticated workspace behavior and role matrix |
| Signup route | Production HTTP 200 | VERIFIED — route only | Whether signup is enabled or completes safely |
| Availability and appointment request | Migration/RPC definitions and existing prior test descriptions are recorded in the earlier baseline | PARTIALLY VERIFIED | Current production slot query, request submission, concurrency, notification end-to-end |
| Owner analytics | Live SECURITY DEFINER definitions and grants were inspected; authorization role mismatch recorded | REVIEW REQUIRED | Role matrix runtime tests |
| Notifications | Live policies and trigger metadata inspected; broad SELECT policy recorded | REVIEW REQUIRED | Intended audience and payload sensitivity decision |
| AI assistant | PR #36 merged description documents server-side provider adapters and grounded fallback | VERIFIED — merged source scope only | Current live provider credential health and end-to-end assistant request |
| Media upload/publish | Schema, RLS and Storage metadata present | PARTIALLY VERIFIED | Authenticated upload/publish interaction and persistence |
| Arabic/English parity | Current production HTML observed Arabic RTL | PARTIALLY VERIFIED | English LTR visual and functional QA |
| Responsive/accessibility | Repository has test scripts and prior PR descriptions | UNKNOWN in this refresh | Fresh production viewport, keyboard, focus, screen-reader and reduced-motion evidence |

### Current F0 blockers and exit decision

F0 remains **IN PROGRESS**. Do not claim F0 closure because:

1. **BLOCKED:** Auth configuration evidence requires an authorized dashboard review/export; connector does not expose it.
2. **BLOCKED:** real browser smoke requires reconnecting Opera Browser Connector or another authorized browser.
3. **OPEN:** intended audience for analytics and notifications must be confirmed before role-matrix tests and any security migration are finalized. The conservative proposal is owner/manager-only for analytics and recipient/manager-scoped notifications, but this is not an owner-approved product decision.
4. **OPEN:** full schema/object drift comparison remains incomplete despite the expanded catalog inventory.
5. **OPEN:** final disposition of historical PRs requires exact diff/unique-commit review; do not mass-close or merge.

No code, SQL, data, Auth/Storage setting, PR state, Vercel project setting, domain or Production deployment was changed in this refresh.


### Migration-to-catalog name reconciliation — additional read-only comparison

All 15 migration SQL files were fetched from the current main branch and compared by object name against live PostgreSQL catalogs. This is stronger than ledger parity but is still not a byte-for-byte or semantic definition diff.

- **VERIFIED:** all 12 application tables declared by the migration sequence exist in live public schema; no extra public application table names were found.
- **VERIFIED:** all 42 final public policy names inferred from the migration sequence match the 42 live public policies exactly.
- **VERIFIED:** all 12 final Storage policy names inferred from the migration sequence match the 12 live Storage policies exactly.
- **VERIFIED:** all 10 non-internal public trigger names inferred from migrations match the 10 live public triggers exactly.
- **VERIFIED:** all 20 explicit public index names found in migration SQL exist in live public indexes. Live catalog contains 42 indexes total; the additional 22 are constraint-backed indexes (primary/unique/exclusion), not unexplained missing/extra explicit migration indexes.
- **VERIFIED:** live public/private function inventory totals 18 (8 public, 10 private). Function identity/signature and schema moves require further semantic comparison; a naive name-only parser is not authoritative because early functions are moved from public to private and later replaced/overloaded. Do not interpret the initial parser's name-only discrepancy as proven drift.
- **UNKNOWN:** exact column/default/generated expression/check/FK/exclusion definitions, grant and column-grant semantics, function bodies/security attributes/search paths, trigger function bindings, publication membership and bucket configuration still need complete migration-to-live semantic comparison.

### Role-matrix test audit

- `supabase/tests/tenant_authorization.test.sql` covers owner, manager, receptionist, inactive membership, outsider and cross-tenant service mutation boundaries. It does not test analytics RPC access for those roles.
- `supabase/tests/owner_analytics_details.test.sql` currently creates an owner and outsider only; owner analytics calls are allowed and outsider analytics call is denied. It does not create manager/receptionist/staff memberships or assert role denial.
- `supabase/tests/notification_payload.test.sql` validates notification payload normalization and trigger behavior, not notification SELECT authorization by role.
- Therefore the role-scope findings remain real gaps in current test coverage. The notification and analytics audience must be decided before writing the role matrix and SQL patch.


### Column-name reconciliation — 2026-12-02

A follow-up parser compared all public CREATE TABLE blocks and subsequent ALTER TABLE ... ADD COLUMN statements in the 15 current main migrations with live information_schema.columns metadata.

- **VERIFIED:** 145 live columns across 12 public application tables.
- **VERIFIED:** all 145 expected column names are present; no missing or extra public application column names were detected by the migration parser.
- **LIMIT:** this comparison checks names and table membership only. Exact data types, nullability, defaults, generated expressions, collation, identity behavior and constraint definitions still require semantic comparison. It does not establish absence of manual drift in other schemas.


---

## 16. Read-only Supabase authorization and linter refresh — 2026-12-02

This addendum records a fresh connected Supabase catalog/linter read after the previous F0 report. It supersedes only the matching current findings; it does not close F0.

### Fresh project and migration state
- **VERIFIED:** project `Menuun_Site`, ref `kphypflbkbcvgcaupxxm`, is `ACTIVE_HEALTHY`; PostgreSQL `17.11.0.003`, region `ap-northeast-2`.
- **VERIFIED:** live migration ledger still contains the same 15 versions/names previously reconciled with the 15 migration files.
- **VERIFIED:** the connected table catalog returned all 12 public application tables with RLS enabled. This read was metadata-only; no business/customer row values were selected.
- **LIMIT:** the verbose table-list response included row-estimate fields that conflicted with earlier count evidence. Do not use those estimates to claim that business data is absent or disposable. Preserve the prior warning that business data exists and must be treated as potentially meaningful.

### Fresh linter results
The Supabase issue check returned complete security, performance and health check coverage. Findings:
- **VERIFIED:** three authenticated-executable SECURITY DEFINER RPCs are flagged: `public.get_salon_analytics_details(uuid,date,date)`, `public.get_salon_revenue_stats_base(uuid,date,date)`, and `public.get_salon_revenue_stats(uuid,date,date)`.
- **VERIFIED:** `public.notifications` has two permissive authenticated SELECT policies; the linter identifies the multiple-permissive-policy condition.
- **VERIFIED:** 18 unused-index informational findings were returned. This is not sufficient evidence to drop indexes; retain them unless workload evidence and a separate review justify removal.
- **OWNER DECISION PRESERVED:** the leaked-password-protection warning appeared again in the linter output. The owner previously marked this limitation CLOSED because the feature is unavailable on the current Supabase Free plan. Do not reopen it, recommend an upgrade, or treat it as a new task unless the owner explicitly revisits that decision.
- No health issue was returned by the current complete check set.

### Authorization definition evidence
- **VERIFIED:** `private.is_salon_member(uuid)` is SECURITY DEFINER, uses an empty search_path, requires a non-null `auth.uid()`, and checks for an active membership without restricting the role.
- **VERIFIED:** `private.is_salon_manager(uuid)` is SECURITY DEFINER, uses an empty search_path, requires a non-null `auth.uid()`, and restricts active membership to `owner` or `manager`.
- **VERIFIED:** each of the three public analytics RPCs is SECURITY DEFINER, has an empty search_path, is executable by `authenticated` and `service_role`, and directly checks `auth.uid()` plus `private.is_salon_member(p_salon_id)`. The inspected function definitions do not use `private.is_salon_manager`.
- **VERIFIED:** the live notification policies are:
  - `notifications_read_recipient_or_manager`: `user_id = auth.uid() OR private.is_salon_manager(salon_id)`.
  - `notifications_read_salon_members`: `private.is_salon_member(salon_id)`.
  Both are PERMISSIVE for authenticated SELECT. PostgreSQL OR-combination means the second policy broadens effective visibility to every active salon member, regardless of recipient.
- **INFERRED / DECISION REQUIRED:** the mismatch between owner workspace's owner/manager analytics surface and the RPC's all-active-member gate is a potential role-boundary inconsistency. Whether receptionists should see any or all financial/operational analytics must be decided by the owner before a security migration.
- **INFERRED / DECISION REQUIRED:** notification audience cannot be safely narrowed solely from policy names. Confirm whether all team members should see shared appointment notifications, or whether only direct recipients plus managers should read them. The trigger's recipient selection and notification content should be considered together.

### Security and change boundary
- No SQL, migration, policy, function, grant, data, Auth or Storage changes were made.
- No analytics/notification policy was selected on the owner's behalf.
- No production deployment, PR merge or PR closure was performed.
- **F0 remains IN PROGRESS.** The owner decision on analytics and notification audiences is still required before role-matrix tests can encode expected behavior. Auth settings and browser QA remain blocked by unavailable authorized evidence/browser connectivity. Full semantic migration-to-live comparison remains open.


---

## 17. PR #35 social-handle fix ported to current main — 2026-12-02

A focused review of PR #35 against current main confirmed that its one-commit behavior was still absent from `app/owner/media-editor.tsx`: the live form used a local HTTPS-only normalizer, while the repository already contained the stricter platform-aware `normalizeSocialUrl` helper.

A current-main-based implementation was therefore prepared in a separate branch rather than rebasing/merging the stale historical branch.

- **VERIFIED:** PR #35 remains open; its branch is 1 commit ahead and 2 behind main, and its unique patch changes only `app/owner/media-editor.tsx` and `tests/owner-copy-safety.test.mjs`.
- **VERIFIED:** current main still had the local `normalizeUrl` helper and did not use `normalizeSocialUrl` in the owner form.
- **VERIFIED:** new PR #40, `fix: normalize owner social handles on save`, is based directly on main SHA `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea`; branch `fix/social-link-handle-normalization-current-main`; current head `3fd3cfc6688babdc41272ab5777854cfedbfe7d1`.
- **VERIFIED:** the patch updates the six form fields to use the existing platform-specific normalizer and removes the generic local helper. The existing shared helper validates official platform hosts and HTTPS-only website URLs.
- **VERIFIED RED:** test-only commit `2ed49bafc55f824052fe83a6062204d328aae38a` failed `app-quality` in run `46769284985` (a duplicate push-triggered run `46769245762` also failed), confirming the form-contract regression before implementation.
- **VERIFIED GREEN STATIC:** on implementation head `3fd3cfc6688babdc41272ab5777854cfedbfe7d1`, `app-quality` and `inline-js-and-assets` completed SUCCESS in runs `46769457232` and `46769450393`.
- **IN PROGRESS:** Browser QA run `46769457336` is still installing the Playwright browser. No final browser conclusion is claimed.
- **BOUNDARY:** PR #40 remains Draft and unmerged pending the Browser QA result and review. No Preview or Production deployment, database change, Auth/Storage change, or Vercel dashboard change was performed.
- **DISPOSITION:** keep PR #35 open until PR #40 is approved/merged; then close #35 as superseded with a cross-reference. Do not merge both copies.

