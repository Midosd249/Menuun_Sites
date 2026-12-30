-- Batch 8 (2026-12-30): loyalty, reviews, reports, commissions,
-- full salon data export, internal error log.
--
-- Target ONLY Supabase project kphypflbkbcvgcaupxxm (salons).
-- Never apply to the Menu_V3/restaurants project.
-- Idempotent: safe to apply twice. FILE ONLY until Ahmed approves
-- applying it; deploy order is migration first, then batch-8 code
-- (all objects are additive; batch-7 code ignores them).
--
-- Design rules:
-- * Loyalty points are a salon-defined courtesy, never money: no
--   automatic price discount, no platform financial promise. Points
--   are earned ONLY when an appointment transitions to 'completed'
--   (terminal state, so earning happens at most once per appointment;
--   a partial unique index enforces it under concurrency too).
--   Redemption and manual adjustment are owner/manager actions and
--   every movement is an immutable ledger row (no update/delete for
--   any API role; a guard trigger blocks even privileged edits of
--   amount/kind, while still allowing FK cascade/set-null when a
--   parent salon/client/appointment row itself is deleted).
--   Redemption/adjustment accept an idempotency key: a retry or
--   double-click with the same key returns the original movement
--   instead of deducting twice. Expiry is lot-based FIFO so partial
--   consumption expires correctly.
-- * Reviews are bound to one completed appointment via a single-use,
--   expiring, hash-only token (same minting as batch-4 manage links).
--   One review per appointment (unique), salon members cannot review
--   their own salon while signed in, hiding requires a reason and is
--   documented (hidden_count is disclosed publicly; rows are never
--   deleted), and no public average is shown below 3 visible reviews
--   (plan rule: no public number before a real threshold). The public
--   average/distribution are computed over ALL verified reviews
--   (visible + hidden) so hiding a low review can never inflate the
--   average; only the listed review texts are visible-only. Residual:
--   a review link is a bearer credential — whoever holds it can
--   submit, so staff who issue links must send them only to the
--   client (issuance is recorded in private.review_tokens.created_by).
-- * Reports: appointment counts by scheduled date in the salon
--   timezone; collected revenue by paid_at date. Revenue fields are
--   owner/manager only (null + revenue_visible=false otherwise);
--   specialists only ever see their own appointments. Every report
--   carries the immediately-preceding equal-length period.
-- * Commissions accrue only on completed AND collected appointments
--   (plan rule: on what was actually collected, never on no-shows).
--   Rule resolution: barber+service > barber > service > salon
--   default. Payment corrections void unpaid entries and re-accrue;
--   paid entries are never rewritten.
-- * Session packages are deliberately NOT in this migration: they
--   are a financial commitment that depends on batch-6 refunds,
--   which do not exist yet (plan dependency). Documented as next.

begin;

-- ===========================================================================
-- 1. Tables
-- ===========================================================================

create table if not exists public.salon_loyalty_settings (
  salon_id uuid primary key references public.salons (id) on delete cascade,
  enabled boolean not null default false,
  points_per_visit integer not null default 1
    check (points_per_visit between 0 and 1000),
  points_per_sar numeric(8, 3) not null default 0
    check (points_per_sar between 0 and 100),
  redemption_min_points integer not null default 10
    check (redemption_min_points between 1 and 100000),
  -- Null = points never expire.
  expiry_days integer check (expiry_days between 30 and 1825),
  -- What redemption gives, in the salon's own words (e.g. «خدمة مجانية»).
  reward_label_ar text check (length(reward_label_ar) <= 200),
  reward_label_en text check (length(reward_label_en) <= 200),
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (points_per_visit > 0 or points_per_sar > 0 or not enabled)
);

create table if not exists public.loyalty_transactions (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons (id) on delete cascade,
  client_id uuid not null,
  appointment_id uuid,
  kind text not null check (kind in ('earn', 'redeem', 'expire', 'adjust')),
  -- Signed: earn/positive adjust > 0, redeem/expire/negative adjust < 0.
  points integer not null check (points <> 0 and abs(points) <= 1000000),
  balance_after integer not null check (balance_after >= 0),
  note text check (length(note) <= 500),
  actor_user_id uuid references auth.users (id) on delete set null,
  -- Client-supplied replay guard for redeem/adjust (null for earn/expire).
  idempotency_key uuid,
  created_at timestamptz not null default now(),
  foreign key (salon_id, client_id)
    references public.salon_clients (salon_id, id) on delete cascade,
  foreign key (salon_id, appointment_id)
    references public.appointments (salon_id, id)
    on delete set null (appointment_id),
  check (
    (kind = 'earn' and points > 0)
    or (kind in ('redeem', 'expire') and points < 0)
    or kind = 'adjust'
  )
);
-- Earn at most once per appointment, even under concurrent completion.
create unique index if not exists loyalty_transactions_earn_once_idx
  on public.loyalty_transactions (appointment_id)
  where kind = 'earn' and appointment_id is not null;
create index if not exists loyalty_transactions_client_idx
  on public.loyalty_transactions (salon_id, client_id, created_at desc);
alter table public.loyalty_transactions
  add column if not exists idempotency_key uuid;
create unique index if not exists loyalty_transactions_idempotency_idx
  on public.loyalty_transactions (salon_id, idempotency_key)
  where idempotency_key is not null;

-- Mutable FIFO lots behind the immutable ledger: each positive movement
-- opens a lot; redemption/expiry consume remaining_points oldest-first.
create table if not exists private.loyalty_point_lots (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons (id) on delete cascade,
  client_id uuid not null,
  transaction_id uuid not null
    references public.loyalty_transactions (id) on delete cascade,
  remaining_points integer not null check (remaining_points >= 0),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (salon_id, client_id)
    references public.salon_clients (salon_id, id) on delete cascade
);
create index if not exists loyalty_point_lots_fifo_idx
  on private.loyalty_point_lots (salon_id, client_id, created_at)
  where remaining_points > 0;

create table if not exists public.salon_reviews (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons (id) on delete cascade,
  appointment_id uuid not null,
  client_id uuid,
  barber_id uuid,
  rating integer not null check (rating between 1 and 5),
  comment text check (length(comment) <= 1000),
  display_name text check (length(trim(display_name)) between 1 and 60),
  status text not null default 'visible'
    check (status in ('visible', 'hidden')),
  hidden_reason text check (length(hidden_reason) <= 500),
  hidden_by uuid references auth.users (id) on delete set null,
  hidden_at timestamptz,
  owner_reply text check (length(owner_reply) <= 1000),
  owner_reply_by uuid references auth.users (id) on delete set null,
  owner_reply_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (appointment_id),
  foreign key (salon_id, appointment_id)
    references public.appointments (salon_id, id) on delete cascade,
  foreign key (salon_id, client_id)
    references public.salon_clients (salon_id, id)
    on delete set null (client_id),
  foreign key (salon_id, barber_id)
    references public.barbers (salon_id, id)
    on delete set null (barber_id),
  check (status <> 'hidden' or hidden_reason is not null)
);
create index if not exists salon_reviews_public_idx
  on public.salon_reviews (salon_id, status, created_at desc);

create table if not exists private.review_tokens (
  appointment_id uuid primary key,
  salon_id uuid not null references public.salons (id) on delete cascade,
  token_hash bytea not null unique
    check (pg_catalog.octet_length(token_hash) = 32),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (salon_id, appointment_id)
    references public.appointments (salon_id, id) on delete cascade
);
create index if not exists review_tokens_salon_idx
  on private.review_tokens (salon_id, expires_at);

create table if not exists public.commission_rules (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons (id) on delete cascade,
  -- Null barber = all specialists; null service = all services.
  barber_id uuid,
  service_id uuid,
  kind text not null check (kind in ('percent', 'fixed')),
  value numeric(10, 2) not null check (value >= 0),
  is_active boolean not null default true,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (salon_id, barber_id)
    references public.barbers (salon_id, id) on delete cascade,
  foreign key (salon_id, service_id)
    references public.services (salon_id, id) on delete cascade,
  check (kind <> 'percent' or value <= 100),
  check (kind <> 'fixed' or value <= 100000)
);
create unique index if not exists commission_rules_scope_unique_idx
  on public.commission_rules (
    salon_id,
    coalesce(barber_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(service_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  where is_active;

create table if not exists public.commission_entries (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons (id) on delete cascade,
  appointment_id uuid not null,
  appointment_item_id uuid,
  barber_id uuid not null,
  service_id uuid,
  -- Collected amount allocated to this line (proportional to price).
  base_amount_sar numeric(10, 2) not null check (base_amount_sar >= 0),
  kind text not null check (kind in ('percent', 'fixed')),
  rate_value numeric(10, 2) not null check (rate_value >= 0),
  amount_sar numeric(10, 2) not null check (amount_sar >= 0),
  status text not null default 'accrued'
    check (status in ('accrued', 'paid', 'void')),
  paid_at timestamptz,
  paid_by uuid references auth.users (id) on delete set null,
  void_reason text check (length(void_reason) <= 500),
  voided_by uuid references auth.users (id) on delete set null,
  voided_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (salon_id, appointment_id)
    references public.appointments (salon_id, id) on delete cascade,
  foreign key (salon_id, barber_id)
    references public.barbers (salon_id, id) on delete restrict,
  foreign key (salon_id, service_id)
    references public.services (salon_id, id)
    on delete set null (service_id),
  check (status <> 'void' or void_reason is not null)
);
-- One live entry per appointment line; voided lines may re-accrue after
-- a payment correction.
create unique index if not exists commission_entries_item_live_idx
  on public.commission_entries (appointment_item_id)
  where appointment_item_id is not null and status <> 'void';
create unique index if not exists commission_entries_appt_live_idx
  on public.commission_entries (appointment_id)
  where appointment_item_id is null and status <> 'void';
create index if not exists commission_entries_report_idx
  on public.commission_entries (salon_id, barber_id, status, created_at desc);

-- Internal error log (zero budget: our own table, no paid service).
-- Writers must never put secrets/tokens/phones in message/context.
create table if not exists private.app_error_log (
  id bigint generated always as identity primary key,
  salon_id uuid references public.salons (id) on delete cascade,
  source text not null check (length(source) between 1 and 80),
  code text check (length(code) <= 80),
  message text not null check (length(message) between 1 and 1000),
  context jsonb not null default '{}'::jsonb
    check (length(context::text) <= 4000),
  actor_user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists app_error_log_salon_idx
  on private.app_error_log (salon_id, created_at desc);

-- ===========================================================================
-- 2. RLS: reads are role-scoped; every write goes through RPCs below.
-- ===========================================================================

alter table public.salon_loyalty_settings enable row level security;
alter table public.loyalty_transactions enable row level security;
alter table private.loyalty_point_lots enable row level security;
alter table public.salon_reviews enable row level security;
alter table private.review_tokens enable row level security;
alter table public.commission_rules enable row level security;
alter table public.commission_entries enable row level security;
alter table private.app_error_log enable row level security;

revoke all on table public.salon_loyalty_settings from public, anon, authenticated;
revoke all on table public.loyalty_transactions from public, anon, authenticated;
revoke all on table private.loyalty_point_lots from public, anon, authenticated;
revoke all on table public.salon_reviews from public, anon, authenticated;
revoke all on table private.review_tokens from public, anon, authenticated;
revoke all on table public.commission_rules from public, anon, authenticated;
revoke all on table public.commission_entries from public, anon, authenticated;
revoke all on table private.app_error_log from public, anon, authenticated;

grant select on table public.salon_loyalty_settings to authenticated;
grant select on table public.loyalty_transactions to authenticated;
grant select on table public.salon_reviews to authenticated;
grant select on table public.commission_rules to authenticated;
grant select on table public.commission_entries to authenticated;

drop policy if exists salon_loyalty_settings_member_select
  on public.salon_loyalty_settings;
create policy salon_loyalty_settings_member_select
  on public.salon_loyalty_settings for select to authenticated
  using (private.is_salon_member(salon_id));

drop policy if exists loyalty_transactions_staff_select
  on public.loyalty_transactions;
create policy loyalty_transactions_staff_select
  on public.loyalty_transactions for select to authenticated
  using (private.salon_role(salon_id) in ('owner', 'manager', 'receptionist'));

-- No direct anon/public read: the public page uses
-- get_public_salon_reviews, which applies threshold + hidden rules.
drop policy if exists salon_reviews_staff_select on public.salon_reviews;
create policy salon_reviews_staff_select
  on public.salon_reviews for select to authenticated
  using (
    private.salon_role(salon_id) in ('owner', 'manager', 'receptionist')
    or (
      private.salon_role(salon_id) = 'specialist'
      and barber_id = private.salon_member_barber_id(salon_id)
    )
  );

drop policy if exists commission_rules_scoped_select
  on public.commission_rules;
create policy commission_rules_scoped_select
  on public.commission_rules for select to authenticated
  using (
    private.salon_role(salon_id) in ('owner', 'manager')
    or (
      private.salon_role(salon_id) = 'specialist'
      and (barber_id is null
           or barber_id = private.salon_member_barber_id(salon_id))
    )
  );

drop policy if exists commission_entries_scoped_select
  on public.commission_entries;
create policy commission_entries_scoped_select
  on public.commission_entries for select to authenticated
  using (
    private.salon_role(salon_id) in ('owner', 'manager')
    or (
      private.salon_role(salon_id) = 'specialist'
      and barber_id = private.salon_member_barber_id(salon_id)
    )
  );

-- Ledger immutability even for privileged paths: amount/kind/identity
-- can never change and rows can never be deleted except by salon/client
-- cascade (FK action runs with triggers disabled for the FK itself, so
-- this guard only blocks direct DML).
create or replace function private.guard_loyalty_transaction()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE'
     and new.appointment_id is null and old.appointment_id is not null
     and (new.salon_id, new.client_id, new.kind, new.points,
          new.balance_after, new.note, new.actor_user_id,
          new.idempotency_key, new.created_at)
         is not distinct from
         (old.salon_id, old.client_id, old.kind, old.points,
          old.balance_after, old.note, old.actor_user_id,
          old.idempotency_key, old.created_at)
     and not exists (select 1 from public.appointments a
                     where a.id = old.appointment_id) then
    return new; -- FK on-delete set-null, not an edit
  end if;
  if tg_op = 'DELETE'
     and (not exists (select 1 from public.salons s
                      where s.id = old.salon_id)
          or not exists (select 1 from public.salon_clients c
                         where c.salon_id = old.salon_id
                           and c.id = old.client_id)) then
    return old; -- FK cascade from a deleted parent
  end if;
  raise exception 'LOYALTY_LEDGER_IMMUTABLE' using errcode = '42501';
end;
$function$;
revoke all on function private.guard_loyalty_transaction()
  from public, anon, authenticated;
drop trigger if exists loyalty_transactions_immutable
  on public.loyalty_transactions;
create trigger loyalty_transactions_immutable
  before update or delete on public.loyalty_transactions
  for each row execute function private.guard_loyalty_transaction();

-- ===========================================================================
-- 3. Loyalty internals
-- ===========================================================================

-- Live balance: unexpired lot remainder only. Expired-but-unprocessed
-- lots never count, so the balance is correct even before the expiry
-- formalisation below runs.
create or replace function private.loyalty_balance(
  p_salon_id uuid,
  p_client_id uuid
)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(sum(l.remaining_points), 0)::integer
  from private.loyalty_point_lots l
  where l.salon_id = p_salon_id
    and l.client_id = p_client_id
    and l.remaining_points > 0
    and (l.expires_at is null or l.expires_at > now());
$function$;
revoke all on function private.loyalty_balance(uuid, uuid)
  from public, anon, authenticated;

-- Formalise expiry for one client: zero expired lots and write one
-- 'expire' ledger row. Caller must hold the client row lock (or this
-- takes it). Returns points expired (0 = nothing to do).
create or replace function private.expire_client_loyalty(
  p_salon_id uuid,
  p_client_id uuid
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_expired integer;
  v_balance integer;
begin
  perform 1 from public.salon_clients c
  where c.salon_id = p_salon_id and c.id = p_client_id
  for update;
  if not found then
    return 0;
  end if;
  -- Sum first (client row lock serialises lot changes), then zero:
  -- UPDATE ... RETURNING would yield the post-update zeros.
  select coalesce(sum(l.remaining_points), 0)::integer into v_expired
  from private.loyalty_point_lots l
  where l.salon_id = p_salon_id
    and l.client_id = p_client_id
    and l.remaining_points > 0
    and l.expires_at is not null
    and l.expires_at <= now();
  if v_expired > 0 then
    update private.loyalty_point_lots l
    set remaining_points = 0
    where l.salon_id = p_salon_id
      and l.client_id = p_client_id
      and l.remaining_points > 0
      and l.expires_at is not null
      and l.expires_at <= now();
  end if;
  if v_expired > 0 then
    v_balance := private.loyalty_balance(p_salon_id, p_client_id);
    insert into public.loyalty_transactions
      (salon_id, client_id, kind, points, balance_after, note)
    values (p_salon_id, p_client_id, 'expire', -v_expired, v_balance,
            'points_expired');
  end if;
  return v_expired;
end;
$function$;
revoke all on function private.expire_client_loyalty(uuid, uuid)
  from public, anon, authenticated;

-- Consume points FIFO from unexpired lots. Caller holds the client
-- lock and has verified balance >= p_points.
create or replace function private.consume_loyalty_lots(
  p_salon_id uuid,
  p_client_id uuid,
  p_points integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_left integer := p_points;
  v_lot record;
  v_take integer;
begin
  for v_lot in
    select l.id, l.remaining_points
    from private.loyalty_point_lots l
    where l.salon_id = p_salon_id
      and l.client_id = p_client_id
      and l.remaining_points > 0
      and (l.expires_at is null or l.expires_at > now())
    order by l.created_at, l.id
    for update
  loop
    exit when v_left <= 0;
    v_take := least(v_left, v_lot.remaining_points);
    update private.loyalty_point_lots
    set remaining_points = remaining_points - v_take
    where id = v_lot.id;
    v_left := v_left - v_take;
  end loop;
  if v_left > 0 then
    raise exception 'LOYALTY_INSUFFICIENT_BALANCE' using errcode = '22023';
  end if;
end;
$function$;
revoke all on function private.consume_loyalty_lots(uuid, uuid, integer)
  from public, anon, authenticated;

-- Open a lot + ledger row for a positive movement. Caller holds lock.
create or replace function private.credit_loyalty_points(
  p_salon_id uuid,
  p_client_id uuid,
  p_appointment_id uuid,
  p_kind text,
  p_points integer,
  p_note text,
  p_actor uuid,
  p_idempotency_key uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_expiry_days integer;
  v_txn_id uuid;
  v_balance integer;
begin
  select s.expiry_days into v_expiry_days
  from public.salon_loyalty_settings s
  where s.salon_id = p_salon_id;
  v_balance := private.loyalty_balance(p_salon_id, p_client_id) + p_points;
  insert into public.loyalty_transactions
    (salon_id, client_id, appointment_id, kind, points, balance_after,
     note, actor_user_id, idempotency_key)
  values (p_salon_id, p_client_id, p_appointment_id, p_kind, p_points,
          v_balance, p_note, p_actor, p_idempotency_key)
  returning id into v_txn_id;
  insert into private.loyalty_point_lots
    (salon_id, client_id, transaction_id, remaining_points, expires_at)
  values (p_salon_id, p_client_id, v_txn_id, p_points,
          case when v_expiry_days is null then null
               else now() + make_interval(days => v_expiry_days) end);
  return jsonb_build_object(
    'transaction_id', v_txn_id, 'points', p_points,
    'balance', v_balance);
end;
$function$;
revoke all on function private.credit_loyalty_points(
  uuid, uuid, uuid, text, integer, text, uuid, uuid)
  from public, anon, authenticated;

-- Earn trigger: completed appointments only, once, only when the salon
-- enabled loyalty and the appointment is linked to a client record.
-- Points = per-visit + floor(collected-or-listed total * per-SAR).
-- The listed total (items sum, else snapshot) is used because payment
-- may be recorded after completion; loyalty rewards the visit, and
-- the salon's own rules define it. No price is ever changed.
create or replace function private.earn_loyalty_on_completion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_settings public.salon_loyalty_settings%rowtype;
  v_total numeric;
  v_points integer;
begin
  if new.status <> 'completed' or new.client_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'completed' then
    return new;
  end if;
  select * into v_settings
  from public.salon_loyalty_settings s
  where s.salon_id = new.salon_id and s.enabled;
  if not found then
    return new;
  end if;
  select coalesce(sum(i.price_sar_snapshot), 0) into v_total
  from public.appointment_items i
  where i.appointment_id = new.id;
  if v_total = 0 then
    v_total := new.price_sar_snapshot;
  end if;
  v_points := v_settings.points_per_visit
    + floor(v_total * v_settings.points_per_sar)::integer;
  if v_points <= 0 then
    return new;
  end if;
  perform 1 from public.salon_clients c
  where c.salon_id = new.salon_id and c.id = new.client_id
  for update;
  if not found then
    return new;
  end if;
  perform private.expire_client_loyalty(new.salon_id, new.client_id);
  -- Unique partial index makes a duplicate earn impossible; swallow
  -- only that conflict so completion itself never fails on loyalty.
  begin
    perform private.credit_loyalty_points(
      new.salon_id, new.client_id, new.id, 'earn', v_points,
      'appointment_completed', (select auth.uid()));
  exception when unique_violation then
    null;
  end;
  return new;
end;
$function$;
revoke all on function private.earn_loyalty_on_completion()
  from public, anon, authenticated;
drop trigger if exists appointments_earn_loyalty on public.appointments;
create trigger appointments_earn_loyalty
  after insert or update of status on public.appointments
  for each row execute function private.earn_loyalty_on_completion();

-- ===========================================================================
-- 4. Loyalty RPCs
-- ===========================================================================

create or replace function private.get_loyalty_settings(p_salon_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_row public.salon_loyalty_settings%rowtype;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  select * into v_row from public.salon_loyalty_settings s
  where s.salon_id = p_salon_id;
  if not found then
    return jsonb_build_object(
      'salon_id', p_salon_id, 'enabled', false, 'points_per_visit', 1,
      'points_per_sar', 0, 'redemption_min_points', 10,
      'expiry_days', null, 'reward_label_ar', null,
      'reward_label_en', null, 'configured', false);
  end if;
  return to_jsonb(v_row) - 'updated_by' || jsonb_build_object(
    'configured', true);
end;
$function$;

create or replace function private.upsert_loyalty_settings(
  p_salon_id uuid,
  p_enabled boolean,
  p_points_per_visit integer,
  p_points_per_sar numeric,
  p_redemption_min_points integer,
  p_expiry_days integer default null,
  p_reward_label_ar text default null,
  p_reward_label_en text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);
  if p_enabled is null
     or p_points_per_visit is null
     or p_points_per_visit not between 0 and 1000
     or p_points_per_sar is null
     or p_points_per_sar not between 0 and 100
     or p_redemption_min_points is null
     or p_redemption_min_points not between 1 and 100000
     or (p_expiry_days is not null
         and p_expiry_days not between 30 and 1825)
     or length(coalesce(p_reward_label_ar, '')) > 200
     or length(coalesce(p_reward_label_en, '')) > 200 then
    raise exception 'INVALID_LOYALTY_SETTINGS' using errcode = '22023';
  end if;
  if p_enabled and p_points_per_visit = 0 and p_points_per_sar = 0 then
    raise exception 'LOYALTY_EARN_RULE_REQUIRED' using errcode = '22023';
  end if;
  insert into public.salon_loyalty_settings as s
    (salon_id, enabled, points_per_visit, points_per_sar,
     redemption_min_points, expiry_days, reward_label_ar,
     reward_label_en, updated_by)
  values (p_salon_id, p_enabled, p_points_per_visit, p_points_per_sar,
          p_redemption_min_points, p_expiry_days,
          nullif(trim(coalesce(p_reward_label_ar, '')), ''),
          nullif(trim(coalesce(p_reward_label_en, '')), ''),
          (select auth.uid()))
  on conflict (salon_id) do update set
    enabled = excluded.enabled,
    points_per_visit = excluded.points_per_visit,
    points_per_sar = excluded.points_per_sar,
    redemption_min_points = excluded.redemption_min_points,
    expiry_days = excluded.expiry_days,
    reward_label_ar = excluded.reward_label_ar,
    reward_label_en = excluded.reward_label_en,
    updated_by = excluded.updated_by,
    updated_at = now();
  return private.get_loyalty_settings(p_salon_id);
end;
$function$;

create or replace function private.get_client_loyalty(
  p_salon_id uuid,
  p_client_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_client public.salon_clients%rowtype;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist']);
  select * into v_client from public.salon_clients c
  where c.salon_id = p_salon_id and c.id = p_client_id;
  if not found then
    raise exception 'CLIENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.expire_client_loyalty(p_salon_id, p_client_id);
  return jsonb_build_object(
    'client_id', p_client_id,
    'balance', private.loyalty_balance(p_salon_id, p_client_id),
    'lifetime_earned', coalesce((
      select sum(t.points) from public.loyalty_transactions t
      where t.salon_id = p_salon_id and t.client_id = p_client_id
        and t.points > 0), 0),
    'lifetime_redeemed', coalesce((
      select -sum(t.points) from public.loyalty_transactions t
      where t.salon_id = p_salon_id and t.client_id = p_client_id
        and t.kind = 'redeem'), 0),
    'expiring_within_30_days', coalesce((
      select sum(l.remaining_points)
      from private.loyalty_point_lots l
      where l.salon_id = p_salon_id and l.client_id = p_client_id
        and l.remaining_points > 0
        and l.expires_at is not null
        and l.expires_at > now()
        and l.expires_at <= now() + interval '30 days'), 0),
    'settings', private.get_loyalty_settings(p_salon_id),
    'transactions', coalesce((
      select jsonb_agg(x order by x.created_at desc)
      from (
        select t.id, t.kind, t.points, t.balance_after, t.note,
               t.appointment_id, t.created_at
        from public.loyalty_transactions t
        where t.salon_id = p_salon_id and t.client_id = p_client_id
        order by t.created_at desc
        limit 50
      ) x), '[]'::jsonb));
end;
$function$;

-- Redemption is an owner/manager decision at the desk; it records the
-- movement only and never changes any appointment price.
create or replace function private.redeem_loyalty_points(
  p_salon_id uuid,
  p_client_id uuid,
  p_points integer,
  p_note text default null,
  p_idempotency_key uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_settings public.salon_loyalty_settings%rowtype;
  v_balance integer;
  v_txn_id uuid;
  v_existing public.loyalty_transactions%rowtype;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);
  if p_idempotency_key is not null then
    select * into v_existing from public.loyalty_transactions t
    where t.salon_id = p_salon_id
      and t.idempotency_key = p_idempotency_key;
    if found then
      if v_existing.kind <> 'redeem'
         or v_existing.client_id <> p_client_id
         or v_existing.points <> -p_points then
        raise exception 'IDEMPOTENCY_KEY_REUSED' using errcode = '22023';
      end if;
      return jsonb_build_object(
        'transaction_id', v_existing.id,
        'redeemed_points', p_points,
        'balance', v_existing.balance_after,
        'idempotent_replay', true);
    end if;
  end if;
  if p_points is null or p_points <= 0 or p_points > 1000000
     or length(coalesce(p_note, '')) > 500 then
    raise exception 'INVALID_LOYALTY_REDEMPTION' using errcode = '22023';
  end if;
  select * into v_settings from public.salon_loyalty_settings s
  where s.salon_id = p_salon_id;
  if not found or not v_settings.enabled then
    raise exception 'LOYALTY_NOT_ENABLED' using errcode = '22023';
  end if;
  if p_points < v_settings.redemption_min_points then
    raise exception 'LOYALTY_BELOW_REDEMPTION_MINIMUM'
      using errcode = '22023';
  end if;
  perform 1 from public.salon_clients c
  where c.salon_id = p_salon_id and c.id = p_client_id
    and c.anonymized_at is null
  for update;
  if not found then
    raise exception 'CLIENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.expire_client_loyalty(p_salon_id, p_client_id);
  v_balance := private.loyalty_balance(p_salon_id, p_client_id);
  if p_points > v_balance then
    raise exception 'LOYALTY_INSUFFICIENT_BALANCE' using errcode = '22023';
  end if;
  perform private.consume_loyalty_lots(p_salon_id, p_client_id, p_points);
  insert into public.loyalty_transactions
    (salon_id, client_id, kind, points, balance_after, note, actor_user_id,
     idempotency_key)
  values (p_salon_id, p_client_id, 'redeem', -p_points,
          v_balance - p_points,
          nullif(trim(coalesce(p_note, '')), ''), (select auth.uid()),
          p_idempotency_key)
  returning id into v_txn_id;
  return jsonb_build_object(
    'transaction_id', v_txn_id, 'redeemed_points', p_points,
    'balance', v_balance - p_points,
    'reward_label_ar', v_settings.reward_label_ar,
    'reward_label_en', v_settings.reward_label_en);
end;
$function$;

-- Manual correction is owner-only and always needs a reason.
create or replace function private.adjust_loyalty_points(
  p_salon_id uuid,
  p_client_id uuid,
  p_delta integer,
  p_reason text,
  p_idempotency_key uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_balance integer;
  v_txn_id uuid;
  v_existing public.loyalty_transactions%rowtype;
begin
  perform private.require_salon_role(p_salon_id, array['owner']);
  if p_idempotency_key is not null then
    select * into v_existing from public.loyalty_transactions t
    where t.salon_id = p_salon_id
      and t.idempotency_key = p_idempotency_key;
    if found then
      if v_existing.kind <> 'adjust'
         or v_existing.client_id <> p_client_id
         or v_existing.points <> p_delta then
        raise exception 'IDEMPOTENCY_KEY_REUSED' using errcode = '22023';
      end if;
      return jsonb_build_object(
        'transaction_id', v_existing.id, 'points', p_delta,
        'balance', v_existing.balance_after,
        'idempotent_replay', true);
    end if;
  end if;
  if p_delta is null or p_delta = 0 or abs(p_delta) > 100000
     or length(trim(coalesce(p_reason, ''))) not between 3 and 500 then
    raise exception 'INVALID_LOYALTY_ADJUSTMENT' using errcode = '22023';
  end if;
  perform 1 from public.salon_clients c
  where c.salon_id = p_salon_id and c.id = p_client_id
    and c.anonymized_at is null
  for update;
  if not found then
    raise exception 'CLIENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.expire_client_loyalty(p_salon_id, p_client_id);
  if p_delta > 0 then
    return private.credit_loyalty_points(
      p_salon_id, p_client_id, null, 'adjust', p_delta,
      trim(p_reason), (select auth.uid()), p_idempotency_key);
  end if;
  v_balance := private.loyalty_balance(p_salon_id, p_client_id);
  if -p_delta > v_balance then
    raise exception 'LOYALTY_INSUFFICIENT_BALANCE' using errcode = '22023';
  end if;
  perform private.consume_loyalty_lots(p_salon_id, p_client_id, -p_delta);
  insert into public.loyalty_transactions
    (salon_id, client_id, kind, points, balance_after, note, actor_user_id,
     idempotency_key)
  values (p_salon_id, p_client_id, 'adjust', p_delta,
          v_balance + p_delta, trim(p_reason), (select auth.uid()),
          p_idempotency_key)
  returning id into v_txn_id;
  return jsonb_build_object(
    'transaction_id', v_txn_id, 'points', p_delta,
    'balance', v_balance + p_delta);
end;
$function$;

-- Salon-wide expiry formalisation (also happens lazily per client).
create or replace function private.expire_loyalty_points(p_salon_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_client uuid;
  v_total integer := 0;
  v_clients integer := 0;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);
  for v_client in
    select distinct l.client_id
    from private.loyalty_point_lots l
    where l.salon_id = p_salon_id
      and l.remaining_points > 0
      and l.expires_at is not null
      and l.expires_at <= now()
  loop
    v_total := v_total
      + private.expire_client_loyalty(p_salon_id, v_client);
    v_clients := v_clients + 1;
  end loop;
  return jsonb_build_object(
    'expired_points', v_total, 'clients_affected', v_clients);
end;
$function$;

-- ===========================================================================
-- 5. Reviews
-- ===========================================================================

-- Issue (or rotate) the single-use review link for a completed
-- appointment. Plaintext returned ONCE; only its sha256 is stored.
-- Staff send it manually (e.g. WhatsApp) — no paid messaging.
create or replace function private.issue_review_link(
  p_salon_id uuid,
  p_appointment_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_appt public.appointments%rowtype;
  v_token text := private.generate_manage_token();
  v_expires_at timestamptz := now() + interval '30 days';
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist']);
  select * into v_appt from public.appointments a
  where a.salon_id = p_salon_id and a.id = p_appointment_id;
  if not found then
    raise exception 'APPOINTMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_appt.status <> 'completed' then
    raise exception 'REVIEW_REQUIRES_COMPLETED_APPOINTMENT'
      using errcode = '22023';
  end if;
  if exists (select 1 from public.salon_reviews r
             where r.appointment_id = p_appointment_id) then
    raise exception 'REVIEW_ALREADY_SUBMITTED' using errcode = '22023';
  end if;
  insert into private.review_tokens as t
    (appointment_id, salon_id, token_hash, expires_at, used_at,
     created_by)
  values (p_appointment_id, p_salon_id,
          private.manage_token_hash(v_token), v_expires_at, null,
          (select auth.uid()))
  on conflict (appointment_id) do update set
    token_hash = excluded.token_hash,
    expires_at = excluded.expires_at,
    used_at = null,
    created_by = excluded.created_by,
    created_at = now();
  return jsonb_build_object(
    'review_token', v_token, 'expires_at', v_expires_at,
    'appointment_id', p_appointment_id);
end;
$function$;

-- Public submission. Unified error for unknown/expired/used tokens so
-- the endpoint cannot be used to probe appointment existence.
create or replace function private.submit_review(
  p_token text,
  p_rating integer,
  p_comment text default null,
  p_display_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_token_row private.review_tokens%rowtype;
  v_appt public.appointments%rowtype;
  v_review_id uuid;
begin
  if p_rating is null or p_rating not between 1 and 5
     or length(coalesce(p_comment, '')) > 1000
     or length(trim(coalesce(p_display_name, ''))) > 60 then
    raise exception 'INVALID_REVIEW' using errcode = '22023';
  end if;
  select * into v_token_row from private.review_tokens t
  where t.token_hash = private.manage_token_hash(coalesce(p_token, ''))
  for update;
  if not found
     or v_token_row.used_at is not null
     or v_token_row.expires_at <= now() then
    raise exception 'REVIEW_LINK_INVALID_OR_EXPIRED'
      using errcode = '22023';
  end if;
  select * into v_appt from public.appointments a
  where a.id = v_token_row.appointment_id
    and a.salon_id = v_token_row.salon_id;
  if not found or v_appt.status <> 'completed' then
    raise exception 'REVIEW_LINK_INVALID_OR_EXPIRED'
      using errcode = '22023';
  end if;
  -- A signed-in salon member can never review their own salon, even
  -- with a genuine client link.
  if (select auth.uid()) is not null
     and private.is_salon_member(v_appt.salon_id) then
    raise exception 'SELF_REVIEW_NOT_ALLOWED' using errcode = '42501';
  end if;
  begin
    insert into public.salon_reviews
      (salon_id, appointment_id, client_id, barber_id, rating, comment,
       display_name)
    values (v_appt.salon_id, v_appt.id, v_appt.client_id,
            v_appt.barber_id, p_rating,
            nullif(trim(coalesce(p_comment, '')), ''),
            nullif(trim(coalesce(p_display_name, '')), ''))
    returning id into v_review_id;
  exception when unique_violation then
    raise exception 'REVIEW_ALREADY_SUBMITTED' using errcode = '22023';
  end;
  update private.review_tokens
  set used_at = now()
  where appointment_id = v_token_row.appointment_id;
  return jsonb_build_object(
    'review_id', v_review_id, 'status', 'visible',
    'salon_id', v_appt.salon_id);
end;
$function$;

-- Honest public display: only visible review texts are listed, but
-- the average/distribution cover ALL verified reviews (visible +
-- hidden) so hiding a low review cannot inflate the average;
-- hidden_count is disclosed, and no average below 3 visible reviews.
create or replace function private.get_public_salon_reviews(
  p_slug text,
  p_limit integer default 20,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_salon public.salons%rowtype;
  v_visible integer;
  v_hidden integer;
  v_average numeric;
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  select * into v_salon from public.salons s
  where s.slug = p_slug and s.is_active and s.is_published;
  if not found then
    raise exception 'SALON_NOT_FOUND' using errcode = 'P0002';
  end if;
  select count(*) filter (where r.status = 'visible'),
         count(*) filter (where r.status = 'hidden'),
         avg(r.rating)
  into v_visible, v_hidden, v_average
  from public.salon_reviews r
  where r.salon_id = v_salon.id;
  return jsonb_build_object(
    'salon_id', v_salon.id,
    'summary', jsonb_build_object(
      'visible_count', v_visible,
      'hidden_count', v_hidden,
      'total_count', v_visible + v_hidden,
      'average_includes_hidden', true,
      'average_rating', case when v_visible >= 3
                             then round(v_average, 2) else null end,
      'average_threshold', 3,
      'distribution', coalesce((
        select jsonb_object_agg(d.rating::text, d.n)
        from (
          select g.rating, count(r.id) as n
          from generate_series(1, 5) as g(rating)
          left join public.salon_reviews r
            on r.salon_id = v_salon.id
           and r.rating = g.rating
          group by g.rating
        ) d), '{}'::jsonb)),
    'reviews', coalesce((
      select jsonb_agg(x order by x.created_at desc)
      from (
        select r.id, r.rating, r.comment, r.display_name,
               r.owner_reply, r.owner_reply_at, r.created_at,
               a.service_name_ar_snapshot as service_name_ar,
               a.service_name_en_snapshot as service_name_en,
               b.display_name as barber_name
        from public.salon_reviews r
        join public.appointments a on a.id = r.appointment_id
        left join public.barbers b on b.id = r.barber_id
        where r.salon_id = v_salon.id and r.status = 'visible'
        order by r.created_at desc
        limit v_limit offset v_offset
      ) x), '[]'::jsonb));
end;
$function$;

create or replace function private.list_salon_reviews(
  p_salon_id uuid,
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
  v_role text;
  v_barber uuid;
begin
  v_role := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  if p_status is not null and p_status not in ('visible', 'hidden') then
    raise exception 'INVALID_REVIEW_STATUS' using errcode = '22023';
  end if;
  if v_role = 'specialist' then
    v_barber := private.salon_member_barber_id(p_salon_id);
    if v_barber is null then
      -- Defence in depth: an unlinked specialist must see nothing,
      -- never fall through to the unscoped (null = all) queries below.
      raise exception 'SALON_ROLE_REQUIRED' using errcode = '42501';
    end if;
  end if;
  return jsonb_build_object(
    'reviews', coalesce((
      select jsonb_agg(x order by x.created_at desc)
      from (
        select r.id, r.appointment_id, r.client_id, r.barber_id,
               r.rating, r.comment, r.display_name, r.status,
               r.hidden_reason, r.hidden_at, r.owner_reply,
               r.owner_reply_at, r.created_at,
               a.customer_name, a.service_name_ar_snapshot
                 as service_name_ar,
               b.display_name as barber_name
        from public.salon_reviews r
        join public.appointments a on a.id = r.appointment_id
        left join public.barbers b on b.id = r.barber_id
        where r.salon_id = p_salon_id
          and (p_status is null or r.status = p_status)
          and (v_barber is null or r.barber_id = v_barber)
        order by r.created_at desc
        limit least(greatest(coalesce(p_limit, 50), 1), 100)
        offset greatest(coalesce(p_offset, 0), 0)
      ) x), '[]'::jsonb),
    'visible_count', (select count(*) from public.salon_reviews r
                      where r.salon_id = p_salon_id
                        and r.status = 'visible'
                        and (v_barber is null
                             or r.barber_id = v_barber)),
    'hidden_count', (select count(*) from public.salon_reviews r
                     where r.salon_id = p_salon_id
                       and r.status = 'hidden'
                       and (v_barber is null
                            or r.barber_id = v_barber)));
end;
$function$;

-- Hide with a documented reason (never delete); unhide restores.
create or replace function private.set_review_visibility(
  p_salon_id uuid,
  p_review_id uuid,
  p_hidden boolean,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row public.salon_reviews%rowtype;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);
  if p_hidden is null
     or (p_hidden and length(trim(coalesce(p_reason, '')))
           not between 3 and 500) then
    raise exception 'REVIEW_HIDE_REASON_REQUIRED' using errcode = '22023';
  end if;
  update public.salon_reviews r
  set status = case when p_hidden then 'hidden' else 'visible' end,
      hidden_reason = case when p_hidden then trim(p_reason)
                           else null end,
      hidden_by = case when p_hidden then (select auth.uid())
                       else null end,
      hidden_at = case when p_hidden then now() else null end,
      updated_at = now()
  where r.salon_id = p_salon_id and r.id = p_review_id
  returning * into v_row;
  if not found then
    raise exception 'REVIEW_NOT_FOUND' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'review_id', v_row.id, 'status', v_row.status,
    'hidden_reason', v_row.hidden_reason, 'hidden_at', v_row.hidden_at);
end;
$function$;

create or replace function private.reply_to_review(
  p_salon_id uuid,
  p_review_id uuid,
  p_reply text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row public.salon_reviews%rowtype;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);
  if length(trim(coalesce(p_reply, ''))) not between 1 and 1000 then
    raise exception 'INVALID_REVIEW_REPLY' using errcode = '22023';
  end if;
  update public.salon_reviews r
  set owner_reply = trim(p_reply),
      owner_reply_by = (select auth.uid()),
      owner_reply_at = now(),
      updated_at = now()
  where r.salon_id = p_salon_id and r.id = p_review_id
  returning * into v_row;
  if not found then
    raise exception 'REVIEW_NOT_FOUND' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'review_id', v_row.id, 'owner_reply', v_row.owner_reply,
    'owner_reply_at', v_row.owner_reply_at);
end;
$function$;

-- ===========================================================================
-- 6. Reports
-- ===========================================================================

-- One period's summary. Counts by scheduled date (salon timezone),
-- collected revenue by paid_at date. p_barber_id scopes a specialist
-- to their own appointments; revenue is nulled unless allowed.
create or replace function private.salon_report_summary(
  p_salon_id uuid,
  p_from date,
  p_to date,
  p_timezone text,
  p_barber_id uuid,
  p_include_revenue boolean
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with scoped as (
    select a.*
    from public.appointments a
    where a.salon_id = p_salon_id
      and (p_barber_id is null or a.barber_id = p_barber_id)
      and (a.starts_at at time zone p_timezone)::date between p_from and p_to
  ),
  counts as (
    select
      count(*) as total,
      count(*) filter (where status = 'completed') as completed,
      count(*) filter (where status = 'cancelled') as cancelled,
      count(*) filter (where status = 'no_show') as no_show,
      count(*) filter (where status in ('pending', 'confirmed',
                                        'reschedule_requested'))
        as upcoming_or_open
    from scoped
  ),
  revenue as (
    select coalesce(sum(a.paid_amount_sar), 0) as collected,
           count(*) as paid_count
    from public.appointments a
    where a.salon_id = p_salon_id
      and (p_barber_id is null or a.barber_id = p_barber_id)
      and a.status = 'completed' and a.is_paid
      and a.paid_at is not null
      and (a.paid_at at time zone p_timezone)::date between p_from and p_to
  ),
  clients as (
    select
      count(distinct identity_key) filter (where is_new) as new_clients,
      count(distinct identity_key) filter (where not is_new)
        as returning_clients
    from (
      select
        coalesce(a.client_id::text,
                 private.normalize_phone(a.customer_phone))
          as identity_key,
        not exists (
          select 1 from public.appointments prev
          where prev.salon_id = p_salon_id
            and prev.status = 'completed'
            and coalesce(prev.client_id::text,
                         private.normalize_phone(prev.customer_phone))
                = coalesce(a.client_id::text,
                           private.normalize_phone(a.customer_phone))
            and (prev.starts_at at time zone p_timezone)::date < p_from
        ) as is_new
      from scoped a
      where a.status = 'completed'
    ) classified
  )
  select jsonb_build_object(
    'appointments_total', c.total,
    'completed', c.completed,
    'cancelled', c.cancelled,
    'no_show', c.no_show,
    'upcoming_or_open', c.upcoming_or_open,
    'cancellation_rate_pct', case
      when (c.completed + c.cancelled + c.no_show) = 0 then null
      else round(100.0 * c.cancelled
                 / (c.completed + c.cancelled + c.no_show), 2) end,
    'no_show_rate_pct', case
      when (c.completed + c.cancelled + c.no_show) = 0 then null
      else round(100.0 * c.no_show
                 / (c.completed + c.cancelled + c.no_show), 2) end,
    'completion_rate_pct', case
      when (c.completed + c.cancelled + c.no_show) = 0 then null
      else round(100.0 * c.completed
                 / (c.completed + c.cancelled + c.no_show), 2) end,
    'revenue_collected_sar', case when p_include_revenue
                                  then r.collected else null end,
    'paid_appointments', case when p_include_revenue
                              then r.paid_count else null end,
    'average_ticket_sar', case
      when not p_include_revenue or r.paid_count = 0 then null
      else round(r.collected / r.paid_count, 2) end,
    'new_clients', cl.new_clients,
    'returning_clients', cl.returning_clients)
  from counts c, revenue r, clients cl;
$function$;
revoke all on function private.salon_report_summary(
  uuid, date, date, text, uuid, boolean)
  from public, anon, authenticated;

create or replace function private.get_salon_report(
  p_salon_id uuid,
  p_from date,
  p_to date
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_timezone text;
  v_barber uuid;
  v_revenue boolean;
  v_days integer;
  v_prev_from date;
  v_prev_to date;
  v_current jsonb;
  v_previous jsonb;
begin
  v_role := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  if p_from is null or p_to is null or p_from > p_to
     or (p_to - p_from) > 365 then
    raise exception 'INVALID_REPORT_PERIOD' using errcode = '22023';
  end if;
  select s.timezone into v_timezone
  from public.salons s where s.id = p_salon_id;
  v_revenue := v_role in ('owner', 'manager');
  if v_role = 'specialist' then
    v_barber := private.salon_member_barber_id(p_salon_id);
    if v_barber is null then
      -- Defence in depth: an unlinked specialist must see nothing,
      -- never fall through to the unscoped (null = all) queries below.
      raise exception 'SALON_ROLE_REQUIRED' using errcode = '42501';
    end if;
  end if;
  v_days := (p_to - p_from) + 1;
  v_prev_to := p_from - 1;
  v_prev_from := v_prev_to - (v_days - 1);
  v_current := private.salon_report_summary(
    p_salon_id, p_from, p_to, v_timezone, v_barber, v_revenue);
  v_previous := private.salon_report_summary(
    p_salon_id, v_prev_from, v_prev_to, v_timezone, v_barber, v_revenue);
  return jsonb_build_object(
    'salon_id', p_salon_id,
    'period', jsonb_build_object('from', p_from, 'to', p_to,
                                 'days', v_days),
    'previous_period', jsonb_build_object(
      'from', v_prev_from, 'to', v_prev_to, 'days', v_days),
    'timezone', v_timezone,
    'role', v_role,
    'revenue_visible', v_revenue,
    'scoped_to_own_appointments', v_barber is not null,
    'summary', v_current,
    'previous_summary', v_previous,
    'by_barber', coalesce((
      select jsonb_agg(x order by x.completed desc, x.barber_name)
      from (
        select b.id as barber_id, b.display_name as barber_name,
          count(a.id) as appointments_total,
          count(a.id) filter (where a.status = 'completed')
            as completed,
          count(a.id) filter (where a.status = 'cancelled')
            as cancelled,
          count(a.id) filter (where a.status = 'no_show') as no_show,
          case when v_revenue then coalesce((
            select sum(p.paid_amount_sar) from public.appointments p
            where p.salon_id = p_salon_id and p.barber_id = b.id
              and p.status = 'completed' and p.is_paid
              and p.paid_at is not null
              and (p.paid_at at time zone v_timezone)::date
                  between p_from and p_to), 0)
          else null end as revenue_collected_sar
        from public.barbers b
        left join public.appointments a
          on a.salon_id = p_salon_id and a.barber_id = b.id
         and (a.starts_at at time zone v_timezone)::date
             between p_from and p_to
        where b.salon_id = p_salon_id
          and (v_barber is null or b.id = v_barber)
        group by b.id, b.display_name
      ) x), '[]'::jsonb),
    'by_service', coalesce((
      select jsonb_agg(x order by x.completed desc, x.service_name_ar)
      from (
        select i.service_id,
          max(i.service_name_ar_snapshot) as service_name_ar,
          max(i.service_name_en_snapshot) as service_name_en,
          count(*) filter (where a.status = 'completed') as completed,
          count(*) as booked,
          case when v_revenue
               then coalesce(sum(i.price_sar_snapshot)
                      filter (where a.status = 'completed'), 0)
               else null end as completed_listed_sar
        from public.appointment_items i
        join public.appointments a on a.id = i.appointment_id
        where i.salon_id = p_salon_id
          and (v_barber is null or a.barber_id = v_barber)
          and (a.starts_at at time zone v_timezone)::date
              between p_from and p_to
        group by i.service_id
      ) x), '[]'::jsonb),
    'by_day', coalesce((
      select jsonb_agg(x order by x.day)
      from (
        select d.day::date as day,
          count(a.id) as appointments_total,
          count(a.id) filter (where a.status = 'completed')
            as completed,
          count(a.id) filter (where a.status = 'cancelled')
            as cancelled,
          count(a.id) filter (where a.status = 'no_show') as no_show
        from generate_series(p_from, p_to, interval '1 day') as d(day)
        left join public.appointments a
          on a.salon_id = p_salon_id
         and (v_barber is null or a.barber_id = v_barber)
         and (a.starts_at at time zone v_timezone)::date = d.day::date
        group by d.day
      ) x), '[]'::jsonb),
    'by_payment_method', case when not v_revenue then null else coalesce((
      select jsonb_agg(x order by x.payment_method)
      from (
        select coalesce(a.payment_method, 'unspecified')
                 as payment_method,
               count(*) as paid_appointments,
               coalesce(sum(a.paid_amount_sar), 0)
                 as revenue_collected_sar
        from public.appointments a
        where a.salon_id = p_salon_id and a.status = 'completed'
          and a.is_paid and a.paid_at is not null
          and (a.paid_at at time zone v_timezone)::date
              between p_from and p_to
        group by coalesce(a.payment_method, 'unspecified')
      ) x), '[]'::jsonb) end);
end;
$function$;

-- Row-level export for CSV (lib/reports.mjs renders the file).
-- Revenue columns are nulled for receptionist/specialist, and bulk
-- phone numbers are owner/manager only (receptionists see phones
-- one-by-one in the studio, not as an exportable list); specialists
-- are scoped to their own appointments. price_sar_snapshot is the
-- public listed price, not collected revenue.
create or replace function private.export_appointments_rows(
  p_salon_id uuid,
  p_from date,
  p_to date
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_timezone text;
  v_barber uuid;
  v_revenue boolean;
begin
  v_role := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  if p_from is null or p_to is null or p_from > p_to
     or (p_to - p_from) > 365 then
    raise exception 'INVALID_REPORT_PERIOD' using errcode = '22023';
  end if;
  select s.timezone into v_timezone
  from public.salons s where s.id = p_salon_id;
  v_revenue := v_role in ('owner', 'manager');
  if v_role = 'specialist' then
    v_barber := private.salon_member_barber_id(p_salon_id);
    if v_barber is null then
      -- Defence in depth: an unlinked specialist must see nothing,
      -- never fall through to the unscoped (null = all) queries below.
      raise exception 'SALON_ROLE_REQUIRED' using errcode = '42501';
    end if;
  end if;
  return jsonb_build_object(
    'revenue_visible', v_revenue,
    'truncated', (select count(*) > 5000
                  from public.appointments a
                  where a.salon_id = p_salon_id
                    and (v_barber is null or a.barber_id = v_barber)
                    and (a.starts_at at time zone v_timezone)::date
                        between p_from and p_to),
    'rows', coalesce((
      select jsonb_agg(x order by x.starts_at)
      from (
        select a.id as appointment_id, a.booking_code, a.starts_at,
               a.ends_at, a.status, a.customer_name,
               case when v_role in ('owner', 'manager')
                    then a.customer_phone else null end as customer_phone,
               b.display_name as barber_name,
               a.service_name_ar_snapshot as service_name_ar,
               a.price_sar_snapshot,
               case when v_revenue then a.is_paid else null end
                 as is_paid,
               case when v_revenue then a.paid_amount_sar else null end
                 as paid_amount_sar,
               case when v_revenue then a.payment_method else null end
                 as payment_method,
               case when v_revenue then a.paid_at else null end
                 as paid_at,
               a.source, a.created_at
        from public.appointments a
        left join public.barbers b on b.id = a.barber_id
        where a.salon_id = p_salon_id
          and (v_barber is null or a.barber_id = v_barber)
          and (a.starts_at at time zone v_timezone)::date
              between p_from and p_to
        order by a.starts_at
        limit 5000
      ) x), '[]'::jsonb));
end;
$function$;

-- ===========================================================================
-- 7. Commissions (batch 8b)
-- ===========================================================================

create or replace function private.resolve_commission_rule(
  p_salon_id uuid,
  p_barber_id uuid,
  p_service_id uuid
)
returns public.commission_rules
language sql
stable
security definer
set search_path = ''
as $function$
  select r.*
  from public.commission_rules r
  where r.salon_id = p_salon_id and r.is_active
    and (r.barber_id is null or r.barber_id = p_barber_id)
    and (r.service_id is null or r.service_id = p_service_id)
  order by (r.barber_id is not null)::integer
             + (r.service_id is not null)::integer desc,
           (r.barber_id is not null) desc
  limit 1;
$function$;
revoke all on function private.resolve_commission_rule(uuid, uuid, uuid)
  from public, anon, authenticated;

-- Accrue/reconcile commissions for one appointment. Called by trigger
-- on status/payment changes; also safe to call repeatedly.
create or replace function private.accrue_commissions(
  p_appointment_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_appt public.appointments%rowtype;
  v_total_listed numeric;
  v_item record;
  v_rule public.commission_rules%rowtype;
  v_base numeric;
  v_amount numeric;
  v_has_paid boolean;
  v_listed numeric;
  v_effective_paid numeric;
begin
  select * into v_appt from public.appointments a
  where a.id = p_appointment_id;
  if not found then
    return;
  end if;
  if v_appt.status <> 'completed' or not coalesce(v_appt.is_paid, false)
     or v_appt.paid_amount_sar is null then
    -- Payment revoked / not collected: void anything still unpaid.
    update public.commission_entries e
    set status = 'void', void_reason = 'payment_revoked_or_incomplete',
        voided_at = now()
    where e.appointment_id = p_appointment_id and e.status = 'accrued';
    return;
  end if;
  select exists (select 1 from public.commission_entries e
                 where e.appointment_id = p_appointment_id
                   and e.status = 'paid')
  into v_has_paid;
  if v_has_paid then
    -- Paid payroll is never rewritten by a later payment edit; the
    -- salon reconciles manually via void + a new appointment note.
    return;
  end if;
  -- Reconcile: void unpaid entries, then accrue fresh from the
  -- currently collected amount (idempotent when nothing changed,
  -- apart from fresh entry ids).
  update public.commission_entries e
  set status = 'void', void_reason = 'recalculated', voided_at = now()
  where e.appointment_id = p_appointment_id and e.status = 'accrued';

  select coalesce(sum(i.price_sar_snapshot), 0) into v_total_listed
  from public.appointment_items i
  where i.appointment_id = p_appointment_id;
  -- Commission base is capped at a sane multiple of the listed value
  -- so an inflated recorded payment (typo or collusion) cannot mint
  -- an inflated commission. The hardening migration applies the same
  -- cap when the payment itself is recorded.
  v_listed := case when v_total_listed > 0 then v_total_listed
                   else coalesce(v_appt.price_sar_snapshot, 0) end;
  v_effective_paid := least(v_appt.paid_amount_sar,
                            v_listed * 3 + 500);

  if exists (select 1 from public.appointment_items i
             where i.appointment_id = p_appointment_id) then
    for v_item in
      select i.id, i.service_id,
             coalesce(i.barber_id, v_appt.barber_id) as barber_id,
             i.price_sar_snapshot
      from public.appointment_items i
      where i.appointment_id = p_appointment_id
      order by i.sort_order
    loop
      if v_item.barber_id is null then
        continue; -- unassigned line: nobody to pay, never fail payment
      end if;
      v_rule := private.resolve_commission_rule(
        v_appt.salon_id, v_item.barber_id, v_item.service_id);
      if v_rule.id is null then
        continue;
      end if;
      v_base := case when v_total_listed > 0
                     then round(v_effective_paid
                                * v_item.price_sar_snapshot
                                / v_total_listed, 2)
                     else 0 end;
      -- No commission on money that was not collected for this line:
      -- a fixed rule never pays out on a zero base.
      v_amount := case when v_base <= 0 then 0
                       when v_rule.kind = 'percent'
                       then round(v_base * v_rule.value / 100, 2)
                       else v_rule.value end;
      if v_amount <= 0 then
        continue;
      end if;
      insert into public.commission_entries
        (salon_id, appointment_id, appointment_item_id, barber_id,
         service_id, base_amount_sar, kind, rate_value, amount_sar)
      values (v_appt.salon_id, p_appointment_id, v_item.id,
              v_item.barber_id, v_item.service_id, v_base,
              v_rule.kind, v_rule.value, v_amount)
      on conflict do nothing;
    end loop;
  elsif v_appt.barber_id is not null then
    v_rule := private.resolve_commission_rule(
      v_appt.salon_id, v_appt.barber_id, v_appt.service_id);
    if v_rule.id is not null then
      v_base := v_effective_paid;
      v_amount := case when v_base <= 0 then 0
                       when v_rule.kind = 'percent'
                       then round(v_base * v_rule.value / 100, 2)
                       else v_rule.value end;
      if v_amount > 0 then
      insert into public.commission_entries
        (salon_id, appointment_id, appointment_item_id, barber_id,
         service_id, base_amount_sar, kind, rate_value, amount_sar)
      values (v_appt.salon_id, p_appointment_id, null,
              v_appt.barber_id, v_appt.service_id, v_base,
              v_rule.kind, v_rule.value, v_amount)
      on conflict do nothing;
      end if;
    end if;
  end if;
end;
$function$;
revoke all on function private.accrue_commissions(uuid)
  from public, anon, authenticated;

create or replace function private.accrue_commissions_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.accrue_commissions(new.id);
  return new;
end;
$function$;
revoke all on function private.accrue_commissions_trigger()
  from public, anon, authenticated;
drop trigger if exists appointments_accrue_commissions
  on public.appointments;
drop trigger if exists appointments_accrue_commissions_insert
  on public.appointments;
create trigger appointments_accrue_commissions_insert
  after insert on public.appointments
  for each row execute function private.accrue_commissions_trigger();
-- Update path only on a real status/payment change: re-recording the
-- same payment must not recalculate old accruals under a newer rule.
create trigger appointments_accrue_commissions
  after update of status, is_paid, paid_amount_sar
  on public.appointments
  for each row
  when (old.status is distinct from new.status
        or old.is_paid is distinct from new.is_paid
        or old.paid_amount_sar is distinct from new.paid_amount_sar)
  execute function private.accrue_commissions_trigger();

create or replace function private.upsert_commission_rule(
  p_salon_id uuid,
  p_barber_id uuid,
  p_service_id uuid,
  p_kind text,
  p_value numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row public.commission_rules%rowtype;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);
  if p_kind not in ('percent', 'fixed') or p_value is null
     or p_value < 0
     or (p_kind = 'percent' and p_value > 100)
     or (p_kind = 'fixed' and p_value > 100000) then
    raise exception 'INVALID_COMMISSION_RULE' using errcode = '22023';
  end if;
  if p_barber_id is not null and not exists (
       select 1 from public.barbers b
       where b.salon_id = p_salon_id and b.id = p_barber_id) then
    raise exception 'BARBER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_service_id is not null and not exists (
       select 1 from public.services s
       where s.salon_id = p_salon_id and s.id = p_service_id) then
    raise exception 'SERVICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  update public.commission_rules r
  set is_active = false, updated_at = now()
  where r.salon_id = p_salon_id and r.is_active
    and r.barber_id is not distinct from p_barber_id
    and r.service_id is not distinct from p_service_id;
  insert into public.commission_rules
    (salon_id, barber_id, service_id, kind, value, created_by)
  values (p_salon_id, p_barber_id, p_service_id, p_kind, p_value,
          (select auth.uid()))
  returning * into v_row;
  return to_jsonb(v_row) - 'created_by';
end;
$function$;

create or replace function private.deactivate_commission_rule(
  p_salon_id uuid,
  p_rule_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);
  update public.commission_rules r
  set is_active = false, updated_at = now()
  where r.salon_id = p_salon_id and r.id = p_rule_id and r.is_active;
  if not found then
    raise exception 'COMMISSION_RULE_NOT_FOUND' using errcode = 'P0002';
  end if;
  return jsonb_build_object('rule_id', p_rule_id, 'is_active', false);
end;
$function$;

create or replace function private.list_commission_rules(p_salon_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_barber uuid;
begin
  v_role := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'specialist']);
  if v_role = 'specialist' then
    v_barber := private.salon_member_barber_id(p_salon_id);
    if v_barber is null then
      -- Defence in depth: an unlinked specialist must see nothing,
      -- never fall through to the unscoped (null = all) queries below.
      raise exception 'SALON_ROLE_REQUIRED' using errcode = '42501';
    end if;
  end if;
  return jsonb_build_object('rules', coalesce((
    select jsonb_agg(x order by x.created_at)
    from (
      select r.id, r.barber_id, r.service_id, r.kind, r.value,
             r.is_active, r.created_at, r.updated_at,
             b.display_name as barber_name,
             s.name_ar as service_name_ar, s.name_en as service_name_en
      from public.commission_rules r
      left join public.barbers b on b.id = r.barber_id
      left join public.services s on s.id = r.service_id
      where r.salon_id = p_salon_id and r.is_active
        and (v_barber is null or r.barber_id is null
             or r.barber_id = v_barber)
    ) x), '[]'::jsonb));
end;
$function$;

-- Outstanding/paid statement. Owner/manager see everyone (or one
-- barber); a specialist only ever sees their own statement.
create or replace function private.get_commission_report(
  p_salon_id uuid,
  p_from date,
  p_to date,
  p_barber_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_timezone text;
  v_barber uuid := p_barber_id;
begin
  v_role := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'specialist']);
  if p_from is null or p_to is null or p_from > p_to
     or (p_to - p_from) > 365 then
    raise exception 'INVALID_REPORT_PERIOD' using errcode = '22023';
  end if;
  select s.timezone into v_timezone
  from public.salons s where s.id = p_salon_id;
  if v_role = 'specialist' then
    v_barber := private.salon_member_barber_id(p_salon_id);
    if v_barber is null then
      -- Defence in depth: an unlinked specialist must see nothing,
      -- never fall through to the unscoped (null = all) queries below.
      raise exception 'SALON_ROLE_REQUIRED' using errcode = '42501';
    end if;
  end if;
  return jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to),
    'scoped_to_own', v_role = 'specialist',
    'by_barber', coalesce((
      select jsonb_agg(x order by x.barber_name)
      from (
        select b.id as barber_id, b.display_name as barber_name,
          coalesce(sum(e.amount_sar) filter
            (where e.status = 'accrued'), 0) as outstanding_sar,
          coalesce(sum(e.amount_sar) filter
            (where e.status = 'paid'), 0) as paid_sar,
          count(e.id) filter (where e.status = 'accrued')
            as outstanding_entries,
          count(e.id) filter (where e.status = 'paid')
            as paid_entries
        from public.barbers b
        left join public.commission_entries e
          on e.salon_id = p_salon_id and e.barber_id = b.id
         and e.status in ('accrued', 'paid')
         and (e.created_at at time zone v_timezone)::date
             between p_from and p_to
        where b.salon_id = p_salon_id
          and (v_barber is null or b.id = v_barber)
        group by b.id, b.display_name
      ) x), '[]'::jsonb),
    'entries', coalesce((
      select jsonb_agg(x order by x.created_at desc)
      from (
        select e.id, e.appointment_id, e.barber_id, e.service_id,
               e.base_amount_sar, e.kind, e.rate_value, e.amount_sar,
               e.status, e.paid_at, e.created_at,
               b.display_name as barber_name,
               a.service_name_ar_snapshot as service_name_ar,
               a.starts_at as appointment_starts_at
        from public.commission_entries e
        join public.appointments a on a.id = e.appointment_id
        left join public.barbers b on b.id = e.barber_id
        where e.salon_id = p_salon_id
          and e.status in ('accrued', 'paid')
          and (v_barber is null or e.barber_id = v_barber)
          and (e.created_at at time zone v_timezone)::date
              between p_from and p_to
        order by e.created_at desc
        limit 1000
      ) x), '[]'::jsonb));
end;
$function$;

create or replace function private.mark_commissions_paid(
  p_salon_id uuid,
  p_entry_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_updated integer;
  v_total numeric;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);
  if p_entry_ids is null or cardinality(p_entry_ids) = 0
     or cardinality(p_entry_ids) > 1000 then
    raise exception 'INVALID_COMMISSION_ENTRIES' using errcode = '22023';
  end if;
  with updated as (
    update public.commission_entries e
    set status = 'paid', paid_at = now(), paid_by = (select auth.uid())
    where e.salon_id = p_salon_id
      and e.id = any (p_entry_ids)
      and e.status = 'accrued'
    returning e.amount_sar
  )
  select count(*), coalesce(sum(amount_sar), 0)
  into v_updated, v_total from updated;
  return jsonb_build_object(
    'paid_entries', v_updated, 'paid_total_sar', v_total);
end;
$function$;

create or replace function private.void_commission_entry(
  p_salon_id uuid,
  p_entry_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);
  if length(trim(coalesce(p_reason, ''))) not between 3 and 500 then
    raise exception 'COMMISSION_VOID_REASON_REQUIRED'
      using errcode = '22023';
  end if;
  update public.commission_entries e
  set status = 'void', void_reason = trim(p_reason),
      voided_by = (select auth.uid()), voided_at = now()
  where e.salon_id = p_salon_id and e.id = p_entry_id
    and e.status = 'accrued';
  if not found then
    raise exception 'COMMISSION_ENTRY_NOT_VOIDABLE'
      using errcode = '22023';
  end if;
  return jsonb_build_object('entry_id', p_entry_id, 'status', 'void');
end;
$function$;

-- ===========================================================================
-- 8. Full salon data export (owner only, free backup) + error log
-- ===========================================================================

create or replace function private.export_salon_data(p_salon_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.require_salon_role(p_salon_id, array['owner']);
  return jsonb_build_object(
    'exported_at', now(),
    -- Bounded so a huge salon cannot OOM/timeout the export; the UI
    -- warns when any section was truncated at 20000 rows.
    'truncated', jsonb_build_object(
      'clients', (select count(*) > 20000 from public.salon_clients c
                  where c.salon_id = p_salon_id),
      'appointments', (select count(*) > 20000
                       from public.appointments a
                       where a.salon_id = p_salon_id),
      'appointment_items', (select count(*) > 20000
                            from public.appointment_items i
                            where i.salon_id = p_salon_id),
      'loyalty_transactions', (select count(*) > 20000
                               from public.loyalty_transactions t
                               where t.salon_id = p_salon_id),
      'reviews', (select count(*) > 20000 from public.salon_reviews r
                  where r.salon_id = p_salon_id),
      'commission_entries', (select count(*) > 20000
                             from public.commission_entries e
                             where e.salon_id = p_salon_id)),
    'format', 'menuun-salon-export-v1',
    'salon', (select to_jsonb(s) - 'created_by'
              from public.salons s where s.id = p_salon_id),
    'members', coalesce((select jsonb_agg(jsonb_build_object(
        'role', m.role, 'barber_id', m.barber_id,
        'is_active', m.is_active, 'created_at', m.created_at))
      from public.salon_members m where m.salon_id = p_salon_id),
      '[]'::jsonb),
    'services', coalesce((select jsonb_agg(to_jsonb(s)
        order by s.sort_order)
      from public.services s where s.salon_id = p_salon_id), '[]'::jsonb),
    'barbers', coalesce((select jsonb_agg(to_jsonb(b)
        order by b.sort_order)
      from public.barbers b where b.salon_id = p_salon_id), '[]'::jsonb),
    'business_hours', coalesce((select jsonb_agg(to_jsonb(h)
        order by h.weekday)
      from public.business_hours h where h.salon_id = p_salon_id),
      '[]'::jsonb),
    'clients', coalesce((select jsonb_agg(to_jsonb(c)
        order by c.created_at)
      from (select * from public.salon_clients c
            where c.salon_id = p_salon_id
            order by c.created_at limit 20000) c),
      '[]'::jsonb),
    'appointments', coalesce((select jsonb_agg(to_jsonb(a)
        order by a.starts_at)
      from (select * from public.appointments a
            where a.salon_id = p_salon_id
            order by a.starts_at limit 20000) a),
      '[]'::jsonb),
    'appointment_items', coalesce((select jsonb_agg(to_jsonb(i))
      from (select * from public.appointment_items i
            where i.salon_id = p_salon_id limit 20000) i),
      '[]'::jsonb),
    'loyalty_settings', (select to_jsonb(s) - 'updated_by'
      from public.salon_loyalty_settings s where s.salon_id = p_salon_id),
    'loyalty_transactions', coalesce((select jsonb_agg(to_jsonb(t)
        order by t.created_at)
      from (select * from public.loyalty_transactions t
            where t.salon_id = p_salon_id
            order by t.created_at limit 20000) t),
      '[]'::jsonb),
    'reviews', coalesce((select jsonb_agg(to_jsonb(r)
        order by r.created_at)
      from (select * from public.salon_reviews r
            where r.salon_id = p_salon_id
            order by r.created_at limit 20000) r),
      '[]'::jsonb),
    'commission_rules', coalesce((select jsonb_agg(to_jsonb(r)
        order by r.created_at)
      from public.commission_rules r where r.salon_id = p_salon_id),
      '[]'::jsonb),
    'commission_entries', coalesce((select jsonb_agg(to_jsonb(e)
        order by e.created_at)
      from (select * from public.commission_entries e
            where e.salon_id = p_salon_id
            order by e.created_at limit 20000) e),
      '[]'::jsonb));
end;
$function$;

create or replace function private.log_app_error(
  p_salon_id uuid,
  p_source text,
  p_code text,
  p_message text,
  p_context jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_id bigint;
  v_context jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'AUTH_REQUIRED' using errcode = '28000';
  end if;
  if p_salon_id is not null
     and not private.is_salon_member(p_salon_id) then
    raise exception 'SALON_ROLE_REQUIRED' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_source, ''))) not between 1 and 80
     or length(coalesce(p_code, '')) > 80
     or length(trim(coalesce(p_message, ''))) not between 1 and 1000
     or length(coalesce(p_context, '{}'::jsonb)::text) > 4000 then
    raise exception 'INVALID_ERROR_LOG_ENTRY' using errcode = '22023';
  end if;
  -- Flood guard: one actor cannot fill the log (or use it as storage).
  if (select count(*) from private.app_error_log e
      where e.actor_user_id = (select auth.uid())
        and e.created_at > now() - interval '1 hour') >= 30 then
    raise exception 'ERROR_LOG_RATE_LIMITED' using errcode = '54000';
  end if;
  -- Strip sensitive context keys server-side (defence in depth below
  -- the client's own scrubbing): tokens/phones/secrets never persist.
  select coalesce(jsonb_object_agg(kv.key, kv.value), '{}'::jsonb)
  into v_context
  from jsonb_each(coalesce(p_context, '{}'::jsonb)) kv
  where kv.key !~* '(token|phone|secret|password|authorization|cookie|otp)';
  if v_context ? 'path' then
    v_context := jsonb_set(v_context, '{path}', to_jsonb(
      regexp_replace(v_context ->> 'path',
        '/(booking|review)/[^/]+', '/\1/[token]', 'g')));
  end if;
  insert into private.app_error_log
    (salon_id, source, code, message, context, actor_user_id)
  values (p_salon_id, trim(p_source), nullif(trim(coalesce(p_code, '')), ''),
          left(trim(p_message), 1000), v_context,
          (select auth.uid()))
  returning id into v_id;
  -- 90-day retention, pruned opportunistically for this salon scope.
  delete from private.app_error_log e
  where e.salon_id is not distinct from p_salon_id
    and e.created_at < now() - interval '90 days';
  return jsonb_build_object('error_id', v_id);
end;
$function$;

create or replace function private.list_app_errors(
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
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);
  return jsonb_build_object('errors', coalesce((
    select jsonb_agg(x order by x.created_at desc)
    from (
      select e.id, e.source, e.code, e.message, e.context, e.created_at
      from private.app_error_log e
      where e.salon_id = p_salon_id
      order by e.created_at desc
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) x), '[]'::jsonb));
end;
$function$;

-- ===========================================================================
-- 9. Public wrappers + grants (private impls stay definer-only)
-- ===========================================================================

create or replace function public.get_loyalty_settings(p_salon_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.get_loyalty_settings(p_salon_id);
$wrapper$;

revoke all on function private.get_loyalty_settings(uuid) from public, anon;
grant execute on function private.get_loyalty_settings(uuid) to authenticated;
revoke all on function public.get_loyalty_settings(uuid) from public, anon;
grant execute on function public.get_loyalty_settings(uuid) to authenticated;

create or replace function public.upsert_loyalty_settings(p_salon_id uuid, p_enabled boolean, p_points_per_visit integer, p_points_per_sar numeric, p_redemption_min_points integer, p_expiry_days integer default null, p_reward_label_ar text default null, p_reward_label_en text default null)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.upsert_loyalty_settings(p_salon_id, p_enabled, p_points_per_visit, p_points_per_sar, p_redemption_min_points, p_expiry_days, p_reward_label_ar, p_reward_label_en);
$wrapper$;

revoke all on function private.upsert_loyalty_settings(uuid, boolean, integer, numeric, integer, integer, text, text) from public, anon;
grant execute on function private.upsert_loyalty_settings(uuid, boolean, integer, numeric, integer, integer, text, text) to authenticated;
revoke all on function public.upsert_loyalty_settings(uuid, boolean, integer, numeric, integer, integer, text, text) from public, anon;
grant execute on function public.upsert_loyalty_settings(uuid, boolean, integer, numeric, integer, integer, text, text) to authenticated;

create or replace function public.get_client_loyalty(p_salon_id uuid, p_client_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.get_client_loyalty(p_salon_id, p_client_id);
$wrapper$;

revoke all on function private.get_client_loyalty(uuid, uuid) from public, anon;
grant execute on function private.get_client_loyalty(uuid, uuid) to authenticated;
revoke all on function public.get_client_loyalty(uuid, uuid) from public, anon;
grant execute on function public.get_client_loyalty(uuid, uuid) to authenticated;

create or replace function public.redeem_loyalty_points(p_salon_id uuid, p_client_id uuid, p_points integer, p_note text default null, p_idempotency_key uuid default null)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.redeem_loyalty_points(p_salon_id, p_client_id, p_points, p_note, p_idempotency_key);
$wrapper$;

revoke all on function private.redeem_loyalty_points(uuid, uuid, integer, text, uuid) from public, anon;
grant execute on function private.redeem_loyalty_points(uuid, uuid, integer, text, uuid) to authenticated;
revoke all on function public.redeem_loyalty_points(uuid, uuid, integer, text, uuid) from public, anon;
grant execute on function public.redeem_loyalty_points(uuid, uuid, integer, text, uuid) to authenticated;

create or replace function public.adjust_loyalty_points(p_salon_id uuid, p_client_id uuid, p_delta integer, p_reason text, p_idempotency_key uuid default null)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.adjust_loyalty_points(p_salon_id, p_client_id, p_delta, p_reason, p_idempotency_key);
$wrapper$;

revoke all on function private.adjust_loyalty_points(uuid, uuid, integer, text, uuid) from public, anon;
grant execute on function private.adjust_loyalty_points(uuid, uuid, integer, text, uuid) to authenticated;
revoke all on function public.adjust_loyalty_points(uuid, uuid, integer, text, uuid) from public, anon;
grant execute on function public.adjust_loyalty_points(uuid, uuid, integer, text, uuid) to authenticated;

create or replace function public.expire_loyalty_points(p_salon_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.expire_loyalty_points(p_salon_id);
$wrapper$;

revoke all on function private.expire_loyalty_points(uuid) from public, anon;
grant execute on function private.expire_loyalty_points(uuid) to authenticated;
revoke all on function public.expire_loyalty_points(uuid) from public, anon;
grant execute on function public.expire_loyalty_points(uuid) to authenticated;

create or replace function public.issue_review_link(p_salon_id uuid, p_appointment_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.issue_review_link(p_salon_id, p_appointment_id);
$wrapper$;

revoke all on function private.issue_review_link(uuid, uuid) from public, anon;
grant execute on function private.issue_review_link(uuid, uuid) to authenticated;
revoke all on function public.issue_review_link(uuid, uuid) from public, anon;
grant execute on function public.issue_review_link(uuid, uuid) to authenticated;

create or replace function public.submit_review(p_token text, p_rating integer, p_comment text default null, p_display_name text default null)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.submit_review(p_token, p_rating, p_comment, p_display_name);
$wrapper$;

revoke all on function private.submit_review(text, integer, text, text) from public;
grant execute on function private.submit_review(text, integer, text, text) to anon, authenticated;
revoke all on function public.submit_review(text, integer, text, text) from public;
grant execute on function public.submit_review(text, integer, text, text) to anon, authenticated;

create or replace function public.get_public_salon_reviews(p_slug text, p_limit integer default 20, p_offset integer default 0)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.get_public_salon_reviews(p_slug, p_limit, p_offset);
$wrapper$;

revoke all on function private.get_public_salon_reviews(text, integer, integer) from public;
grant execute on function private.get_public_salon_reviews(text, integer, integer) to anon, authenticated;
revoke all on function public.get_public_salon_reviews(text, integer, integer) from public;
grant execute on function public.get_public_salon_reviews(text, integer, integer) to anon, authenticated;

create or replace function public.list_salon_reviews(p_salon_id uuid, p_status text default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.list_salon_reviews(p_salon_id, p_status, p_limit, p_offset);
$wrapper$;

revoke all on function private.list_salon_reviews(uuid, text, integer, integer) from public, anon;
grant execute on function private.list_salon_reviews(uuid, text, integer, integer) to authenticated;
revoke all on function public.list_salon_reviews(uuid, text, integer, integer) from public, anon;
grant execute on function public.list_salon_reviews(uuid, text, integer, integer) to authenticated;

create or replace function public.set_review_visibility(p_salon_id uuid, p_review_id uuid, p_hidden boolean, p_reason text default null)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.set_review_visibility(p_salon_id, p_review_id, p_hidden, p_reason);
$wrapper$;

revoke all on function private.set_review_visibility(uuid, uuid, boolean, text) from public, anon;
grant execute on function private.set_review_visibility(uuid, uuid, boolean, text) to authenticated;
revoke all on function public.set_review_visibility(uuid, uuid, boolean, text) from public, anon;
grant execute on function public.set_review_visibility(uuid, uuid, boolean, text) to authenticated;

create or replace function public.reply_to_review(p_salon_id uuid, p_review_id uuid, p_reply text)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.reply_to_review(p_salon_id, p_review_id, p_reply);
$wrapper$;

revoke all on function private.reply_to_review(uuid, uuid, text) from public, anon;
grant execute on function private.reply_to_review(uuid, uuid, text) to authenticated;
revoke all on function public.reply_to_review(uuid, uuid, text) from public, anon;
grant execute on function public.reply_to_review(uuid, uuid, text) to authenticated;

create or replace function public.get_salon_report(p_salon_id uuid, p_from date, p_to date)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.get_salon_report(p_salon_id, p_from, p_to);
$wrapper$;

revoke all on function private.get_salon_report(uuid, date, date) from public, anon;
grant execute on function private.get_salon_report(uuid, date, date) to authenticated;
revoke all on function public.get_salon_report(uuid, date, date) from public, anon;
grant execute on function public.get_salon_report(uuid, date, date) to authenticated;

create or replace function public.export_appointments_rows(p_salon_id uuid, p_from date, p_to date)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.export_appointments_rows(p_salon_id, p_from, p_to);
$wrapper$;

revoke all on function private.export_appointments_rows(uuid, date, date) from public, anon;
grant execute on function private.export_appointments_rows(uuid, date, date) to authenticated;
revoke all on function public.export_appointments_rows(uuid, date, date) from public, anon;
grant execute on function public.export_appointments_rows(uuid, date, date) to authenticated;

create or replace function public.upsert_commission_rule(p_salon_id uuid, p_barber_id uuid, p_service_id uuid, p_kind text, p_value numeric)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.upsert_commission_rule(p_salon_id, p_barber_id, p_service_id, p_kind, p_value);
$wrapper$;

revoke all on function private.upsert_commission_rule(uuid, uuid, uuid, text, numeric) from public, anon;
grant execute on function private.upsert_commission_rule(uuid, uuid, uuid, text, numeric) to authenticated;
revoke all on function public.upsert_commission_rule(uuid, uuid, uuid, text, numeric) from public, anon;
grant execute on function public.upsert_commission_rule(uuid, uuid, uuid, text, numeric) to authenticated;

create or replace function public.deactivate_commission_rule(p_salon_id uuid, p_rule_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.deactivate_commission_rule(p_salon_id, p_rule_id);
$wrapper$;

revoke all on function private.deactivate_commission_rule(uuid, uuid) from public, anon;
grant execute on function private.deactivate_commission_rule(uuid, uuid) to authenticated;
revoke all on function public.deactivate_commission_rule(uuid, uuid) from public, anon;
grant execute on function public.deactivate_commission_rule(uuid, uuid) to authenticated;

create or replace function public.list_commission_rules(p_salon_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.list_commission_rules(p_salon_id);
$wrapper$;

revoke all on function private.list_commission_rules(uuid) from public, anon;
grant execute on function private.list_commission_rules(uuid) to authenticated;
revoke all on function public.list_commission_rules(uuid) from public, anon;
grant execute on function public.list_commission_rules(uuid) to authenticated;

create or replace function public.get_commission_report(p_salon_id uuid, p_from date, p_to date, p_barber_id uuid default null)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.get_commission_report(p_salon_id, p_from, p_to, p_barber_id);
$wrapper$;

revoke all on function private.get_commission_report(uuid, date, date, uuid) from public, anon;
grant execute on function private.get_commission_report(uuid, date, date, uuid) to authenticated;
revoke all on function public.get_commission_report(uuid, date, date, uuid) from public, anon;
grant execute on function public.get_commission_report(uuid, date, date, uuid) to authenticated;

create or replace function public.mark_commissions_paid(p_salon_id uuid, p_entry_ids uuid[])
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.mark_commissions_paid(p_salon_id, p_entry_ids);
$wrapper$;

revoke all on function private.mark_commissions_paid(uuid, uuid[]) from public, anon;
grant execute on function private.mark_commissions_paid(uuid, uuid[]) to authenticated;
revoke all on function public.mark_commissions_paid(uuid, uuid[]) from public, anon;
grant execute on function public.mark_commissions_paid(uuid, uuid[]) to authenticated;

create or replace function public.void_commission_entry(p_salon_id uuid, p_entry_id uuid, p_reason text)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.void_commission_entry(p_salon_id, p_entry_id, p_reason);
$wrapper$;

revoke all on function private.void_commission_entry(uuid, uuid, text) from public, anon;
grant execute on function private.void_commission_entry(uuid, uuid, text) to authenticated;
revoke all on function public.void_commission_entry(uuid, uuid, text) from public, anon;
grant execute on function public.void_commission_entry(uuid, uuid, text) to authenticated;

create or replace function public.export_salon_data(p_salon_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.export_salon_data(p_salon_id);
$wrapper$;

revoke all on function private.export_salon_data(uuid) from public, anon;
grant execute on function private.export_salon_data(uuid) to authenticated;
revoke all on function public.export_salon_data(uuid) from public, anon;
grant execute on function public.export_salon_data(uuid) to authenticated;

create or replace function public.log_app_error(p_salon_id uuid, p_source text, p_code text, p_message text, p_context jsonb default '{}'::jsonb)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.log_app_error(p_salon_id, p_source, p_code, p_message, p_context);
$wrapper$;

revoke all on function private.log_app_error(uuid, text, text, text, jsonb) from public, anon;
grant execute on function private.log_app_error(uuid, text, text, text, jsonb) to authenticated;
revoke all on function public.log_app_error(uuid, text, text, text, jsonb) from public, anon;
grant execute on function public.log_app_error(uuid, text, text, text, jsonb) to authenticated;

create or replace function public.list_app_errors(p_salon_id uuid, p_limit integer default 50)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.list_app_errors(p_salon_id, p_limit);
$wrapper$;

revoke all on function private.list_app_errors(uuid, integer) from public, anon;
grant execute on function private.list_app_errors(uuid, integer) to authenticated;
revoke all on function public.list_app_errors(uuid, integer) from public, anon;
grant execute on function public.list_app_errors(uuid, integer) to authenticated;


commit;
