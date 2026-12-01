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
