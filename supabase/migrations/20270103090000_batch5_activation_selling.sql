-- Menuun Sites / Batch 5 — activation & selling without electronic
-- payment (2027-01-03)
--
-- Apply ONLY to the salons Supabase project ref kphypflbkbcvgcaupxxm.
-- Verify the project ref in the dashboard URL before running. NEVER apply
-- this to any other project (in particular not the restaurants project
-- Menu_V3, ref ublxptcqefujkbeepylc). The coordinator prepares the
-- copy-paste version with its ref-verification header; this file is the
-- canonical migration.
--
-- What this batch is: plans, a 14-day trial, manual activation by a
-- platform admin after an out-of-band payment (bank transfer / cash),
-- simple sequential invoices, and plan limits. There is NO payment
-- gateway, NO card collection and NO automatic charging in this batch
-- (zero budget). subscription_payments.source is 'manual' today; a
-- future gateway writes source='gateway' rows into the same table and
-- reuses the same activation path.
--
-- Plans (single source of truth: lib/plans.mjs; private.plan_limits()
-- below mirrors it and a contract test keeps them in sync). Prices are
-- SAR/month, VAT-inclusive:
--   solo   مستقل     59  — 1 specialist, 15 active services, 1 salon
--   small  فريق صغير 119 — 5 specialists, 40 active services, 1 salon
--   growth نمو       189 — 10 specialists, services effectively
--                          unlimited (finite cap 10000 so the database
--                          enforces a real number), up to 3 salons
--                          (the pre-existing per-account hard cap).
-- Managed setup is "اطلب عرضاً" (request a quote) — no price anywhere.
--
-- Contents:
--  1. private.platform_admins (no API grants at all) +
--     private.is_platform_admin() / public.is_platform_admin().
--     NO admin is seeded by this migration and no email is invented:
--     after applying, the coordinator runs ONE bootstrap step through
--     the salons connector, looking up Ahmed's existing account
--     (ahmed16060080@gmail.com) in auth.users at that moment:
--       select private.bootstrap_platform_admin_by_email(
--         'ahmed16060080@gmail.com');
--     That function is executable only by postgres/service_role (all
--     API roles are revoked), raises PLATFORM_ADMIN_USER_NOT_FOUND if
--     the account does not exist, and is idempotent. Afterwards an
--     existing admin can grant/revoke further admins by email through
--     admin_grant_platform_admin / admin_revoke_platform_admin.
--  2. public.salon_subscriptions (one row per salon): plan_key,
--     status trial/active/expired/suspended, trial_ends_at,
--     current_period_end, admin notes, suspension fields. The
--     EFFECTIVE status is computed from dates
--     (private.subscription_effective_status): a trial/active row past
--     its end date reads as expired everywhere, with the end date
--     visible to the owner — no cron job flips rows.
--  3. public.subscription_payments: manual payments (amount, method
--     bank_transfer/cash/other, transfer reference, paid period,
--     recorded_by admin, simple sequential invoice_number INV-000001
--     from a sequence, source manual/gateway for the future).
--     public.subscription_events: append-only audit of trial start,
--     activation/extension, suspension and reactivation.
--  4. RLS, strict: a salon owner reads ONLY their own salon's
--     subscription (column grants exclude admin notes) and their own
--     invoices; events are admin-only; platform_admins is private
--     with no grants. All writes go through security-definer RPCs
--     that check is_platform_admin(). No owner can see another salon.
--  5. Automatic trial: an AFTER INSERT trigger on salons creates a
--     14-day trial on the "small" plan for every new salon, however it
--     is created. Salons that already exist when this migration is
--     applied (e.g. Atelier 09) get the same 14-day trial starting at
--     apply time, so nothing breaks on deploy day. Re-running this
--     migration never resets a trial or a paid period.
--  6. Plan limits enforced in the database (triggers on barbers /
--     services): adding or reactivating a specialist/service beyond
--     the plan limit raises PLAN_SPECIALIST_LIMIT_REACHED /
--     PLAN_SERVICE_LIMIT_REACHED. Existing rows above a limit are
--     grandfathered — nothing is deleted or deactivated; only NEW
--     activations are refused until usage is back under the limit.
--     A BEFORE INSERT trigger on salons enforces salons-per-account
--     (1 on solo/small/trial, up to 3 with an open growth
--     subscription, hard cap 3 as before; platform admins bypass so
--     demo/support salons stay possible). Error messages are bare
--     codes the UI translates (lib/plans.mjs).
--  7. Merciful expiry: when the trial/subscription ends or is
--     suspended, NEW public-web bookings stop with the distinct code
--     SALON_SUBSCRIPTION_INACTIVE (a BEFORE INSERT trigger on
--     appointments where source='public_web', so every public booking
--     path — legacy, multi-service and manage-link variants — is
--     covered without rewriting those RPCs). The public salon page
--     stays up, existing future appointments are untouched (clients
--     can still view/cancel/reschedule via their manage link), the
--     studio stays fully accessible, and manual studio bookings keep
--     working so the salon can serve walk-ins while it renews.
--     get_public_salon_booking_state(slug) lets the public page show
--     the polite paused message up front; it reveals only a boolean.
--  8. Admin RPCs (all audited in subscription_events):
--       admin_list_salons(search?, status?, limit?, offset?)
--       admin_get_salon_subscription(salon_id)  (detail+payments+events)
--       admin_activate_subscription(salon_id, plan_key, months,
--         amount_sar, payment_method, payment_reference, notes?,
--         idempotency_key, comp_reason?)
--         — extends from the current end date while still open, else
--           from now; creates the manual payment + invoice.
--         IDEMPOTENT: the caller generates one uuid per activation
--         intent; replaying it returns the original payment/invoice
--         without extending again, and reusing a transfer reference
--         for the same salon (amount > 0, not voided) is refused
--         with PAYMENT_REFERENCE_DUPLICATE. The server computes the
--         expected amount (private.plan_prices x months, mirroring
--         lib/plans.mjs) and refuses less unless an explicit
--         comp_reason is given (that is also how a free activation
--         works; its reference is then optional).
--         PLAN CHANGES: while a trial/paid period is still open the
--         new plan is scheduled (pending_plan_key/pending_from =
--         the new period's start) and governs limits/salon-count
--         only from pending_from. Downgrades are therefore always
--         deferred to the paid period they bought, and — decision,
--         documented — an upgrade bought during the trial grants
--         NO extra limits or salons before the paid period starts
--         (no proration exists in this batch; the trial keeps the
--         trial plan's limits until it ends). Activating after
--         expiry applies the plan immediately.
--       admin_correct_subscription(salon_id, reason,
--         new_current_period_end?, void_payment_id?)
--         — audited undo: shorten the paid period and/or void a
--           payment (voiding alone subtracts that payment's period
--           length from the current end). Reason is mandatory and
--           lands in subscription_events ('corrected').
--       admin_suspend_subscription(salon_id, reason)
--       admin_reactivate_subscription(salon_id, notes?)
--     Owner RPC: get_my_salon_subscription(salon_id) — owner (or
--     platform admin) only; includes limits, usage, days remaining
--     and the salon's invoices.
--
-- DEPLOY ORDER: deploy the batch-5 code first (UI must tolerate the
-- RPCs not existing yet), then apply this migration immediately
-- after — the 14-day trial clock for existing salons starts at apply
-- time, so do not apply it days before the selling UI is live. Then
-- run the one bootstrap step above, and set
-- NEXT_PUBLIC_PLATFORM_WHATSAPP in the hosting environment (the UI
-- hides the WhatsApp contact button until it is set; no number is
-- hard-coded). Old code keeps working after the migration: public
-- booking only changes for salons whose trial later expires.
--
-- This migration is re-runnable (idempotent): tables/columns/indexes
-- use IF NOT EXISTS, constraints/policies/triggers are dropped if they
-- exist and recreated, functions use CREATE OR REPLACE, backfills
-- only insert missing rows, grants/revokes converge.

begin;

-- ---------------------------------------------------------------------------
-- 1. Platform admins + plan limits + status helpers
-- ---------------------------------------------------------------------------
create table if not exists private.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  granted_by uuid references auth.users (id) on delete set null,
  note text check (note is null or length(note) <= 500),
  created_at timestamptz not null default now()
);
alter table private.platform_admins enable row level security;
-- No policies, no grants: membership is only ever tested through
-- is_platform_admin() and changed through the guarded RPCs below.
revoke all on table private.platform_admins
  from public, anon, authenticated;

create or replace function private.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select (select auth.uid()) is not null and exists (
    select 1 from private.platform_admins pa
    where pa.user_id = (select auth.uid())
  );
$function$;
revoke all on function private.is_platform_admin() from public, anon;
grant execute on function private.is_platform_admin() to authenticated;

-- UI gate: "am I a platform admin?" Reveals nothing about anyone else.
create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select private.is_platform_admin();
$wrapper$;
revoke all on function public.is_platform_admin() from public, anon;
grant execute on function public.is_platform_admin() to authenticated;

create or replace function private.require_platform_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if (select auth.uid()) is null then
    raise exception 'AUTH_REQUIRED' using errcode = '28000';
  end if;
  if not private.is_platform_admin() then
    raise exception 'PLATFORM_ADMIN_REQUIRED' using errcode = '42501';
  end if;
  return (select auth.uid());
end;
$function$;
revoke all on function private.require_platform_admin()
  from public, anon, authenticated;

-- Mirror of lib/plans.mjs (prices there; limits here). Keep in sync —
-- tests/batch5-backend.test.mjs asserts every number below.
create or replace function private.plan_limits(p_plan_key text)
returns table (
  max_specialists integer,
  max_active_services integer,
  max_salons integer
)
language sql
immutable
set search_path = ''
as $function$
  select case p_plan_key
           when 'solo' then 1
           when 'small' then 5
           when 'growth' then 10
         end,
         case p_plan_key
           when 'solo' then 15
           when 'small' then 40
           when 'growth' then 10000
         end,
         case p_plan_key
           when 'solo' then 1
           when 'small' then 1
           when 'growth' then 3
         end
  where p_plan_key in ('solo', 'small', 'growth');
$function$;
revoke all on function private.plan_limits(text)
  from public, anon, authenticated;

-- Price table mirroring lib/plans.mjs price_sar_monthly (SAR/month,
-- VAT-inclusive). The activation RPC computes the expected amount
-- from here, never from a client-supplied price. A contract test
-- keeps these numbers in sync with lib/plans.mjs.
create table if not exists private.plan_prices (
  plan_key text primary key
    check (plan_key in ('solo', 'small', 'growth')),
  price_sar_monthly numeric(10, 2) not null check (price_sar_monthly > 0)
);
alter table private.plan_prices enable row level security;
revoke all on table private.plan_prices from public, anon, authenticated;
insert into private.plan_prices (plan_key, price_sar_monthly) values
  ('solo', 59), ('small', 119), ('growth', 189)
on conflict (plan_key) do update
  set price_sar_monthly = excluded.price_sar_monthly;

create or replace function private.plan_price(p_plan_key text)
returns numeric
language sql
stable
security definer
set search_path = ''
as $function$
  select pp.price_sar_monthly from private.plan_prices pp
  where pp.plan_key = p_plan_key;
$function$;
revoke all on function private.plan_price(text)
  from public, anon, authenticated;

-- Effective status: stored status + dates. Trial/active past their
-- end date are expired; suspended stays suspended until reactivated.
create or replace function private.subscription_effective_status(
  p_status text,
  p_trial_ends_at timestamptz,
  p_current_period_end timestamptz
)
returns text
language sql
stable
set search_path = ''
as $function$
  select case
    when p_status = 'trial'
      then case when p_trial_ends_at > now() then 'trial'
                else 'expired' end
    when p_status = 'active'
      then case when p_current_period_end > now() then 'active'
                else 'expired' end
    when p_status = 'suspended' then 'suspended'
    else 'expired'
  end;
$function$;
revoke all on function private.subscription_effective_status(
  text, timestamptz, timestamptz)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Tables: subscriptions, manual payments (invoices), audit events
-- ---------------------------------------------------------------------------
create table if not exists public.salon_subscriptions (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null unique
    references public.salons (id) on delete cascade,
  plan_key text not null default 'small'
    check (plan_key in ('solo', 'small', 'growth')),
  status text not null default 'trial'
    check (status in ('trial', 'active', 'expired', 'suspended')),
  trial_ends_at timestamptz,
  current_period_end timestamptz,
  -- Scheduled plan change: applies at pending_from (the start of
  -- the paid period it was bought for). Until then plan_key governs
  -- limits and salon count. Both null or both set.
  pending_plan_key text
    check (pending_plan_key is null
           or pending_plan_key in ('solo', 'small', 'growth')),
  pending_from timestamptz,
  -- Admin-only free text; excluded from the owner's column grants.
  notes text check (notes is null or length(notes) <= 1000),
  suspended_at timestamptz,
  suspended_by uuid references auth.users (id) on delete set null,
  suspension_reason text
    check (suspension_reason is null
           or length(trim(suspension_reason)) between 1 and 500),
  -- Stored status before suspension, so reactivation can restore it.
  suspended_from_status text
    check (suspended_from_status is null
           or suspended_from_status in ('trial', 'active', 'expired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'trial' or trial_ends_at is not null),
  check (status <> 'active' or current_period_end is not null),
  check (status <> 'suspended' or suspended_at is not null),
  check ((pending_plan_key is null) = (pending_from is null))
);
-- Re-run safety for a database created by an earlier draft.
alter table public.salon_subscriptions
  add column if not exists pending_plan_key text,
  add column if not exists pending_from timestamptz;
alter table public.salon_subscriptions
  drop constraint if exists salon_subscriptions_pending_pair_check;
alter table public.salon_subscriptions
  add constraint salon_subscriptions_pending_pair_check
  check ((pending_plan_key is null) = (pending_from is null)
         and (pending_plan_key is null
              or pending_plan_key in ('solo', 'small', 'growth')));
create index if not exists salon_subscriptions_status_idx
  on public.salon_subscriptions (status, current_period_end);
alter table public.salon_subscriptions enable row level security;

drop trigger if exists salon_subscriptions_set_updated_at
  on public.salon_subscriptions;
create trigger salon_subscriptions_set_updated_at
  before update on public.salon_subscriptions
  for each row execute function public.set_updated_at();

-- Simple sequential invoice numbers: INV-000001, INV-000002, ...
create sequence if not exists private.subscription_invoice_seq
  as bigint start with 1;
revoke all on sequence private.subscription_invoice_seq
  from public, anon, authenticated;

create table if not exists public.subscription_payments (
  id uuid primary key default gen_random_uuid(),
  -- Payments are financial records: restrict, never cascade-delete
  -- them away with a salon/subscription.
  salon_id uuid not null
    references public.salons (id) on delete restrict,
  subscription_id uuid not null
    references public.salon_subscriptions (id) on delete restrict,
  plan_key text not null
    check (plan_key in ('solo', 'small', 'growth')),
  months integer check (months is null or months between 1 and 24),
  amount_sar numeric(10, 2) not null check (amount_sar >= 0),
  -- Server-computed plan price x months at activation time, and the
  -- explicit comp/discount reason when amount_sar is below it.
  expected_amount_sar numeric(10, 2)
    check (expected_amount_sar is null or expected_amount_sar >= 0),
  comp_reason text
    check (comp_reason is null
           or length(trim(comp_reason)) between 1 and 500),
  -- One uuid per activation intent from the admin form; replaying it
  -- returns this row instead of extending/invoicing again.
  idempotency_key uuid,
  voided_at timestamptz,
  voided_by uuid references auth.users (id) on delete set null,
  void_reason text
    check (void_reason is null
           or length(trim(void_reason)) between 1 and 500),
  currency_code text not null default 'SAR'
    check (currency_code = 'SAR'),
  -- 'manual' today; a future payment gateway writes 'gateway' rows
  -- through the same table/activation path (method then 'card').
  source text not null default 'manual'
    check (source in ('manual', 'gateway')),
  method text not null
    check (method in ('bank_transfer', 'cash', 'other', 'card')),
  -- Transfer reference / receipt number. Required by the activation
  -- RPC whenever money actually moved (amount > 0).
  reference text check (reference is null or length(reference) <= 120),
  period_start timestamptz not null,
  period_end timestamptz not null,
  invoice_number text not null unique
    check (invoice_number ~ '^INV-[0-9]{6,}$'),
  recorded_by uuid references auth.users (id) on delete set null,
  notes text check (notes is null or length(notes) <= 1000),
  created_at timestamptz not null default now(),
  check (period_end > period_start)
);
-- Re-run safety + FK convergence to restrict on earlier drafts.
alter table public.subscription_payments
  add column if not exists months integer,
  add column if not exists expected_amount_sar numeric(10, 2),
  add column if not exists comp_reason text,
  add column if not exists idempotency_key uuid,
  add column if not exists voided_at timestamptz,
  add column if not exists voided_by uuid
    references auth.users (id) on delete set null,
  add column if not exists void_reason text;
alter table public.subscription_payments
  drop constraint if exists subscription_payments_salon_id_fkey;
alter table public.subscription_payments
  add constraint subscription_payments_salon_id_fkey
  foreign key (salon_id) references public.salons (id)
  on delete restrict;
alter table public.subscription_payments
  drop constraint if exists subscription_payments_subscription_id_fkey;
alter table public.subscription_payments
  add constraint subscription_payments_subscription_id_fkey
  foreign key (subscription_id)
  references public.salon_subscriptions (id) on delete restrict;
create index if not exists subscription_payments_salon_created_idx
  on public.subscription_payments (salon_id, created_at desc);
-- Backstops behind the RPC checks (which raise clear codes first):
-- one payment per (salon, idempotency key), and one live paid
-- payment per (salon, transfer reference).
create unique index if not exists subscription_payments_idempotency_uidx
  on public.subscription_payments (salon_id, idempotency_key)
  where idempotency_key is not null;
create unique index if not exists subscription_payments_reference_uidx
  on public.subscription_payments (salon_id, reference)
  where reference is not null and amount_sar > 0 and voided_at is null;
alter table public.subscription_payments enable row level security;

create table if not exists public.subscription_events (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null
    references public.salons (id) on delete cascade,
  subscription_id uuid
    references public.salon_subscriptions (id) on delete set null,
  event_kind text not null check (event_kind in (
    'trial_started', 'activated', 'extended', 'suspended',
    'reactivated', 'corrected')),
  actor_user_id uuid references auth.users (id) on delete set null,
  -- 'platform_admin' for admin RPCs, 'system' for the trial trigger
  -- and the existing-salon backfill.
  actor_kind text not null default 'system'
    check (actor_kind in ('platform_admin', 'system')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists subscription_events_salon_created_idx
  on public.subscription_events (salon_id, created_at desc);
alter table public.subscription_events
  drop constraint if exists subscription_events_event_kind_check;
alter table public.subscription_events
  add constraint subscription_events_event_kind_check
  check (event_kind in (
    'trial_started', 'activated', 'extended', 'suspended',
    'reactivated', 'corrected'));
alter table public.subscription_events enable row level security;

-- RLS: owner reads own subscription/invoices only, admin reads all,
-- events admin-only. Column grants keep admin notes and the
-- recording admin's identity out of the owner's direct reads; the
-- owner RPC returns the same safe shape. No write grants for anyone:
-- every write goes through the security-definer RPCs in section 5.
revoke all on table public.salon_subscriptions
  from public, anon, authenticated;
grant select (
  id, salon_id, plan_key, status, trial_ends_at, current_period_end,
  pending_plan_key, pending_from,
  suspended_at, suspension_reason, created_at, updated_at
) on public.salon_subscriptions to authenticated;

drop policy if exists salon_subscriptions_owner_or_admin_read
  on public.salon_subscriptions;
create policy salon_subscriptions_owner_or_admin_read
  on public.salon_subscriptions for select to authenticated
  using (
    private.is_platform_admin()
    or private.salon_role(salon_id) = 'owner'
  );

revoke all on table public.subscription_payments
  from public, anon, authenticated;
grant select (
  id, salon_id, subscription_id, plan_key, months, amount_sar,
  expected_amount_sar, currency_code,
  source, method, reference, period_start, period_end, invoice_number,
  voided_at, created_at
) on public.subscription_payments to authenticated;

drop policy if exists subscription_payments_owner_or_admin_read
  on public.subscription_payments;
create policy subscription_payments_owner_or_admin_read
  on public.subscription_payments for select to authenticated
  using (
    private.is_platform_admin()
    or private.salon_role(salon_id) = 'owner'
  );

revoke all on table public.subscription_events
  from public, anon, authenticated;
grant select on public.subscription_events to authenticated;

drop policy if exists subscription_events_admin_read
  on public.subscription_events;
create policy subscription_events_admin_read
  on public.subscription_events for select to authenticated
  using (private.is_platform_admin());

-- Is public booking open for this salon right now? A salon with no
-- subscription row is closed (fail-safe): the trial trigger and the
-- backfill below guarantee every salon has a row, so a missing row
-- means something removed it deliberately.
create or replace function private.salon_booking_open(p_salon_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.salon_subscriptions ss
    where ss.salon_id = p_salon_id
      and private.subscription_effective_status(
            ss.status, ss.trial_ends_at, ss.current_period_end)
          in ('trial', 'active')
  );
$function$;
revoke all on function private.salon_booking_open(uuid)
  from public, anon, authenticated;

create or replace function private.record_subscription_event(
  p_salon_id uuid,
  p_subscription_id uuid,
  p_event_kind text,
  p_actor_user_id uuid,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = ''
as $function$
  insert into public.subscription_events
    (salon_id, subscription_id, event_kind, actor_user_id, actor_kind,
     metadata)
  values
    (p_salon_id, p_subscription_id, p_event_kind, p_actor_user_id,
     case when p_actor_user_id is null then 'system'
          else 'platform_admin' end,
     coalesce(p_metadata, '{}'::jsonb));
$function$;
revoke all on function private.record_subscription_event(
  uuid, uuid, text, uuid, jsonb)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Automatic 14-day trial (new salons + existing salons at apply time)
-- ---------------------------------------------------------------------------
-- TRIAL_DAYS = 14 and TRIAL_PLAN_KEY = 'small' in lib/plans.mjs.
create or replace function private.start_salon_trial()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_subscription_id uuid;
begin
  insert into public.salon_subscriptions
    (salon_id, plan_key, status, trial_ends_at)
  values (new.id, 'small', 'trial', now() + interval '14 days')
  on conflict (salon_id) do nothing
  returning id into v_subscription_id;
  if v_subscription_id is not null then
    perform private.record_subscription_event(
      new.id, v_subscription_id, 'trial_started', null,
      jsonb_build_object(
        'plan_key', 'small', 'trial_days', 14,
        'trial_ends_at', now() + interval '14 days',
        'origin', 'salon_created'));
  end if;
  return new;
end;
$function$;
revoke all on function private.start_salon_trial()
  from public, anon, authenticated;

drop trigger if exists salons_start_trial on public.salons;
create trigger salons_start_trial
  after insert on public.salons
  for each row execute function private.start_salon_trial();

-- Existing salons (Atelier 09 included) get the same 14-day trial
-- from apply time so nothing breaks on deploy day. Only salons
-- WITHOUT a subscription row are touched, so re-running this
-- migration never resets a trial or a paid period.
with inserted as (
  insert into public.salon_subscriptions
    (salon_id, plan_key, status, trial_ends_at)
  select s.id, 'small', 'trial', now() + interval '14 days'
  from public.salons s
  where not exists (
    select 1 from public.salon_subscriptions ss
    where ss.salon_id = s.id)
  on conflict (salon_id) do nothing
  returning id, salon_id
)
insert into public.subscription_events
  (salon_id, subscription_id, event_kind, actor_user_id, actor_kind,
   metadata)
select i.salon_id, i.id, 'trial_started', null, 'system',
       jsonb_build_object(
         'plan_key', 'small', 'trial_days', 14,
         'trial_ends_at', now() + interval '14 days',
         'origin', 'batch5_backfill')
from inserted i;

-- ---------------------------------------------------------------------------
-- 4. Plan limits + merciful expiry, enforced by triggers
-- ---------------------------------------------------------------------------
-- The plan governing limits RIGHT NOW: a scheduled pending plan only
-- counts once its paid period has begun (pending_from <= now). This
-- one rule defers downgrades and trial-time upgrades alike.
create or replace function private.subscription_effective_plan_key(
  p_subscription public.salon_subscriptions
)
returns text
language sql
stable
set search_path = ''
as $function$
  select case
    when p_subscription.pending_plan_key is not null
         and p_subscription.pending_from <= now()
      then p_subscription.pending_plan_key
    else p_subscription.plan_key
  end;
$function$;
revoke all on function private.subscription_effective_plan_key(
  public.salon_subscriptions)
  from public, anon, authenticated;

-- The plan governing a salon's limits. A missing subscription row
-- falls back to the trial plan's limits (never unlimited).
create or replace function private.salon_plan_key(p_salon_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    (select private.subscription_effective_plan_key(ss)
     from public.salon_subscriptions ss
     where ss.salon_id = p_salon_id),
    'small');
$function$;
revoke all on function private.salon_plan_key(uuid)
  from public, anon, authenticated;

-- Specialists: refuse only NEW activations beyond the limit (insert
-- of an active specialist, reactivating one, or moving one into a
-- full salon). Editing an already-active specialist never fires this
-- trigger, and rows above the limit after a downgrade are
-- grandfathered — nothing is deleted or deactivated.
create or replace function private.enforce_specialist_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_limit integer;
  v_active integer;
begin
  if not new.is_active then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.is_active
     and old.salon_id = new.salon_id then
    return new;
  end if;
  -- Serialize count-then-activate per salon.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'menuun:plan-limit:specialists:' || new.salon_id::text, 0));
  select l.max_specialists into v_limit
  from private.plan_limits(private.salon_plan_key(new.salon_id)) l;
  select count(*) into v_active
  from public.barbers b
  where b.salon_id = new.salon_id and b.is_active and b.id <> new.id;
  if v_active >= v_limit then
    raise exception 'PLAN_SPECIALIST_LIMIT_REACHED'
      using errcode = '22023';
  end if;
  return new;
end;
$function$;
revoke all on function private.enforce_specialist_limit()
  from public, anon, authenticated;

drop trigger if exists barbers_plan_limit on public.barbers;
create trigger barbers_plan_limit
  before insert or update of is_active, salon_id on public.barbers
  for each row execute function private.enforce_specialist_limit();

create or replace function private.enforce_service_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_limit integer;
  v_active integer;
begin
  if not new.is_active then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.is_active
     and old.salon_id = new.salon_id then
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'menuun:plan-limit:services:' || new.salon_id::text, 0));
  select l.max_active_services into v_limit
  from private.plan_limits(private.salon_plan_key(new.salon_id)) l;
  select count(*) into v_active
  from public.services s
  where s.salon_id = new.salon_id and s.is_active and s.id <> new.id;
  if v_active >= v_limit then
    raise exception 'PLAN_SERVICE_LIMIT_REACHED'
      using errcode = '22023';
  end if;
  return new;
end;
$function$;
revoke all on function private.enforce_service_limit()
  from public, anon, authenticated;

drop trigger if exists services_plan_limit on public.services;
create trigger services_plan_limit
  before insert or update of is_active, salon_id on public.services
  for each row execute function private.enforce_service_limit();

-- Salons per account: 1 on solo/small (trial included), up to 3 with
-- an open growth subscription, hard cap 3 (the pre-existing
-- create_salon_with_owner cap, kept there too). Platform admins
-- bypass so demo/support salons remain possible. Existing accounts
-- above their allowance keep their salons; only new creation stops.
create or replace function private.enforce_salon_account_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_existing integer;
begin
  if exists (
    select 1 from private.platform_admins pa
    where pa.user_id = new.created_by
  ) then
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'menuun:salon-limit:' || new.created_by::text, 0));
  select count(*) into v_existing
  from public.salons s
  where s.created_by = new.created_by;
  if v_existing >= 3 then
    raise exception 'SALON_LIMIT_REACHED' using errcode = '22023';
  end if;
  if v_existing >= 1 and not exists (
    select 1
    from public.salons s
    join public.salon_subscriptions ss on ss.salon_id = s.id
    where s.created_by = new.created_by
      and private.subscription_effective_plan_key(ss) = 'growth'
      and private.subscription_effective_status(
            ss.status, ss.trial_ends_at, ss.current_period_end)
          in ('trial', 'active')
  ) then
    raise exception 'PLAN_SALON_LIMIT_REACHED' using errcode = '22023';
  end if;
  return new;
end;
$function$;
revoke all on function private.enforce_salon_account_limit()
  from public, anon, authenticated;

drop trigger if exists salons_account_plan_limit on public.salons;
create trigger salons_account_plan_limit
  before insert on public.salons
  for each row execute function private.enforce_salon_account_limit();

-- Merciful expiry: only NEW public-web bookings stop. Manual studio
-- bookings (reception_manual/phone/walk_in/owner_manual), existing
-- appointments, manage-link cancel/reschedule and the whole studio
-- are untouched. One trigger covers every public booking path
-- (legacy single, multi-service, manage-link variants) because they
-- all insert with source='public_web'.
create or replace function private.enforce_subscription_booking_gate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.source = 'public_web'
     and not private.salon_booking_open(new.salon_id) then
    raise exception 'SALON_SUBSCRIPTION_INACTIVE'
      using errcode = '42501';
  end if;
  return new;
end;
$function$;
revoke all on function private.enforce_subscription_booking_gate()
  from public, anon, authenticated;

drop trigger if exists appointments_subscription_gate
  on public.appointments;
create trigger appointments_subscription_gate
  before insert on public.appointments
  for each row execute function private.enforce_subscription_booking_gate();

-- ---------------------------------------------------------------------------
-- 5. RPCs: owner read, public booking state, platform-admin operations
-- ---------------------------------------------------------------------------
-- Shared subscription payload. p_include_admin adds the admin-only
-- notes/suspension actor; the owner shape never carries them.
create or replace function private.subscription_json(
  p_subscription public.salon_subscriptions,
  p_include_admin boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_effective text := private.subscription_effective_status(
    p_subscription.status, p_subscription.trial_ends_at,
    p_subscription.current_period_end);
  v_ends_at timestamptz := case
    when p_subscription.status = 'trial'
      then p_subscription.trial_ends_at
    else coalesce(p_subscription.current_period_end,
                  p_subscription.trial_ends_at)
  end;
  v_limits record;
  v_payload jsonb;
  v_effective_plan text :=
    private.subscription_effective_plan_key(p_subscription);
  -- A pending plan whose start has passed is already the effective
  -- plan; only a future one is reported as pending.
  v_pending_plan text := case
    when p_subscription.pending_from > now()
      then p_subscription.pending_plan_key end;
begin
  select * into v_limits
  from private.plan_limits(v_effective_plan);
  v_payload := jsonb_build_object(
    'salon_id', p_subscription.salon_id,
    'plan_key', v_effective_plan,
    'pending_plan_key', v_pending_plan,
    'pending_from', case when v_pending_plan is not null
                         then p_subscription.pending_from end,
    'status', p_subscription.status,
    'effective_status', v_effective,
    'is_open_for_booking', v_effective in ('trial', 'active'),
    'trial_ends_at', p_subscription.trial_ends_at,
    'current_period_end', p_subscription.current_period_end,
    'ends_at', v_ends_at,
    'days_remaining', case
      when v_ends_at is null then null
      else greatest(0, ceil(
        extract(epoch from (v_ends_at - now())) / 86400)::integer)
    end,
    'suspended_at', p_subscription.suspended_at,
    'suspension_reason', p_subscription.suspension_reason,
    'limits', jsonb_build_object(
      'max_specialists', v_limits.max_specialists,
      'max_active_services', v_limits.max_active_services,
      'max_salons', v_limits.max_salons),
    'usage', jsonb_build_object(
      'active_specialists', (
        select count(*) from public.barbers b
        where b.salon_id = p_subscription.salon_id and b.is_active),
      'active_services', (
        select count(*) from public.services s
        where s.salon_id = p_subscription.salon_id and s.is_active)),
    'created_at', p_subscription.created_at,
    'updated_at', p_subscription.updated_at);
  if p_include_admin then
    v_payload := v_payload || jsonb_build_object(
      'stored_plan_key', p_subscription.plan_key,
      'notes', p_subscription.notes,
      'suspended_by', p_subscription.suspended_by,
      'suspended_from_status', p_subscription.suspended_from_status);
  end if;
  return v_payload;
end;
$function$;
revoke all on function private.subscription_json(
  public.salon_subscriptions, boolean)
  from public, anon, authenticated;

-- Owner read: the salon's owner (or a platform admin) only. Anyone
-- else — including managers/receptionists/specialists and owners of
-- other salons — gets SALON_ROLE_REQUIRED, which reveals nothing
-- about whether the salon exists.
create or replace function private.get_my_salon_subscription(
  p_salon_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_subscription public.salon_subscriptions%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'AUTH_REQUIRED' using errcode = '28000';
  end if;
  if not private.is_platform_admin()
     and private.salon_role(p_salon_id) is distinct from 'owner' then
    raise exception 'SALON_ROLE_REQUIRED' using errcode = '42501';
  end if;
  select * into v_subscription
  from public.salon_subscriptions ss
  where ss.salon_id = p_salon_id;
  if not found then
    raise exception 'SUBSCRIPTION_NOT_FOUND' using errcode = 'P0002';
  end if;
  return private.subscription_json(v_subscription, false)
    || jsonb_build_object('payments', coalesce((
      select jsonb_agg(jsonb_build_object(
               'invoice_number', p.invoice_number,
               'plan_key', p.plan_key,
               'months', p.months,
               'amount_sar', p.amount_sar,
               'currency_code', p.currency_code,
               'source', p.source,
               'method', p.method,
               'reference', p.reference,
               'period_start', p.period_start,
               'period_end', p.period_end,
               'voided_at', p.voided_at,
               'created_at', p.created_at)
             order by p.created_at desc)
      from public.subscription_payments p
      where p.salon_id = p_salon_id), '[]'::jsonb));
end;
$function$;

create or replace function public.get_my_salon_subscription(
  p_salon_id uuid
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select private.get_my_salon_subscription(p_salon_id);
$wrapper$;

revoke all on function private.get_my_salon_subscription(uuid)
  from public, anon;
grant execute on function private.get_my_salon_subscription(uuid)
  to authenticated;
revoke all on function public.get_my_salon_subscription(uuid)
  from public, anon;
grant execute on function public.get_my_salon_subscription(uuid)
  to authenticated;

-- Public page: is online booking open? Boolean only — the salon's
-- plan/status/dates are never exposed to visitors, and a closed,
-- unpublished, inactive or nonexistent slug all answer the same
-- {booking_open:false} (no existence oracle).
create or replace function private.get_public_salon_booking_state(
  p_salon_slug text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_salon_id uuid;
begin
  select s.id into v_salon_id
  from public.salons s
  where s.slug = lower(trim(coalesce(p_salon_slug, '')))
    and s.is_active and s.is_published;
  if not found then
    return jsonb_build_object('booking_open', false);
  end if;
  return jsonb_build_object(
    'booking_open', private.salon_booking_open(v_salon_id));
end;
$function$;

create or replace function public.get_public_salon_booking_state(
  p_salon_slug text
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select private.get_public_salon_booking_state(p_salon_slug);
$wrapper$;

revoke all on function private.get_public_salon_booking_state(text)
  from public;
grant execute on function private.get_public_salon_booking_state(text)
  to anon, authenticated;
revoke all on function public.get_public_salon_booking_state(text)
  from public;
grant execute on function public.get_public_salon_booking_state(text)
  to anon, authenticated;

-- Admin: salon list with plan/status/expiry, search + status filter.
-- p_status filters on the EFFECTIVE status (computed from dates).
create or replace function private.admin_list_salons(
  p_search text default null,
  p_status text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_search text := nullif(trim(coalesce(p_search, '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total bigint;
  v_items jsonb;
begin
  perform private.require_platform_admin();
  if p_status is not null
     and p_status not in ('trial', 'active', 'expired', 'suspended') then
    raise exception 'INVALID_SUBSCRIPTION_STATUS' using errcode = '22023';
  end if;

  with rows as (
    select
      s.id as salon_id, s.slug, s.name_ar, s.name_en,
      s.is_active, s.is_published, s.created_at as salon_created_at,
      owner_user.email as owner_email,
      case when ss.id is null then null
           else private.subscription_effective_plan_key(ss)
      end as plan_key,
      case when ss.pending_from > now() then ss.pending_plan_key
      end as pending_plan_key,
      case when ss.pending_from > now() then ss.pending_from
      end as pending_from,
      ss.status,
      private.subscription_effective_status(
        ss.status, ss.trial_ends_at, ss.current_period_end)
        as effective_status,
      ss.trial_ends_at, ss.current_period_end,
      case when ss.status = 'trial' then ss.trial_ends_at
           else coalesce(ss.current_period_end, ss.trial_ends_at)
      end as ends_at,
      (select count(*) from public.barbers b
       where b.salon_id = s.id and b.is_active) as active_specialists,
      (select count(*) from public.services sv
       where sv.salon_id = s.id and sv.is_active) as active_services
    from public.salons s
    left join public.salon_subscriptions ss on ss.salon_id = s.id
    left join public.salon_members sm
      on sm.salon_id = s.id and sm.role = 'owner' and sm.is_active
    left join auth.users owner_user on owner_user.id = sm.user_id
    where (
      v_search is null
      or s.slug ilike '%' || v_search || '%'
      or s.name_ar ilike '%' || v_search || '%'
      or s.name_en ilike '%' || v_search || '%'
      or owner_user.email ilike '%' || v_search || '%'
    )
  ),
  filtered as (
    select * from rows r
    where p_status is null or r.effective_status = p_status
  )
  select (select count(*) from filtered),
         coalesce((
           select jsonb_agg(to_jsonb(page) order by page.ends_at nulls last,
                            page.salon_created_at)
           from (
             select * from filtered
             order by ends_at nulls last, salon_created_at
             limit v_limit offset v_offset
           ) page), '[]'::jsonb)
    into v_total, v_items;

  return jsonb_build_object(
    'total', v_total, 'limit', v_limit, 'offset', v_offset,
    'items', v_items);
end;
$function$;

create or replace function public.admin_list_salons(
  p_search text default null,
  p_status text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select private.admin_list_salons(
    p_search, p_status, p_limit, p_offset);
$wrapper$;

revoke all on function private.admin_list_salons(text, text, integer, integer)
  from public, anon;
grant execute on function private.admin_list_salons(text, text, integer, integer)
  to authenticated;
revoke all on function public.admin_list_salons(text, text, integer, integer)
  from public, anon;
grant execute on function public.admin_list_salons(text, text, integer, integer)
  to authenticated;

-- Admin: one salon's full subscription detail, payments and audit.
create or replace function private.admin_get_salon_subscription(
  p_salon_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_salon public.salons%rowtype;
  v_subscription public.salon_subscriptions%rowtype;
begin
  perform private.require_platform_admin();
  select * into v_salon from public.salons s where s.id = p_salon_id;
  if not found then
    raise exception 'SALON_NOT_FOUND' using errcode = 'P0002';
  end if;
  select * into v_subscription
  from public.salon_subscriptions ss
  where ss.salon_id = p_salon_id;
  if not found then
    raise exception 'SUBSCRIPTION_NOT_FOUND' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'salon', jsonb_build_object(
      'salon_id', v_salon.id, 'slug', v_salon.slug,
      'name_ar', v_salon.name_ar, 'name_en', v_salon.name_en,
      'is_active', v_salon.is_active,
      'is_published', v_salon.is_published,
      'owner_email', (
        select u.email from public.salon_members sm
        join auth.users u on u.id = sm.user_id
        where sm.salon_id = v_salon.id and sm.role = 'owner'
          and sm.is_active
        limit 1),
      'created_at', v_salon.created_at),
    'subscription',
      private.subscription_json(v_subscription, true),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'invoice_number', p.invoice_number,
               'plan_key', p.plan_key, 'months', p.months,
               'amount_sar', p.amount_sar,
               'expected_amount_sar', p.expected_amount_sar,
               'comp_reason', p.comp_reason,
               'currency_code', p.currency_code, 'source', p.source,
               'method', p.method, 'reference', p.reference,
               'period_start', p.period_start,
               'period_end', p.period_end,
               'idempotency_key', p.idempotency_key,
               'voided_at', p.voided_at, 'voided_by', p.voided_by,
               'void_reason', p.void_reason,
               'recorded_by', p.recorded_by, 'notes', p.notes,
               'created_at', p.created_at)
             order by p.created_at desc)
      from public.subscription_payments p
      where p.salon_id = p_salon_id), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'event_kind', e.event_kind,
               'actor_user_id', e.actor_user_id,
               'actor_kind', e.actor_kind, 'metadata', e.metadata,
               'created_at', e.created_at)
             order by e.created_at desc)
      from (
        select * from public.subscription_events ev
        where ev.salon_id = p_salon_id
        order by ev.created_at desc
        limit 50
      ) e), '[]'::jsonb));
end;
$function$;

create or replace function public.admin_get_salon_subscription(
  p_salon_id uuid
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select private.admin_get_salon_subscription(p_salon_id);
$wrapper$;

revoke all on function private.admin_get_salon_subscription(uuid)
  from public, anon;
grant execute on function private.admin_get_salon_subscription(uuid)
  to authenticated;
revoke all on function public.admin_get_salon_subscription(uuid)
  from public, anon;
grant execute on function public.admin_get_salon_subscription(uuid)
  to authenticated;

-- Admin: activate / extend with a manually recorded payment. While
-- the salon is still open (trial or paid), the new period starts at
-- the current end date so paid/trial days are never lost; after
-- expiry it starts now. Creates the payment row + sequential invoice
-- and audits 'activated' (was closed / plan changed) or 'extended'.
--
-- Idempotency (the double-extension blocker): p_idempotency_key is
-- REQUIRED, one uuid per activation intent from the admin form.
-- Replaying the same key with the same payment details returns the
-- original payment/invoice (idempotent_replay=true) and extends
-- nothing; the same key with different details is refused
-- (IDEMPOTENCY_KEY_CONFLICT). Independently, a transfer reference
-- already recorded for this salon at amount > 0 (and not voided) is
-- refused (PAYMENT_REFERENCE_DUPLICATE) — the same bank transfer can
-- never buy two periods, even from a fresh form. A per-salon
-- advisory lock serializes concurrent activations so the checks
-- cannot race.
--
-- Amount: the server computes expected = plan price x months from
-- private.plan_prices. Paying less (including a free/comp activation
-- at 0, whose reference is then optional) requires an explicit
-- p_comp_reason, stored on the payment and in the audit event.
-- Amounts with more than 2 decimals are refused, never rounded.
--
-- Plan change while a period is open: scheduled as
-- pending_plan_key/pending_from (= the new period's start); the
-- current plan keeps governing limits until then (downgrades are
-- always deferred; a trial-time upgrade grants nothing early — see
-- the header). If a future pending change already exists and another
-- activation arrives, its plan replaces the pending one from the
-- ORIGINAL pending_from (the admin's latest instruction for that
-- already-bought window; use admin_correct_subscription to undo).
-- Same-plan renewal while pending keeps the pending schedule.
-- Drop the pre-idempotency signature so no unguarded overload remains.
drop function if exists private.admin_activate_subscription(
  uuid, text, integer, numeric, text, text, text);
drop function if exists public.admin_activate_subscription(
  uuid, text, integer, numeric, text, text, text);

create or replace function private.admin_activate_subscription(
  p_salon_id uuid,
  p_plan_key text,
  p_months integer,
  p_amount_sar numeric,
  p_payment_method text,
  p_payment_reference text,
  p_notes text default null,
  p_idempotency_key uuid default null,
  p_comp_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_platform_admin();
  v_subscription public.salon_subscriptions%rowtype;
  v_existing public.subscription_payments%rowtype;
  v_effective text;
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_reference text := nullif(trim(coalesce(p_payment_reference, '')), '');
  v_comp_reason text := nullif(trim(coalesce(p_comp_reason, '')), '');
  v_expected numeric;
  v_invoice_number text;
  v_payment_id uuid;
  v_event_kind text;
  v_previous_plan_key text;
  v_new_plan_key text;
  v_pending_plan_key text;
  v_pending_from timestamptz;
begin
  if p_idempotency_key is null then
    raise exception 'IDEMPOTENCY_KEY_REQUIRED' using errcode = '22023';
  end if;
  if p_plan_key is null
     or p_plan_key not in ('solo', 'small', 'growth') then
    raise exception 'INVALID_PLAN_KEY' using errcode = '22023';
  end if;
  if p_months is null or p_months not between 1 and 24 then
    raise exception 'INVALID_SUBSCRIPTION_MONTHS' using errcode = '22023';
  end if;
  if p_amount_sar is null or p_amount_sar < 0
     or p_amount_sar > 99999999.99
     or p_amount_sar <> round(p_amount_sar, 2) then
    raise exception 'INVALID_PAYMENT_AMOUNT' using errcode = '22023';
  end if;
  if p_payment_method is null
     or p_payment_method not in ('bank_transfer', 'cash', 'other') then
    raise exception 'INVALID_PAYMENT_METHOD' using errcode = '22023';
  end if;
  if p_amount_sar > 0 and v_reference is null then
    raise exception 'PAYMENT_REFERENCE_REQUIRED' using errcode = '22023';
  end if;
  if v_reference is not null and length(v_reference) > 120 then
    raise exception 'PAYMENT_REFERENCE_REQUIRED' using errcode = '22023';
  end if;
  if p_notes is not null and length(p_notes) > 1000 then
    raise exception 'INVALID_SUBSCRIPTION_NOTES' using errcode = '22023';
  end if;
  if v_comp_reason is not null and length(v_comp_reason) > 500 then
    raise exception 'PAYMENT_AMOUNT_BELOW_PLAN_PRICE'
      using errcode = '22023';
  end if;
  v_expected := private.plan_price(p_plan_key) * p_months;
  if p_amount_sar < v_expected and v_comp_reason is null then
    raise exception 'PAYMENT_AMOUNT_BELOW_PLAN_PRICE'
      using errcode = '22023';
  end if;

  -- Serialize activations/corrections for this salon.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'menuun:subscription:' || p_salon_id::text, 0));

  -- Replay of the same intent: return the original, extend nothing.
  select * into v_existing
  from public.subscription_payments pay
  where pay.salon_id = p_salon_id
    and pay.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.plan_key <> p_plan_key
       or v_existing.months is distinct from p_months
       or v_existing.amount_sar <> p_amount_sar
       or v_existing.method <> p_payment_method
       or v_existing.reference is distinct from v_reference then
      raise exception 'IDEMPOTENCY_KEY_CONFLICT' using errcode = '22023';
    end if;
    select * into v_subscription
    from public.salon_subscriptions ss
    where ss.salon_id = p_salon_id;
    return jsonb_build_object(
      'subscription', private.subscription_json(v_subscription, true),
      'payment', jsonb_build_object(
        'id', v_existing.id,
        'invoice_number', v_existing.invoice_number,
        'plan_key', v_existing.plan_key,
        'months', v_existing.months,
        'amount_sar', v_existing.amount_sar,
        'expected_amount_sar', v_existing.expected_amount_sar,
        'comp_reason', v_existing.comp_reason,
        'currency_code', v_existing.currency_code,
        'source', v_existing.source,
        'method', v_existing.method,
        'reference', v_existing.reference,
        'period_start', v_existing.period_start,
        'period_end', v_existing.period_end,
        'voided_at', v_existing.voided_at,
        'created_at', v_existing.created_at),
      'idempotent_replay', true);
  end if;

  -- The same transfer reference can never buy a second period.
  if p_amount_sar > 0 and exists (
    select 1 from public.subscription_payments pay
    where pay.salon_id = p_salon_id
      and pay.reference = v_reference
      and pay.amount_sar > 0
      and pay.voided_at is null
  ) then
    raise exception 'PAYMENT_REFERENCE_DUPLICATE' using errcode = '22023';
  end if;

  select * into v_subscription
  from public.salon_subscriptions ss
  where ss.salon_id = p_salon_id
  for update;
  if not found then
    raise exception 'SUBSCRIPTION_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- Materialize a pending plan whose period has begun.
  if v_subscription.pending_plan_key is not null
     and v_subscription.pending_from <= now() then
    v_subscription.plan_key := v_subscription.pending_plan_key;
    v_subscription.pending_plan_key := null;
    v_subscription.pending_from := null;
  end if;
  v_previous_plan_key := v_subscription.plan_key;
  v_effective := private.subscription_effective_status(
    v_subscription.status, v_subscription.trial_ends_at,
    v_subscription.current_period_end);
  if v_effective = 'suspended' then
    raise exception 'SUBSCRIPTION_SUSPENDED' using errcode = '22023';
  end if;

  v_period_start := case
    when v_effective = 'trial' then v_subscription.trial_ends_at
    when v_effective = 'active' then v_subscription.current_period_end
    else now()
  end;
  v_period_end := v_period_start
    + pg_catalog.make_interval(months => p_months);

  -- Where the bought plan lands (see header): immediately when the
  -- salon was closed; scheduled at the new period's start while a
  -- trial/paid period is still open.
  if v_effective = 'expired' then
    v_new_plan_key := p_plan_key;
    v_pending_plan_key := null;
    v_pending_from := null;
  elsif v_subscription.pending_plan_key is not null then
    -- A future change is already scheduled: the latest activation's
    -- plan governs from the original pending_from.
    v_new_plan_key := v_subscription.plan_key;
    v_pending_plan_key := p_plan_key;
    v_pending_from := v_subscription.pending_from;
  elsif p_plan_key = v_subscription.plan_key then
    v_new_plan_key := p_plan_key;
    v_pending_plan_key := null;
    v_pending_from := null;
  else
    v_new_plan_key := v_subscription.plan_key;
    v_pending_plan_key := p_plan_key;
    v_pending_from := v_period_start;
  end if;
  v_event_kind := case
    when v_effective = 'active'
         and v_subscription.plan_key = p_plan_key
         and v_pending_plan_key is null then 'extended'
    else 'activated'
  end;
  v_invoice_number := 'INV-' || pg_catalog.lpad(
    pg_catalog.nextval('private.subscription_invoice_seq')::text,
    6, '0');

  insert into public.subscription_payments (
    salon_id, subscription_id, plan_key, months, amount_sar,
    expected_amount_sar, comp_reason, source, method,
    reference, period_start, period_end, invoice_number, recorded_by,
    notes, idempotency_key)
  values (
    p_salon_id, v_subscription.id, p_plan_key, p_months, p_amount_sar,
    v_expected, v_comp_reason, 'manual', p_payment_method, v_reference,
    v_period_start, v_period_end, v_invoice_number, v_admin,
    nullif(trim(coalesce(p_notes, '')), ''), p_idempotency_key)
  returning id into v_payment_id;

  update public.salon_subscriptions
  set plan_key = v_new_plan_key,
      pending_plan_key = v_pending_plan_key,
      pending_from = v_pending_from,
      status = 'active',
      current_period_end = v_period_end,
      notes = coalesce(nullif(trim(coalesce(p_notes, '')), ''), notes),
      suspended_at = null,
      suspended_by = null,
      suspension_reason = null,
      suspended_from_status = null
  where id = v_subscription.id
  returning * into v_subscription;

  perform private.record_subscription_event(
    p_salon_id, v_subscription.id, v_event_kind, v_admin,
    jsonb_build_object(
      'plan_key', p_plan_key,
      'previous_plan_key', v_previous_plan_key,
      'pending_plan_key', v_pending_plan_key,
      'pending_from', v_pending_from,
      'months', p_months,
      'amount_sar', p_amount_sar,
      'expected_amount_sar', v_expected,
      'comp_reason', v_comp_reason,
      'method', p_payment_method,
      'reference', v_reference,
      'invoice_number', v_invoice_number,
      'idempotency_key', p_idempotency_key,
      'period_start', v_period_start,
      'period_end', v_period_end));

  return jsonb_build_object(
    'subscription', private.subscription_json(v_subscription, true),
    'payment', jsonb_build_object(
      'id', v_payment_id,
      'invoice_number', v_invoice_number,
      'plan_key', p_plan_key,
      'months', p_months,
      'amount_sar', p_amount_sar,
      'expected_amount_sar', v_expected,
      'comp_reason', v_comp_reason,
      'currency_code', 'SAR',
      'source', 'manual',
      'method', p_payment_method,
      'reference', v_reference,
      'period_start', v_period_start,
      'period_end', v_period_end,
      'voided_at', null,
      'created_at', now()),
    'idempotent_replay', false);
end;
$function$;

create or replace function public.admin_activate_subscription(
  p_salon_id uuid,
  p_plan_key text,
  p_months integer,
  p_amount_sar numeric,
  p_payment_method text,
  p_payment_reference text,
  p_notes text default null,
  p_idempotency_key uuid default null,
  p_comp_reason text default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.admin_activate_subscription(
    p_salon_id, p_plan_key, p_months, p_amount_sar, p_payment_method,
    p_payment_reference, p_notes, p_idempotency_key, p_comp_reason);
$wrapper$;

revoke all on function private.admin_activate_subscription(
  uuid, text, integer, numeric, text, text, text, uuid, text)
  from public, anon;
grant execute on function private.admin_activate_subscription(
  uuid, text, integer, numeric, text, text, text, uuid, text)
  to authenticated;
revoke all on function public.admin_activate_subscription(
  uuid, text, integer, numeric, text, text, text, uuid, text)
  from public, anon;
grant execute on function public.admin_activate_subscription(
  uuid, text, integer, numeric, text, text, text, uuid, text)
  to authenticated;

-- Admin correction (the undo path): shorten current_period_end
-- and/or void a payment, always with a reason, always audited as a
-- 'corrected' subscription_event. Voiding alone subtracts the
-- voided payment's period length from the current end (stacked
-- later periods keep their length); an explicit new end overrides
-- that arithmetic but must still shorten. A pending plan scheduled
-- at/after the corrected end is dropped (its period no longer
-- exists). A voided payment's reference becomes reusable, and its
-- invoice stays on record marked voided — never deleted.
create or replace function private.admin_correct_subscription(
  p_salon_id uuid,
  p_reason text,
  p_new_current_period_end timestamptz default null,
  p_void_payment_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_platform_admin();
  v_subscription public.salon_subscriptions%rowtype;
  v_payment public.subscription_payments%rowtype;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_old_end timestamptz;
  v_new_end timestamptz;
  v_pending_dropped boolean := false;
begin
  if v_reason is null or length(v_reason) > 500 then
    raise exception 'CORRECTION_REASON_REQUIRED' using errcode = '22023';
  end if;
  if p_new_current_period_end is null and p_void_payment_id is null then
    raise exception 'SUBSCRIPTION_CORRECTION_EMPTY' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'menuun:subscription:' || p_salon_id::text, 0));
  select * into v_subscription
  from public.salon_subscriptions ss
  where ss.salon_id = p_salon_id
  for update;
  if not found then
    raise exception 'SUBSCRIPTION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_subscription.current_period_end is null then
    raise exception 'SUBSCRIPTION_CORRECTION_INVALID'
      using errcode = '22023';
  end if;
  v_old_end := v_subscription.current_period_end;

  if p_void_payment_id is not null then
    select * into v_payment
    from public.subscription_payments pay
    where pay.id = p_void_payment_id and pay.salon_id = p_salon_id
    for update;
    if not found then
      raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002';
    end if;
    if v_payment.voided_at is not null then
      raise exception 'PAYMENT_ALREADY_VOIDED' using errcode = '22023';
    end if;
  end if;

  v_new_end := coalesce(
    p_new_current_period_end,
    v_old_end - (v_payment.period_end - v_payment.period_start));
  if v_new_end >= v_old_end then
    raise exception 'SUBSCRIPTION_CORRECTION_INVALID'
      using errcode = '22023';
  end if;

  if p_void_payment_id is not null then
    update public.subscription_payments
    set voided_at = now(), voided_by = v_admin, void_reason = v_reason
    where id = v_payment.id
    returning * into v_payment;
  end if;

  if v_subscription.pending_from is not null
     and v_subscription.pending_from >= v_new_end then
    v_pending_dropped := true;
  end if;
  update public.salon_subscriptions
  set current_period_end = v_new_end,
      pending_plan_key = case when v_pending_dropped then null
                              else pending_plan_key end,
      pending_from = case when v_pending_dropped then null
                          else pending_from end
  where id = v_subscription.id
  returning * into v_subscription;

  perform private.record_subscription_event(
    p_salon_id, v_subscription.id, 'corrected', v_admin,
    jsonb_build_object(
      'reason', v_reason,
      'old_current_period_end', v_old_end,
      'new_current_period_end', v_new_end,
      'voided_payment_id', p_void_payment_id,
      'voided_invoice_number', v_payment.invoice_number,
      'pending_plan_dropped', v_pending_dropped));

  return jsonb_build_object(
    'subscription', private.subscription_json(v_subscription, true),
    'voided_payment', case
      when p_void_payment_id is null then null
      else jsonb_build_object(
        'id', v_payment.id,
        'invoice_number', v_payment.invoice_number,
        'amount_sar', v_payment.amount_sar,
        'reference', v_payment.reference,
        'voided_at', v_payment.voided_at,
        'void_reason', v_payment.void_reason)
    end);
end;
$function$;

create or replace function public.admin_correct_subscription(
  p_salon_id uuid,
  p_reason text,
  p_new_current_period_end timestamptz default null,
  p_void_payment_id uuid default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.admin_correct_subscription(
    p_salon_id, p_reason, p_new_current_period_end, p_void_payment_id);
$wrapper$;

revoke all on function private.admin_correct_subscription(
  uuid, text, timestamptz, uuid)
  from public, anon;
grant execute on function private.admin_correct_subscription(
  uuid, text, timestamptz, uuid)
  to authenticated;
revoke all on function public.admin_correct_subscription(
  uuid, text, timestamptz, uuid)
  from public, anon;
grant execute on function public.admin_correct_subscription(
  uuid, text, timestamptz, uuid)
  to authenticated;

-- Admin: suspend with a reason (idempotent). Public booking stops
-- immediately; existing appointments and the studio are untouched.
create or replace function private.admin_suspend_subscription(
  p_salon_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_platform_admin();
  v_subscription public.salon_subscriptions%rowtype;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if v_reason is null or length(v_reason) > 500 then
    raise exception 'SUSPENSION_REASON_REQUIRED' using errcode = '22023';
  end if;
  select * into v_subscription
  from public.salon_subscriptions ss
  where ss.salon_id = p_salon_id
  for update;
  if not found then
    raise exception 'SUBSCRIPTION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_subscription.status = 'suspended' then
    return jsonb_build_object(
      'subscription', private.subscription_json(v_subscription, true),
      'already_suspended', true);
  end if;
  update public.salon_subscriptions
  set suspended_from_status = status,
      status = 'suspended',
      suspended_at = now(),
      suspended_by = v_admin,
      suspension_reason = v_reason
  where id = v_subscription.id
  returning * into v_subscription;
  perform private.record_subscription_event(
    p_salon_id, v_subscription.id, 'suspended', v_admin,
    jsonb_build_object('reason', v_reason));
  return jsonb_build_object(
    'subscription', private.subscription_json(v_subscription, true),
    'already_suspended', false);
end;
$function$;

create or replace function public.admin_suspend_subscription(
  p_salon_id uuid,
  p_reason text
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.admin_suspend_subscription(p_salon_id, p_reason);
$wrapper$;

revoke all on function private.admin_suspend_subscription(uuid, text)
  from public, anon;
grant execute on function private.admin_suspend_subscription(uuid, text)
  to authenticated;
revoke all on function public.admin_suspend_subscription(uuid, text)
  from public, anon;
grant execute on function public.admin_suspend_subscription(uuid, text)
  to authenticated;

-- Admin: lift a suspension (idempotent when not suspended). Restores
-- trial/active while that period is still in the future; when the
-- period already ended it restores 'expired', so the salon can then
-- be activated with a payment — suspension can never deadlock a
-- salon between "cannot reactivate" and "cannot activate".
create or replace function private.admin_reactivate_subscription(
  p_salon_id uuid,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_platform_admin();
  v_subscription public.salon_subscriptions%rowtype;
  v_restored_status text;
begin
  if p_notes is not null and length(p_notes) > 1000 then
    raise exception 'INVALID_SUBSCRIPTION_NOTES' using errcode = '22023';
  end if;
  select * into v_subscription
  from public.salon_subscriptions ss
  where ss.salon_id = p_salon_id
  for update;
  if not found then
    raise exception 'SUBSCRIPTION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_subscription.status <> 'suspended' then
    return jsonb_build_object(
      'subscription', private.subscription_json(v_subscription, true),
      'already_active', true);
  end if;
  -- Once a salon has ever activated (current_period_end set), the
  -- paid period governs: lifting a suspension after it ended must
  -- not resurrect the old trial window.
  v_restored_status := case
    when v_subscription.current_period_end is not null
      then case when v_subscription.current_period_end > now()
                then 'active' else 'expired' end
    when v_subscription.trial_ends_at > now() then 'trial'
    else 'expired'
  end;
  update public.salon_subscriptions
  set status = v_restored_status,
      notes = coalesce(nullif(trim(coalesce(p_notes, '')), ''), notes),
      suspended_at = null,
      suspended_by = null,
      suspension_reason = null,
      suspended_from_status = null
  where id = v_subscription.id
  returning * into v_subscription;
  perform private.record_subscription_event(
    p_salon_id, v_subscription.id, 'reactivated', v_admin,
    jsonb_build_object(
      'restored_status', v_restored_status,
      'notes', nullif(trim(coalesce(p_notes, '')), '')));
  return jsonb_build_object(
    'subscription', private.subscription_json(v_subscription, true),
    'already_active', false);
end;
$function$;

create or replace function public.admin_reactivate_subscription(
  p_salon_id uuid,
  p_notes text default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.admin_reactivate_subscription(p_salon_id, p_notes);
$wrapper$;

revoke all on function private.admin_reactivate_subscription(uuid, text)
  from public, anon;
grant execute on function private.admin_reactivate_subscription(uuid, text)
  to authenticated;
revoke all on function public.admin_reactivate_subscription(uuid, text)
  from public, anon;
grant execute on function public.admin_reactivate_subscription(uuid, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Platform-admin bootstrap + grant/revoke
-- ---------------------------------------------------------------------------
-- One-time bootstrap for the first admin, run by the coordinator
-- through the salons connector (postgres/service_role) AFTER this
-- migration is applied, looking up the existing account by email at
-- that moment — no email is seeded or invented here:
--   select private.bootstrap_platform_admin_by_email(
--     'ahmed16060080@gmail.com');
-- Idempotent; raises PLATFORM_ADMIN_USER_NOT_FOUND when no such
-- auth.users account exists (create/sign in to the account first).
-- All API roles are revoked: this can never be called from the app.
create or replace function private.bootstrap_platform_admin_by_email(
  p_email text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid;
begin
  -- Serialize admin membership changes: concurrent grant/revoke/
  -- bootstrap can never race the last-admin guard.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('menuun:platform-admins', 0));
  select u.id into v_user_id
  from auth.users u
  where lower(u.email) = lower(trim(coalesce(p_email, '')))
  limit 1;
  if v_user_id is null then
    raise exception 'PLATFORM_ADMIN_USER_NOT_FOUND'
      using errcode = 'P0002';
  end if;
  insert into private.platform_admins (user_id, granted_by, note)
  values (v_user_id, null, 'bootstrap')
  on conflict (user_id) do nothing;
  return true;
end;
$function$;
revoke all on function private.bootstrap_platform_admin_by_email(text)
  from public, anon, authenticated;
-- service_role exists on Supabase; guard so replays on a bare
-- PostgreSQL (tests) do not fail when the role is absent.
do $do$
begin
  if exists (select 1 from pg_catalog.pg_roles
             where rolname = 'service_role') then
    execute 'grant execute on function '
      || 'private.bootstrap_platform_admin_by_email(text) '
      || 'to service_role';
  end if;
end;
$do$;

-- An existing admin grants another admin by email.
create or replace function private.admin_grant_platform_admin(
  p_email text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_platform_admin();
  v_user_id uuid;
  v_inserted boolean;
begin
  -- Serialize admin membership changes: concurrent grant/revoke/
  -- bootstrap can never race the last-admin guard.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('menuun:platform-admins', 0));
  select u.id into v_user_id
  from auth.users u
  where lower(u.email) = lower(trim(coalesce(p_email, '')))
  limit 1;
  if v_user_id is null then
    raise exception 'PLATFORM_ADMIN_USER_NOT_FOUND'
      using errcode = 'P0002';
  end if;
  insert into private.platform_admins (user_id, granted_by)
  values (v_user_id, v_admin)
  on conflict (user_id) do nothing;
  get diagnostics v_inserted = row_count;
  return jsonb_build_object(
    'user_id', v_user_id, 'already_admin', not v_inserted);
end;
$function$;

create or replace function public.admin_grant_platform_admin(
  p_email text
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.admin_grant_platform_admin(p_email);
$wrapper$;

revoke all on function private.admin_grant_platform_admin(text)
  from public, anon;
grant execute on function private.admin_grant_platform_admin(text)
  to authenticated;
revoke all on function public.admin_grant_platform_admin(text)
  from public, anon;
grant execute on function public.admin_grant_platform_admin(text)
  to authenticated;

-- An existing admin revokes another admin by email. Self-revocation
-- and removing the last admin are refused, so the platform can never
-- lock itself out through the app.
create or replace function private.admin_revoke_platform_admin(
  p_email text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_platform_admin();
  v_user_id uuid;
  v_deleted integer;
begin
  -- Serialize admin membership changes: concurrent grant/revoke/
  -- bootstrap can never race the last-admin guard.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('menuun:platform-admins', 0));
  select u.id into v_user_id
  from auth.users u
  where lower(u.email) = lower(trim(coalesce(p_email, '')))
  limit 1;
  if v_user_id is null then
    raise exception 'PLATFORM_ADMIN_USER_NOT_FOUND'
      using errcode = 'P0002';
  end if;
  if v_user_id = v_admin then
    raise exception 'PLATFORM_ADMIN_CANNOT_REVOKE_SELF'
      using errcode = '22023';
  end if;
  if (select count(*) from private.platform_admins) <= 1 then
    raise exception 'PLATFORM_ADMIN_LAST_ADMIN' using errcode = '22023';
  end if;
  delete from private.platform_admins where user_id = v_user_id;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object(
    'user_id', v_user_id, 'was_admin', v_deleted > 0);
end;
$function$;

create or replace function public.admin_revoke_platform_admin(
  p_email text
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.admin_revoke_platform_admin(p_email);
$wrapper$;

revoke all on function private.admin_revoke_platform_admin(text)
  from public, anon;
grant execute on function private.admin_revoke_platform_admin(text)
  to authenticated;
revoke all on function public.admin_revoke_platform_admin(text)
  from public, anon;
grant execute on function public.admin_revoke_platform_admin(text)
  to authenticated;


-- Compatibility aliases for the batch-5 UI contract: same guarded
-- implementations, alternate names. get_salon_subscription is the
-- owner read; admin_list_subscription_events is the admin audit list
-- for one salon (also embedded in admin_get_salon_subscription).
create or replace function public.get_salon_subscription(
  p_salon_id uuid
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select private.get_my_salon_subscription(p_salon_id);
$wrapper$;
revoke all on function public.get_salon_subscription(uuid)
  from public, anon;
grant execute on function public.get_salon_subscription(uuid)
  to authenticated;

create or replace function private.admin_list_subscription_events(
  p_salon_id uuid,
  p_limit integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.require_platform_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', e.id, 'salon_id', e.salon_id,
             'event_kind', e.event_kind,
             'actor_user_id', e.actor_user_id,
             'actor_kind', e.actor_kind, 'metadata', e.metadata,
             'created_at', e.created_at)
           order by e.created_at desc)
    from (
      select * from public.subscription_events ev
      where ev.salon_id = p_salon_id
      order by ev.created_at desc
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) e), '[]'::jsonb);
end;
$function$;

create or replace function public.admin_list_subscription_events(
  p_salon_id uuid,
  p_limit integer default 50
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select private.admin_list_subscription_events(p_salon_id, p_limit);
$wrapper$;

revoke all on function private.admin_list_subscription_events(uuid, integer)
  from public, anon;
grant execute on function private.admin_list_subscription_events(uuid, integer)
  to authenticated;
revoke all on function public.admin_list_subscription_events(uuid, integer)
  from public, anon;
grant execute on function public.admin_list_subscription_events(uuid, integer)
  to authenticated;

commit;
