# Menuun Sites — Master Execution Plan

**Version:** 1.0  
**Created:** 2026-12-02  
**Owner:** Product owner  
**Repository:** `Midosd249/Menuun_Sites`  
**Current verified main:** `4d80f9e56cd865a692a984e9f3bf3b8d1e8a54ea`  
**Current active stage:** F0 — Repository & Production Baseline (IN PROGRESS)

This is the durable execution plan for the Menuun Sites product. It is intentionally written as a decision and evidence system, not as a promise that every listed capability already exists. Each phase must be scoped, implemented, tested, reviewed, and released independently.

---

## 1. Product north star

Build Menuun as an Arabic-first, bilingual digital presence and appointment platform for salons, barbershops, and other appointment-led local businesses in Saudi Arabia and later the wider GCC.

**Proposed positioning:**
> Menuun gives service businesses a premium online presence and a practical path from discovery to appointment — with an owner workspace to manage the business.

The product should combine:
1. **Business presence:** a fast, branded, mobile-first public website for each business.
2. **Service discovery:** clear services, prices, durations, team, location, contact and working hours.
3. **Appointment conversion:** reliable availability and appointment requests/booking, with clear customer and owner states.
4. **Owner operations:** a simple workspace to manage business data, team, services, hours, media, appointments and publishing.
5. **Customer communication:** WhatsApp and carefully scoped notifications.
6. **AI assistance:** grounded answers about published information, never a replacement for deterministic booking or authorization.
7. **Platform operations:** controlled administration, support and auditability.

### Product boundaries

- Menuun Sites is a separate product/repository from Menu_V3. Do not merge the applications or share databases directly.
- Menu_V3 may be used as a read-only reference for selected engineering patterns; its restaurant menu/order/cart/payment domain must not be copied into appointment scheduling.
- AI Agent Foundation is a workflow/security reference, not a runtime dependency unless separately approved.
- Do not sell the product as a full ERP/POS/payments platform until those capabilities actually exist and are verified.
- The marketing site must describe only capabilities proven in the current release.
- AI must not create, modify, confirm or cancel appointments unless a separately designed, permissioned booking action is explicitly implemented and tested. The current merged assistant description says it cannot perform these mutations.

## 2. Target market and competitive position

### 2.1 Initial customer segment

**PROPOSED beachhead:** independent men's barbershops and small salons in Riyadh, typically one to three branches, with an owner or manager who wants:
- A professional Arabic/English presence.
- Clear service and price presentation.
- A simple way for customers to request/book appointments.
- A shareable website/QR and WhatsApp path.
- Less manual back-and-forth and fewer missed appointments.
- A simple owner workflow without the complexity of a large salon ERP.

This segment is a starting point for validation, not a restriction on supported business types. Keep the product architecture configurable for women's salons, spas, beauty studios and other appointment-led services.

### 2.2 Competitor map

The competitive landscape contains different product categories; do not compare them as if all are identical.

| Competitor | Category | Publicly described strengths | Strategic lesson for Menuun |
|---|---|---|---|
| Naeem | Saudi salon management / booking platform | Salon operations, bookings, staff and business tools | Local workflows, Arabic support and owner operations matter |
| SPOT by Slotex | Saudi booking and appointment operations | Scheduling, staff, reminders and booking operations | Appointment reliability and staff calendars are core |
| DINGG | Salon/spa management SaaS | Booking, branches, POS, billing, inventory, staff, marketing and AI claims | Avoid broad ERP feature parity at launch; win on simplicity and onboarding |
| Salons.sa | Saudi salon management platform | Salon tools and published plan tiers | Local pricing and package clarity are important |
| Fresha | Global salon/beauty booking marketplace and management | Discovery, bookings, client and staff operations | Marketplace distribution is a different value proposition from owned business presence |
| Booksy | Global booking and business management | Appointment booking, client management and marketing | Strong booking UX and retention matter; local availability/pricing must be checked |

Official sites for future primary-source revalidation:
- Naeem: https://naeem.com.sa/en/
- SPOT / Slotex: https://slotex.sa/
- DINGG Saudi: https://dingg.app/sa
- Salons: https://salons.sa/en/for-salons/
- Fresha for business: https://www.fresha.com/for-business
- Booksy Biz: https://biz.booksy.com/

**Research quality note:** this is a directional desk-research map, not a hands-on product benchmark. Features are summarized from public positioning and prior research, not independent tests. Prices, packages, local availability, payment methods, contract terms and current product capabilities must be rechecked on official pages before pricing or sales claims. Do not copy competitor feature lists as a Menuun commitment.

### 2.3 Differentiation to validate

1. Arabic-first experience with correct RTL and first-class English LTR.
2. Premium templates that look like the business rather than generic booking forms.
3. Fast owner onboarding and done-with-you setup.
4. Owned customer-facing website and QR sharing instead of dependence on a marketplace.
5. Simple booking operations with reliable availability and clear customer status.
6. WhatsApp as a practical communication channel, without claiming it is an automated booking engine unless implemented.
7. AI answers grounded in published business data, with transparent limitations.

### 2.4 Commercial discovery before committing to pricing

Conduct 10–15 structured conversations with target businesses. Ask about current booking channels, no-shows, staff scheduling, service edits, website/social presence, customer acquisition, monthly software spend, and willingness to pay. Do not lead with feature lists; validate pain and buying behavior.

Pilot metrics:
- Time from signup to published business page.
- Percentage of invited businesses completing setup.
- Number of customer page visits and booking starts.
- Booking completion rate.
- Owner response/confirmation time.
- Appointment completion, cancellation and no-show rates.
- Weekly owner workspace usage.
- Repeat booking rate.
- Support time per business.
- Trial-to-paid conversion and churn when monetization exists.

---

## 3. Delivery principles and evidence labels

Every task, finding and status must use these labels where relevant:

- **VERIFIED:** directly observed in current source, tool result, test, CI, or live system.
- **INFERRED:** a reasonable conclusion from verified evidence, but not directly proven.
- **PROPOSED:** a design or recommendation not yet implemented.
- **UNKNOWN:** evidence unavailable or not yet gathered.
- **BLOCKED:** cannot proceed until a specific prerequisite is resolved.

### Mandatory engineering workflow

1. Read current `AGENTS.md`, `PROJECT_STATE.md`, `PLAN.md`, `TASKS.md`, `SESSION_PROTOCOL.md` and the latest handoff.
2. Re-fetch current main SHA, open PRs, relevant diffs, current CI, Vercel and Supabase state. Git is authoritative over chat memory.
3. Select one bounded milestone and define its acceptance criteria, risk, data impact and rollback before coding.
4. Start a fresh task branch from the latest main. Never commit directly to main.
5. For behavior changes, add regression tests first where feasible.
6. Use real implementations and deterministic authorization. Treat browser/client data and AI output as untrusted.
7. Run only the tests needed for the changed scope, then the required full gates before merge.
8. Review the exact diff and exact CI results for the final commit SHA.
9. For UI changes, run real-browser checks and inspect screenshots at relevant viewports, Arabic RTL, English LTR, keyboard/focus and reduced-motion.
10. Recheck Vercel quota before any preview deployment. Batch release candidates to reduce deployments.
11. Update project state, plan, task list, handoff and relevant architecture/operations docs in the same change.
12. Never perform a production deployment, merge, DB migration, DNS/domain mutation, paid resource creation or Auth setting change without the required approval.

### Release and Git rules

- Fresh short-lived branch from current main for each task.
- Squash merge only.
- Do not merge old long-lived/stacked branches into main.
- Archive historical branches only after confirming exact branch tip SHA and reviewing unique commits.
- Do not close PRs until their unique diff is reviewed and disposition is documented.
- Do not create a deployment for documentation-only work unless explicitly required.
- No production DB operation without a verified live migration baseline, recovery plan and explicit approval.
- Keep Menu_V3 and Menuun Sites independent.

---

## 4. Phase roadmap

## F0 — Repository & Production Baseline
**Status: IN PROGRESS.**  
**Objective:** establish one trustworthy view of source, production, database, CI, open PRs and product behavior before additional feature work.

### Work packages
- F0.1 Repository baseline: main SHA, architecture, source map, scripts, tests and docs.
- F0.2 PR and branch disposition: inspect all open PR diffs, ancestry and checks; classify complete, unique, superseded, risky or blocked.
- F0.3 CI baseline: verify exact workflow runs/check suites on current main and establish required gates.
- F0.4 Vercel baseline: project, production deployment, exact Git SHA, domains, build configuration, quota and rollback reference.
- F0.5 Supabase baseline: read-only migration ledger, schema, RLS, policies, grants, functions, triggers, Storage and Auth.
- F0.6 Product behavior matrix: map public pages, owner workspace, appointment lifecycle, AI, media, notifications and analytics to code/tests/live evidence.
- F0.7 Production browser smoke: public routes, owner auth boundary, mobile/responsive, RTL/LTR, console/network errors.
- F0.8 F0 closure: one evidence report, unknowns and prioritized next phase.

### Exit criteria
- All relevant open PRs have a documented disposition.
- Main checks are known and green on exact SHA.
- Production deployment is mapped to exact SHA and custom-domain status is known.
- Supabase migration/schema drift is understood without mutation.
- Core user journeys have a source/test/live evidence matrix.
- Critical unknowns have owners and explicit next actions.

**Do not start F1/F2 feature implementation while F0 reveals critical data/auth drift.**

## F1 — Product Experience & Onboarding
**Objective:** make the journey from landing page to a published, credible business page clear and low-friction.

### Scope
- Product-led marketing homepage and truthful feature pages.
- Signup/login UX only after F2 identity lifecycle is ready.
- Business onboarding: business type, name, location, locale, timezone, currency, contact.
- Business profile and owner workspace navigation.
- Guided setup checklist: profile → services → team → hours → template → media → preview → publish.
- Empty states, validation, autosave or explicit save semantics.
- Arabic RTL and English LTR parity.
- Responsive, accessible components and real customer-facing content.

### Acceptance
- New owner can complete onboarding without hidden/manual DB work.
- No fake success states.
- Every action has a clear result, loading state and recoverable error.
- Mobile-first UX and locale behavior pass browser tests.
- Product claims match current production behavior.

## F2 — Identity, Tenant Authorization & Data Security
**Objective:** make identity, business membership, roles and tenant isolation secure by default.

### Scope
- Authentication lifecycle: signup, login, logout, email verification, recovery, session refresh/revocation.
- Business provisioning and membership lifecycle.
- Roles and permissions with least privilege.
- Active business context resolved server-side, never trusted from client state.
- RLS for every tenant-owned table.
- Storage policies for business media.
- Server-side authorization on every read/write and RPC.
- Audit events for security-sensitive mutations.
- Rate limits and abuse protection for public endpoints.

### Acceptance
- Cross-tenant read/write attempts fail in both application and database tests.
- Inactive/revoked membership cannot access data.
- Role matrix tests cover owner, manager, receptionist/staff and anonymous visitors.
- No service-role/provider secrets reach client bundles or logs.
- Recovery and email lifecycle tested end-to-end.
- No public signup enablement until all gates pass.

## F3 — Booking Engine Reliability
**Objective:** ensure a customer cannot be offered or create invalid/conflicting appointments.

### Scope
- Services with duration, price, active state and optional buffers.
- Staff and service eligibility.
- Branch/business working hours, breaks, days off and holidays.
- Business timezone and explicit conversion between local time and UTC.
- Availability generation with lead time, booking horizon and slot interval.
- Appointment request/confirmation lifecycle.
- Cancellation, rescheduling, rejection and completion.
- Concurrency and double-booking protection at database transaction/constraint level.
- Idempotency for repeated submissions.
- Customer contact validation and consent.
- Owner calendar/list and status updates.
- Notifications and reminder policy.
- Audit trail and clear customer-facing status.

### Acceptance
- Timezone and daylight-saving behavior is explicitly tested where applicable.
- Two concurrent requests for the same slot cannot both reserve it.
- Client cannot bypass availability or submit arbitrary tenant/staff/service identifiers.
- Every state transition is validated server-side.
- Booking E2E covers all templates, locales and viewport classes.
- No real booking is used for QA without explicit owner instruction.

## F4 — Public Business Website & Template System
**Objective:** let each business publish a distinctive, fast, accurate public website.

### Scope
- Typed, versioned template contract.
- Atelier / Oasis / Forge Men (verify exact current names in main before exposing them; PR #38 describes Atelier, Oasis, Forge Men).
- Consistent content model across templates.
- Brand settings: logo, colors, typography, layout, images.
- Service, staff, gallery, location and contact sections.
- Arabic/English content and SEO metadata.
- Preview, publish, unpublish, draft/published versions.
- Canonical URL and stable slug behavior.
- QR destination always points to canonical public page.
- Safe media upload, size/type validation, transformations and private owner controls.
- Public cache invalidation on publish/update.

### Acceptance
- Same business data renders correctly across templates.
- Preview does not leak unpublished content.
- QR links remain stable and correct across Preview/Production.
- Owner can preview before publishing and revert safely.
- Images are optimized and have meaningful alt text.
- SEO/canonical/sitemap behavior is tested.

## F5 — AI Assistant & Automation
**Objective:** provide useful, grounded assistance without creating security, accuracy or cost risk.

### Scope
- Assistant uses only active, published business facts.
- Arabic/English language behavior.
- Provider routing and fallback with explicit provider/model configuration.
- Server-side secrets only.
- Timeouts, bounded inputs/outputs and request budgets.
- Shared/global rate limiting when traffic warrants it.
- Redacted observability: provider name, latency, outcome class, fallback used.
- No keys, personal chat content or full prompt logging.
- Clear no-answer fallback and escalation to phone/WhatsApp/booking page.
- AI cannot create/change/cancel/confirm appointments unless a separately approved tool contract is implemented.

### Acceptance
- Grounding tests prevent invented prices, hours, services and availability.
- Provider failures do not break public page or booking.
- Live provider smoke test on a published test business.
- Rate limits work across serverless instances before scaling.
- Cost/usage ceilings and privacy policy are documented.

## F6 — Owner Operations & Notifications
**Objective:** help owners manage day-to-day business without requiring support intervention.

### Scope
- Appointment inbox/calendar and filtering.
- Staff/service assignment.
- Status transitions and customer communication.
- Business profile, service, staff, hours, gallery and social link management.
- Realtime updates only where reliable and useful.
- Notifications/reminders with delivery status and retry policy.
- Audit history for owner actions.
- Export/reporting basics.
- Clear permission boundaries for staff roles.

### Acceptance
- Owner workflows persist and reload correctly.
- Duplicate notifications are prevented or idempotent.
- Realtime failure falls back to refresh/polling without data loss.
- All writes are tenant-scoped and audited.

## F7 — Monetization & Subscription Entitlements
**Objective:** introduce sustainable paid plans without breaking customer workflows.

### Scope
- Validate willingness to pay before setting plan prices.
- Define entitlements by capability, limits and business/branch/team usage.
- Trial lifecycle, expiry, grace period, renewal and cancellation.
- Manual approval/invoicing first if commercially appropriate.
- Server-side entitlement enforcement.
- Billing history and owner-facing plan status.
- Payment gateway only after a separate compliance, provider, refund and reconciliation decision.

### Acceptance
- Client cannot spoof plan, payment status or limits.
- Downgrade behavior is defined for existing data and usage.
- Expired accounts retain appropriate read/export access.
- Billing events are idempotent and auditable.
- No payment feature is marketed before live end-to-end verification.

## F8 — SEO, Performance & Growth
**Objective:** make every public business page discoverable and fast.

### Scope
- Metadata, canonical, Open Graph, sitemap and robots.
- LocalBusiness / relevant structured data only when accurate.
- Per-business service and location pages where justified.
- Image optimization, caching and Core Web Vitals.
- Accessibility and semantic HTML.
- Analytics with consent/privacy boundaries.
- UTM/referral tracking and QR attribution.
- Conversion funnel reporting.
- Search Console and operational dashboards.

### Acceptance
- No duplicate canonical/indexing issues.
- Structured data matches visible business information.
- Performance budget passes on representative mobile pages.
- Analytics do not leak personal or sensitive data.

## F9 — Commercial Pilot & Launch Readiness
**Objective:** release to a small set of real businesses with support and recovery processes.

### Scope
- Security review and tenant isolation evidence.
- Backup/restore and disaster recovery rehearsal.
- Production monitoring, error alerts and support workflow.
- Privacy, terms, data retention and customer communication.
- Customer onboarding checklist and migration/import policy.
- Support response process and escalation.
- Pilot cohort, success metrics and feedback loop.
- Rollback and incident response.
- Launch sign-off.

### Acceptance
- Backup restoration proven in a safe environment.
- No unresolved critical/high security findings.
- Real booking and cancellation lifecycle tested with a pilot business.
- Owner support and incident procedures are operational.
- Product marketing, plan limits and customer terms match actual capability.
- Owner explicitly approves commercial launch.

---

## 5. Recommended sequence and dependencies

| Order | Phase | Dependency | Why |
|---|---|---|---|
| 1 | F0 | None | Establish trustworthy truth |
| 2 | F1 | F0 | Fix onboarding and product experience based on actual source |
| 3 | F2 | F0, partly parallel with F1 | Identity and tenant safety gate |
| 4 | F3 | F2 | Booking must use verified tenant identity and authorization |
| 5 | F4 | F2, F3 contracts | Publish accurate data and safe booking entry |
| 6 | F5 | F2, F3/F4 data contracts | Ground AI in published facts and reliable booking availability |
| 7 | F6 | F2/F3 | Owner operational workflows |
| 8 | F7 | Stable product and pilot evidence | Monetize only after value/limits validated |
| 9 | F8 | F4/F5 stable public surfaces | Growth and SEO optimization |
| 10 | F9 | All critical release gates | Real customer launch |

This is a dependency sequence, not a rigid calendar. Do not parallelize changes that share a database contract or release risk without explicit coordination.

## 6. First 90-day execution outline

This is a proposed planning cadence, not a commitment to dates or a forecast of engineering throughput.

### Days 1–10: F0 closure
- Finish Supabase read-only audit.
- Verify main checks and product smoke.
- Resolve PR inventory.
- Produce current feature/evidence matrix.
- Select the next critical product gap.

### Days 11–25: F2/F3 design and reliability
- Freeze identity/membership/role contract.
- Map booking schema and RPC contracts.
- Test concurrency, timezone and state transitions.
- Fix only high-confidence critical defects.

### Days 26–45: owner journey
- Complete onboarding and owner flows.
- Ensure services, staff, hours, media and publishing persist.
- Validate template consistency and QR destinations.

### Days 46–60: AI, notification and operational hardening
- Validate assistant provider path and fallbacks.
- Add safe observability and shared rate limit if justified.
- Verify reminders/notifications and owner operations.

### Days 61–75: pilot readiness
- Backup/restore rehearsal.
- Monitoring, privacy, terms, support and incident process.
- Test with internal/friendly businesses in controlled conditions.

### Days 76–90: controlled pilot
- Onboard a small cohort.
- Measure activation, booking conversion, appointment completion and retention.
- Prioritize based on actual usage rather than feature volume.

---

## 7. Definition of done for every milestone

Every milestone must have:
1. Scope and non-goals.
2. Exact baseline commit and task branch.
3. Acceptance criteria and failure cases.
4. Data/security impact assessment.
5. Implementation summary and changed file list.
6. Tests added/changed and exact commands.
7. CI workflow run IDs and final SHA.
8. Browser evidence for UI work.
9. Migration status and verification evidence, if applicable.
10. Preview/Production status with deployment ID and SHA, if applicable.
11. Rollback/compensation plan.
12. Remaining unknowns and next milestone.
13. Updated project state, plan, tasks and session handoff.

A green build does not prove production behavior. An HTTP 200 does not prove a working user journey. A migration file in Git does not prove the migration is applied. A deployment marked READY does not prove business logic works end-to-end.

## 8. Decisions and constraints to preserve

- Keep the product Arabic-first and bilingual.
- Keep Menuun Sites separate from Menu_V3.
- Do not use Menu_V3 restaurant order/cart/payment logic for appointment scheduling.
- Keep AI advisory and grounded.
- No public signup before auth, email, membership, RLS and recovery are verified.
- No database writes until live schema/migration drift is understood.
- No production deploy or custom domain/DNS change without approval.
- Respect Vercel Hobby deployment budget; avoid redundant previews.
- Do not add paid services or upgrade plans without explicit owner decision.
- Prefer a small, high-quality pilot over a broad but unreliable feature set.

## 9. Current immediate next task

**F0.5 — Supabase Read-only Baseline & Migration Reconciliation.**

Before coding any new feature:
1. Discover the currently connected Supabase project using the existing connector.
2. Confirm project identity without exposing credentials.
3. Read the migration ledger and live schema.
4. Compare every migration in `supabase/migrations/` against the live state.
5. Inspect RLS, policies, grants, functions, Storage and Auth settings.
6. Write a drift report; do not apply anything.
7. In parallel, retrieve exact GitHub checks for current main and inspect the complete diffs of all open PRs.

Only after F0 closure should the next implementation milestone be selected.


## 10. Security findings to resolve before F0 closure / implementation selection

The 2026-12-02 live review confirmed two authorization-scope mismatches that must be handled deliberately, not patched blindly:

1. **Analytics RPC role boundary:** Owner workspace filters memberships to `owner` and `manager`, but the three SECURITY DEFINER analytics RPCs authorize any active salon member. Existing tests cover owner and outsider only. Next: define role matrix, add owner/manager/receptionist/staff/outsider tests, then propose a reviewed migration that enforces the agreed boundary.
2. **Notification SELECT boundary:** the recipient-or-manager policy overlaps with an all-active-members policy. PostgreSQL OR semantics mean the latter grants every active salon member visibility of salon notifications. Next: confirm intended audience and notification payload sensitivity, add role tests, then narrow the policy if owner/manager-only is intended.

Do not apply either database change in F0. Existing business data is present and production SQL changes require a reviewed migration, isolated test evidence, live drift reconciliation and explicit release approval.

## 11. Current F0 blockers

- Supabase Auth settings are not exposed by the current connected read-only tools; obtain authorized dashboard evidence without changing settings.
- Production browser smoke is pending browser connectivity.
- Complete object-level schema/policy/grant/function/trigger drift comparison is pending.
- Final feature evidence matrix and F0 exit review are pending.

PR #39's latest exact-head Static Quality runs `46764695176` and `46764689703` both succeeded. It remains open and unmerged; do not assume CI success alone authorizes merge or production deployment.
