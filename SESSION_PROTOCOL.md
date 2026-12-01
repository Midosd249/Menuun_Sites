# Session Protocol — Menuun Sites

## Mandatory startup sequence

1. Read `AGENTS.md`.
2. Read `docs/SESSION_HANDOFF_CURRENT.md`.
3. Read `docs/reports/F0_REPOSITORY_BASELINE_2026-12-02.md`.
4. Read `docs/roadmap/MASTER_EXECUTION_PLAN.md`.
5. Read `PROJECT_STATE.md`, `PLAN.md`, and `TASKS.md`.
6. Read `docs/architecture/nextjs-platform-architecture.md`, `docs/ops/ci-policy.md`, and task-specific source/tests/migrations.
7. Re-fetch current GitHub main SHA, open PRs and exact diffs, CI checks, Vercel deployment/domain state, and Supabase state as relevant. Git and live tool evidence supersede every old report or chat memory.

## Execution rules

1. Label findings `VERIFIED`, `INFERRED`, `PROPOSED`, `UNKNOWN`, or `BLOCKED`.
2. Select one active task and define acceptance criteria, risks, data impact and rollback before implementation.
3. Use a fresh short-lived branch from the latest main; never commit directly to main.
4. For behavior changes, add/fix tests first where feasible.
5. Implement the smallest complete, reversible change. Keep secrets and authorization server-side.
6. Inspect exact CI runs for the final commit SHA. For UI, use real-browser evidence and check RTL/LTR, mobile, keyboard, focus and reduced motion.
7. Check Vercel quota before any needed deployment. Avoid deployments for documentation-only work and batch compatible releases.
8. Update `PROJECT_STATE.md`, `PLAN.md`, `TASKS.md`, and `docs/SESSION_HANDOFF_CURRENT.md` consistently. Keep dated reports as immutable historical evidence.
9. Do not deploy production, change Vercel/domain settings, create paid resources, apply database migrations, change Auth/Storage settings, mutate production data, merge or close PRs without explicit authorization and verified prerequisites.
10. Squash merge only. Do not merge historical stacked branches into main. Preserve old branch tips before any approved archival action.
11. Never claim a migration is applied because a SQL file exists; never claim a feature is live because a PR description says so; never claim end-to-end success from HTTP 200 alone.

## Current milestone

F0 — Repository & Production Baseline remains IN PROGRESS. See the current handoff and master plan for verified SHA, known unknowns, exact next actions and guardrails.
