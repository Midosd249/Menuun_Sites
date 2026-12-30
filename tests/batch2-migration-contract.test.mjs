import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const sql = readFileSync(
  join(root, "supabase/migrations/20261231090000_batch2_studio_team.sql"),
  "utf8",
);
const { RESERVED_SLUGS } = await import("../lib/reserved-slugs.mjs");

const has = (needle) => assert.ok(sql.includes(needle), `missing: ${needle}`);
const lacks = (needle) =>
  assert.ok(!sql.includes(needle), `must not contain: ${needle}`);

test("batch2 migration: header pins the salons ref and code-first deploy", () => {
  has("kphypflbkbcvgcaupxxm");
  has("DEPLOY ORDER");
  has("deploy the batch-2 code first");
  has("apply this migration immediately afterwards");
  assert.ok(sql.trimStart().startsWith("-- Menuun Sites / Batch 2"));
  assert.match(sql, /\nbegin;\n/);
  assert.ok(sql.trimEnd().endsWith("commit;"));
});

test("batch2 migration: specialist role, barber link, one owner", () => {
  has("check (role in ('owner', 'manager', 'receptionist', 'specialist'))");
  has("add column if not exists barber_id uuid");
  has("salon_members_barber_fk");
  has("references public.barbers (salon_id, id)");
  has("on delete restrict");
  has("salon_members_specialist_barber_check");
  has("create unique index if not exists salon_members_one_owner_idx");
  has("create unique index if not exists salon_members_barber_unique_idx");
  has("create or replace function private.salon_role(p_salon_id uuid)");
  has("security definer");
});

test("batch2 migration: salon links, grants and validation trigger", () => {
  has("add column if not exists x_url text");
  has("youtube_url text");
  has("grant select (x_url, youtube_url) on public.salons to anon, authenticated");
  has("tagline_ar, tagline_en, description_ar, description_en, address_en,");
  has("x_url, youtube_url\n) on public.salons to authenticated");
  has("private.validate_salon_profile()");
  has("> 160");
  has("> 2000");
  has("length(new.x_url) > 500");
  has("'^https://[^[:space:]]+$'");
  // Validation only fires for changed values.
  has("new.tagline_ar is distinct from old.tagline_ar");
  has("new.x_url is distinct from old.x_url");
  // EVERY link column is validated, not just the batch-2 pair: a stored
  // javascript:/data: URL in any of them must be rejected on write.
  for (const col of [
    "instagram_url", "tiktok_url", "snapchat_url", "facebook_url",
    "google_maps_url", "website_url", "x_url", "youtube_url",
  ]) {
    has(`new.${col} is distinct from old.${col}`);
    has(`new.${col} := nullif(trim(coalesce(new.${col}, '')), '');`);
    has(`length(new.${col}) > 500 or new.${col} !~ '^https://[^[:space:]]+$'`);
  }
  assert.equal(sql.split("raise exception 'INVALID_SALON_LINK'").length - 1, 8);
});

test("batch2 migration: specialist gets their appointment notifications", () => {
  has("create or replace function private.notify_specialist_appointment()");
  has("create trigger appointments_notify_specialist");
  has("after insert or update of status, barber_id on public.appointments");
  has("sm.role = 'specialist'");
  has("sm.barber_id = new.barber_id");
  has("v_kind := 'appointment_created'");
  has("v_kind := 'appointment_updated'");
  // No duplicate with the owner/manager/receptionist fan-outs, no
  // self-notification, no second appointment_created for the same user.
  has("other.role in ('owner', 'manager', 'receptionist')");
  has("sm.user_id is distinct from (select auth.uid())");
  has("n.kind = 'appointment_created'");
  has("revoke all on function private.notify_specialist_appointment()");
});

test("batch2 migration: non-public reads closed to specialists", () => {
  // media_assets: non-public only for owner/manager/receptionist.
  has("drop policy if exists media_assets_read_published_or_member");
  has("create policy media_assets_read_published_or_member");
  // site_revisions snapshots likewise.
  has("drop policy if exists site_revisions_read_member");
  has("create policy site_revisions_read_member");
  // site_settings draft leaves the direct API; role-checked RPC instead.
  has("drop policy if exists site_settings_read_published_or_member");
  has("revoke select (draft_content) on public.site_settings from anon, authenticated");
  has("create or replace function private.get_site_settings_draft(p_salon_id uuid)");
  has("create or replace function public.get_site_settings_draft(p_salon_id uuid)");
  has("SITE_SETTINGS_ACCESS_REQUIRED");
  // Null role (non-member) must not slip past the guard.
  has("coalesce(private.salon_role(p_salon_id), '') not in ('owner', 'manager', 'receptionist')");
  const section8 = sql.slice(sql.indexOf("-- 8. Non-public reads"));
  assert.ok(section8.includes("private.salon_role(salon_id) in ('owner', 'manager', 'receptionist')"));
  assert.ok(!section8.includes("is_salon_member"), "section 8 must not re-open member-wide reads");
});

test("batch2 migration: slug redirects, cooldown, reserved sync", () => {
  has("create table if not exists public.salon_slug_redirects");
  has("old_slug text primary key");
  has("create or replace function private.change_salon_slug(");
  has("create or replace function public.change_salon_slug(");
  has("SLUG_CHANGE_COOLDOWN");
  has("interval '30 days'");
  has("SLUG_TAKEN");
  has("is_salon_owner(p_salon_id)");
  // Every reserved slug from the JS list appears in SQL (change + create).
  for (const slug of RESERVED_SLUGS) {
    const occurrences = sql.split(`'${slug}'`).length - 1;
    assert.ok(occurrences >= 2, `reserved slug ${slug} not synced in SQL`);
  }
  // create_salon_with_owner refuses redirected slugs.
  has("from public.salon_slug_redirects r where r.old_slug = v_slug");
});

test("batch2 migration: featured services table and RPC-only writes", () => {
  has("create table if not exists public.salon_featured_services");
  has("position smallint not null check (position between 1 and 6)");
  has("primary key (salon_id, position)");
  has("unique (salon_id, service_id)");
  has("references public.services (salon_id, id) on delete cascade");
  has("grant select on public.salon_featured_services to anon, authenticated");
  lacks("grant insert on public.salon_featured_services");
  lacks("grant update on public.salon_featured_services");
  has("create or replace function public.set_featured_services(");
  has("FEATURED_LIMIT");
  has("FEATURED_DUPLICATE");
  has("FEATURED_SERVICE_INVALID");
  has("is_salon_manager(p_salon_id)");
});

test("batch2 migration: full-set ordering RPCs and gallery cap", () => {
  for (const fn of ["set_service_order", "set_barber_order", "set_gallery_order"]) {
    has(`create or replace function private.${fn}(`);
    has(`create or replace function public.${fn}(`);
  }
  has("ORDER_LIST_MISMATCH");
  has("ORDER_DUPLICATE");
  has("private.guard_gallery_limit()");
  has("GALLERY_LIMIT_REACHED");
  has(">= 24");
  has("pg_advisory_xact_lock");
});

test("batch2 migration: payment columns leave the direct API", () => {
  has("revoke select (is_paid, paid_at, paid_amount_sar, payment_method)");
  has("revoke update (is_paid, paid_at, paid_amount_sar, payment_method)");
  has("grant update (status, customer_note, starts_at, ends_at, barber_id)");
  // Operational select grant must not re-include payment columns.
  const grantSelect = sql.match(
    /grant select \(\n([\s\S]*?)\) on public\.appointments to authenticated;/,
  );
  assert.ok(grantSelect, "appointments operational select grant");
  for (const col of ["is_paid", "paid_at", "paid_amount_sar", "payment_method"]) {
    assert.ok(!grantSelect[1].includes(col), `select grant leaks ${col}`);
  }
  has("appointments_read_by_role");
  has("appointments_update_by_role");
  has("appointment_events_read_by_role");
  has("SPECIALIST_CANNOT_RESCHEDULE");
  has("PAYMENT_RPC_REQUIRED");
  has("alter publication supabase_realtime drop table public.appointments");
});

test("batch2 migration: payment RPCs with audit, completed only", () => {
  has("create table if not exists private.appointment_payment_events");
  has("create or replace function public.get_appointment_payments(");
  has("create or replace function public.record_appointment_payment(");
  has("PAYMENT_REQUIRES_COMPLETED");
  has("PAYMENT_ACCESS_REQUIRED");
  has("'owner', 'manager', 'receptionist'");
  has("insert into private.appointment_payment_events");
});

test("batch2 migration: revenue RPCs manager-only via v2", () => {
  // Verified existing signatures from earlier migrations.
  has("revoke all on function public.get_salon_revenue_stats(uuid, date, date)");
  has("revoke all on function public.get_salon_revenue_stats_base(uuid, date, date)");
  has("revoke all on function public.get_salon_analytics_details(uuid, date, date)");
  has("from public, anon, authenticated");
  has("create or replace function public.get_salon_revenue_stats_v2(");
  has("return public.get_salon_revenue_stats(p_salon_id, p_from, p_to);");
});

test("batch2 migration: invitations are hashed, expiring, single-use", () => {
  has("create table if not exists private.salon_invitations");
  has("email_normalized text not null");
  has("check (role in ('manager', 'receptionist', 'specialist'))");
  has("token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$')");
  has("default (now() + interval '7 days')");
  has("salon_invitations_pending_email_idx");
  for (const fn of [
    "create_salon_invitation",
    "list_salon_invitations",
    "revoke_salon_invitation",
    "get_invitation_preview",
    "accept_salon_invitation",
    "set_member_role",
    "set_member_active",
    "list_salon_members",
  ]) {
    has(`create or replace function private.${fn}(`);
    has(`create or replace function public.${fn}(`);
  }
  has("INVITATION_RATE_LIMITED");
  has(">= 20");
  has("email_masked");
  has("EMAIL_NOT_CONFIRMED");
  has("INVITATION_EMAIL_MISMATCH");
  has("ALREADY_MEMBER");
  has("for update");
  // Preview is the only anon-callable new RPC besides none.
  has("grant execute on function public.get_invitation_preview(text) to anon, authenticated");
  lacks("grant execute on function public.accept_salon_invitation(text) to anon");
  lacks("grant execute on function public.create_salon_invitation(uuid, text, text, uuid) to anon");
});

test("batch2 migration: team/slug notifications and locale", () => {
  has("create table if not exists private.user_profiles");
  has("create or replace function public.get_my_locale()");
  has("create or replace function public.set_my_locale(p_locale text)");
  has("add column if not exists locale text");
  for (const kind of [
    "team_invitation_accepted",
    "team_role_changed",
    "slug_changed",
  ]) {
    has(`'${kind}'`);
  }
  has("notifications_kind_check");
  has("new.title := new.kind");
  has("new.locale := coalesce(new.locale, 'ar')");
});

test("batch2 migration: notification reads are recipient-only", () => {
  // Verified pre-existing broad policies are dropped by their real names.
  has("drop policy if exists notifications_read_recipient_or_manager");
  has("drop policy if exists notifications_read_salon_members");
  has("create policy notifications_read_recipient");
  has("using (user_id = (select auth.uid()))");
  has("grant update (read_at) on public.notifications to authenticated");
});

test("batch2 migration: re-runnable shapes throughout", () => {
  // No bare CREATE TABLE / CREATE POLICY without a preceding drop-or-exists
  // guard pattern is hard to prove by regex; assert the common shapes.
  assert.ok(!/create table public\./.test(sql), "bare create table public");
  assert.ok(!/create table private\./.test(sql), "bare create table private");
  assert.ok(!/create index (?!if not exists)/.test(sql), "bare create index");
  assert.ok(
    !/create unique index (?!if not exists)/.test(sql),
    "bare create unique index",
  );
  const policies = sql.match(/create policy (\w+)/g) || [];
  assert.ok(policies.length >= 8);
  for (const policy of policies) {
    const name = policy.replace("create policy ", "");
    has(`drop policy if exists ${name}`);
  }
  const triggers = sql.match(/create trigger (\w+)/g) || [];
  for (const trigger of triggers) {
    const name = trigger.replace("create trigger ", "");
    has(`drop trigger if exists ${name}`);
  }
});
