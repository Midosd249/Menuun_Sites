# Current Task Queue — Menuun Sites

**Last updated:** 2026-12-02  
**Active milestone:** F0 — Repository & Production Baseline  
**Status:** IN PROGRESS

## P0 — F0 closure (no production writes)

- [x] Record current main SHA and repository metadata.
- [x] Record current Vercel production deployment and exact source SHA.
- [x] Record current Vercel project domains.
- [x] Retrieve current open PR inventory.
- [x] Compare PR #35 and PR #37 against main.
- [x] Record stale-documentation risk and create a detailed master roadmap.
- [x] Retrieve exact main SHA checks/workflow conclusions (Static Quality and Vercel status SUCCESS).
- [ ] Inspect all open PRs #1–#37 and classify their unique diffs.
- [ ] Inspect current source routes and map product capabilities.
- [x] Inspect Supabase migration ledger, public schema/RLS, policies, key functions, Storage buckets and linter issues (read-only); complete Auth settings still UNKNOWN.
- [x] Reconcile the 15 migration files in main against the 15 live migration ledger entries; versions/names match.
- [ ] Run safe production browser smoke for public and owner auth-boundary routes.
- [ ] Build feature/evidence matrix and close F0.

## P1 — Next milestone selection (blocked on F0)

Do not begin until F0 closure report identifies the highest-priority gap:
- [ ] Choose between F1 onboarding/product UX, F2 security/tenant authorization, F3 booking reliability, or a narrow remediation task.
- [ ] Define acceptance criteria, data/security impact and rollback.
- [ ] Create fresh branch from current main.
- [ ] Add regression tests before behavior changes where feasible.
- [ ] Run exact required quality gates and review final diff.
- [ ] Update state, plan, tasks and handoff.

## Open PR disposition queue

- [ ] #37 — TypeSafe Jev routing: diverged (10 ahead / 1 behind); review exact diff, rebase decision, provider smoke evidence.
- [ ] #35 — Social handle normalization: diverged (1 ahead / 2 behind); determine whether main already contains the behavior.
- [ ] #5, #8, #10, #11, #12 — historical stacked drafts; inspect exact unique changes before marking superseded/closing.
- [ ] #1–#4 — historical bootstrap/SIMT prototype work; inspect exact unique changes before archive/closure.
- [ ] Inspect any additional open PR discovered during the next live inventory.

## Guardrails

- No direct commits to main.
- No blind PR merges or closures.
- No migrations or SQL writes during F0.
- No production deploy or custom-domain/DNS changes.
- No paid service or plan upgrade.
- Avoid redundant Vercel Preview deployments; team is on Hobby and a prior daily quota failure is documented.
- Keep Menuun Sites and Menu_V3 separate.
- Keep all status claims evidence-based using VERIFIED / INFERRED / PROPOSED / UNKNOWN / BLOCKED.


## 2026-12-02 F0 evidence update

- [x] Inspect live Supabase migration ledger, public-table RLS, Storage buckets and high-signal policy/function findings (read-only).
- [x] Confirm 15 live migration versions match 15 migration files in main.
- [x] Record exact main Static Quality checks and Vercel production source SHA.
- [x] Inspect diffs and main divergence for open PRs #1, #2, #3, #5, #8, #10, #11, #12, #35, #37 and #39.
- [x] Build provisional evidence-based disposition for each open PR; historical stacked PRs are not to be merged wholesale.
- [ ] Complete full Auth configuration and complete grants/triggers/schema drift review.
- [ ] Confirm intended role permissions for analytics and notifications, then add tests before any proposed policy change.
- [ ] Complete source/test/CI/Preview/Production feature evidence matrix.
- [ ] Complete production browser smoke; browser connector was unavailable in this session.
- [ ] Verify PR #4 state and refresh PR inventory.
- [ ] Close F0 only after the remaining exit criteria are met.

### PR handling decisions
- #35: rebase/port candidate; owner editor still uses generic HTTPS normalizer despite shared platform-aware helper being present in main.
- #37: keep Draft; rebase/review Jev routing and resolve overlapping social-normalization change; live configured-provider smoke remains outstanding.
- #39: documentation PR; both Static Quality jobs passed for head `42da210ba2768eeff7ba63967215e81d4e2f69a2`; no merge yet.
- #1–#12: historical stacked/prototype branches; no wholesale merge or blind close.


## 2026-12-02 — latest F0 verification

- [x] Confirm PR #39 exact-head Static Quality checks both SUCCESS: 46764695176 and 46764689703.
- [x] Confirm PR #4 remains open on obsolete prototype base; exclude from current product merge path.
- [x] Refresh Supabase security/performance/health advisors.
- [x] Inspect live analytics SECURITY DEFINER function definitions and notification SELECT policies.
- [x] Confirm owner workspace loads only owner/manager memberships.
- [ ] Confirm Auth settings through authorized dashboard review (not exposed by current connected read-only tools).
- [ ] Add role-matrix tests for analytics and notification access before any policy/function changes.
- [ ] Complete exhaustive schema/policy/grant/function/trigger drift review.
- [ ] Complete production browser smoke when browser connection is available.
- [ ] Produce final feature evidence matrix and F0 exit decision.


## Latest execution refresh — 2026-12-02

- [x] Verify PR #39 exact head d9f2a620d28c5e569c7b5f7e8f89a32ba0d6c606 and exact-head CI run 46766033337 (both jobs SUCCESS).
- [x] Refresh main CI run 46760636437 (both Static Quality jobs SUCCESS) and Vercel production status/source SHA.
- [x] Run production HTTP-only checks for /, /s/atelier-09, /login/, /owner/ and /signup/; see the F0 feature evidence matrix in the baseline report.
- [x] Refresh read-only Supabase catalog inventory: 12 public tables/RLS, 18 functions split 8 public + 10 private, 10 public triggers, 42 public policies, 12 Storage policies, 82 constraints and 42 indexes.
- [x] Correct previous public-trigger count in the report from 12 to 10 based on fresh pg_catalog evidence.
- [ ] Full migration-to-live-object definition comparison (columns, defaults, constraints, indexes, policies, grants, function bodies and trigger definitions).
- [ ] Authorized Auth settings evidence; connected Supabase tools do not expose it.
- [ ] Owner decision on intended analytics and notification role audiences; no production policy change until confirmed.
- [ ] Browser visual/interaction QA; Opera connector currently reports Browser not connected.
- [ ] Final review of every historical PR's unique commits/diff and disposition; no mass merge/closure.
- [ ] F0 exit review only after the above are complete or explicitly deferred by owner.

### Latest PR #39 disposition
- OPEN / unmerged; exact head and CI evidence recorded above.
- Diff is docs/config only (10 files), including vercel.json docs-branch deployment suppression.
- No docs Preview is required; latest Vercel deployment snapshot for docs branch is CANCELED. Do not create a new Preview.
