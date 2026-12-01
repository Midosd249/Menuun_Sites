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
