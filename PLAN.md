# Active Plan — Menuun Sites

**Current phase:** F0 — Repository & Production Baseline  
**Status:** IN PROGRESS  
**Authoritative detailed plan:** [docs/roadmap/MASTER_EXECUTION_PLAN.md](docs/roadmap/MASTER_EXECUTION_PLAN.md)  
**Latest baseline report:** [docs/reports/F0_REPOSITORY_BASELINE_2026-12-02.md](docs/reports/F0_REPOSITORY_BASELINE_2026-12-02.md)  
**Current handoff:** [docs/SESSION_HANDOFF_CURRENT.md](docs/SESSION_HANDOFF_CURRENT.md)

## Current F0 work packages

- [x] Identify current repository, default branch and main SHA.
- [x] Inspect current stack, scripts and repository operating contract.
- [x] Retrieve open PR inventory.
- [x] Inspect PR #35 and #37 divergence against current main.
- [x] Verify latest Vercel production deployment and its source SHA.
- [x] Verify current Vercel project domain list.
- [x] Create durable master execution plan and current session handoff.
- [x] Retrieve exact GitHub check suite / workflow runs for current main SHA (Static Quality and Vercel status succeeded).
- [x] Perform read-only Supabase migration ledger, schema/RLS/Storage and issue inspection; full Auth settings remain UNKNOWN.
- [ ] Inspect all open PR diffs and commit ancestry; document final dispositions.
- [ ] Map current product journeys to code, tests, CI and production evidence.
- [ ] Perform safe production browser smoke and responsive/RTL/LTR verification.
- [ ] Publish F0 closure report and select next milestone based on evidence.

## Rules

- F0 is diagnostic and documentation-first. Do not implement new product features while critical production/database unknowns remain.
- No SQL, migrations, data writes, Auth/Storage changes, deployments, domain changes, PR merges or PR closures without explicit approval.
- Start all future implementation tasks on a fresh branch from current main.
- Squash merge only.
- Never use a PR description as proof that its code is merged or deployed.
- Keep Menuun Sites independent from Menu_V3.

See the master plan for F1–F9 objectives, acceptance criteria, risks, dependencies and commercial pilot metrics.


## F0 status correction — 2026-12-02

The detailed F0 baseline addendum in `docs/reports/F0_REPOSITORY_BASELINE_2026-12-02.md` supersedes earlier statements that live Supabase state had not been inspected. Migration ledger/schema/RLS/Storage review is now partially evidenced; full Auth settings, complete drift review, browser QA and feature evidence matrix remain open.

PR disposition:
- #35: rebase/port candidate for the owner social editor; main has the shared normalizer but the editor does not yet call it.
- #37: unique Jev routing candidate, keep Draft pending rebase, overlap cleanup and live configured-provider smoke.
- #39: docs-only PR, Static Quality passed at head `42da210ba2768eeff7ba63967215e81d4e2f69a2`.
- Historical #1–#12 stacked PRs are not safe to merge wholesale; extract only individually verified missing test/design cases.
