-- Menuun Sites / Batch 3 — full appointment management (2027-01-01)
--
-- Apply ONLY to the salons Supabase project ref kphypflbkbcvgcaupxxm.
-- Verify the project ref in the dashboard URL before running. NEVER apply
-- this to any other project (in particular not the restaurants project
-- Menu_V3, ref ublxptcqefujkbeepylc). The coordinator prepares the
-- copy-paste version with its ref-verification header; this file is the
-- canonical migration.
--
-- Contents:
--  1. Appointment lifecycle completion: booking_code, internal_note,
--     cancellation_reason/cancelled_at/cancelled_by, archived_at,
--     buffer_minutes_snapshot + trigger-maintained blocked_until, and the overlap
--     exclusion constraint widened to [starts_at, blocked_until) so a
--     service's preparation buffer really blocks the specialist.
--     Statuses stay pending/confirmed/completed/cancelled/no_show plus the
--     legacy reschedule_requested (existing rows/UI); transitions are
--     enforced by the guard trigger, cancellation now requires a reason
--     (lazy pending-expiry writes 'expired_unconfirmed'), terminal rows
--     may be archived, never deleted.
--  2. appointment_events becomes a full audit log: event_kind
--     (created/status_changed/rescheduled/reassigned/note_updated/
--     archived/unarchived), metadata jsonb (old/new times and barber),
--     actor_user_id + reason. list_appointment_events exposes it scoped
--     by role with an actor label (never an email).
--  3. Specialist scheduling: barber_weekly_hours (per-weekday hours; a
--     barber with NO rows falls back to salon business_hours, a barber
--     WITH rows is off on missing weekdays), barber_time_off (dated
--     leave/exceptions), services.buffer_minutes, and the existing
--     barber_services link. Public slots + public booking + manual
--     booking + reschedule all check the same private.barber_available().
--  4. Protected client records: salon_clients linked from appointments
--     (auto-created/linked by normalized phone on every booking path,
--     backfilled for existing rows), preference/sensitivity notes only
--     with recorded consent, RPC-only access (no direct table grants):
--     owner/manager/receptionist see the salon's clients, a specialist
--     only clients of their own appointments and with a masked phone in
--     lists. Export (owner/manager) and anonymize-on-request
--     (owner/manager) RPCs; anonymizing scrubs the client row, the
--     linked appointments' name/phone and notification payloads while
--     keeping dates/status/amounts for the salon's records.
--  5. Multi-service appointments: appointment_items with per-item
--     service/barber, sequence, start/end and name/price/duration/buffer
--     snapshots. One specialist per appointment, items sequential
--     (item i starts after item i-1 ends + its buffer); the header row
--     keeps first-service id, total price, span duration and the
--     exclusion constraint, so every existing reader keeps working.
--     Multi-barber sequences are NOT supported yet: they need item-level
--     exclusion plus a header-predicate change (documented, not faked).
--  6. Server-side list contract: list_appointments with date range,
--     status set, barber, free-text search (name / phone digits /
--     booking code), archived opt-in, keyset pagination (cursor =
--     starts_at+id, asc/desc) and total_count — replacing silent caps.
--     Plus get_appointment_detail (items + events + client + payment
--     when the role may see it).
--  7. Write RPCs (all role-checked, conflict = APPOINTMENT_CONFLICT):
--     set_appointment_status, reschedule_appointment (atomic, exclusion
--     constraint is the final arbiter), assign_appointment_barber,
--     set_appointment_internal_note, create_manual_appointment
--     (reception; multi-service; same conflict constraint),
--     archive_appointment / archive_finished_appointments,
--     request_salon_appointment_multi + get_public_booking_slots_multi
--     (public, flood-limited like single booking), schedule RPCs and
--     client RPCs. Manual payment collection (batch 2 RPCs) is untouched.
--
-- DEPLOY ORDER (do not reorder): 1) deploy the batch-3 code first,
-- 2) apply this migration immediately afterwards (minutes, not days).
-- Why code first: this migration tightens rules the OLD code violates —
-- cancelling without a reason is rejected by the guard trigger — so old
-- code running after the migration would fail on cancel. The batch-3
-- code must tolerate the pre-migration schema briefly and honestly
-- (new RPCs missing => visible "not activated yet" / legacy fallback for
-- list + status), exactly like batch 2. Everything else here is
-- additive/back-compatible: buffer defaults to 0 (exclusion unchanged
-- for existing rows), no weekly-hours rows => business-hours fallback,
-- existing appointment columns/grants keep working.
--
-- This migration is re-runnable (idempotent): columns/tables/indexes use
-- IF NOT EXISTS, constraints/policies/triggers are dropped if they exist
-- and recreated, backfills only touch unlinked/unfilled rows, functions
-- use CREATE OR REPLACE (explicit DROP where a return type could change
-- on re-run is unnecessary: signatures here are new or unchanged).
-- Every text value returned from auth.users / varchar columns is cast
-- ::text explicitly (batch-2 list_salon_members lesson).

begin;

-- ---------------------------------------------------------------------------
-- 1. Services: preparation buffer
-- ---------------------------------------------------------------------------
alter table public.services
  add column if not exists buffer_minutes integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.services'::regclass
      and conname = 'services_buffer_minutes_check'
  ) then
    alter table public.services
      add constraint services_buffer_minutes_check
      check (buffer_minutes between 0 and 120);
  end if;
end $$;
-- services already has table-wide select (anon+authenticated) and
-- manager-only write RLS; buffer_minutes rides along intentionally
-- (the public page may show "please arrive early" style hints later).

-- ---------------------------------------------------------------------------
-- 2. Clients (protected records; RPC-only, see section 9)
-- ---------------------------------------------------------------------------
create table if not exists public.salon_clients (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons (id) on delete cascade,
  display_name text not null check (length(trim(display_name)) between 2 and 120),
  -- Canonical phone (private.normalize_phone form). Null after anonymize.
  phone_normalized text check (phone_normalized is null or length(phone_normalized) between 9 and 15),
  preference_notes text check (length(preference_notes) <= 2000),
  sensitivity_notes text check (length(sensitivity_notes) <= 2000),
  -- Consent is recorded before any preference/sensitivity note is stored.
  notes_consent_at timestamptz,
  notes_consent_by uuid references auth.users (id) on delete set null,
  notes_consent_source text check (length(notes_consent_source) <= 120),
  archived_at timestamptz,
  anonymized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (salon_id, id),
  check (
    (preference_notes is null and sensitivity_notes is null)
    or notes_consent_at is not null
  )
);

-- One live client record per phone per salon. Anonymized rows keep no
-- phone, so a returning client after deletion starts a fresh record.
create unique index if not exists salon_clients_salon_phone_unique_idx
  on public.salon_clients (salon_id, phone_normalized)
  where phone_normalized is not null and anonymized_at is null;
create index if not exists salon_clients_salon_name_idx
  on public.salon_clients (salon_id, display_name, id);

alter table public.salon_clients enable row level security;
-- No policies and no grants: the table is unreachable through the API.
-- Every read/write goes through the role-checked RPCs in section 9, so
-- phone masking and specialist scoping cannot be bypassed by a direct
-- select. (RLS with no policy denies authenticated/anon entirely.)
revoke all on table public.salon_clients from public, anon, authenticated;

drop trigger if exists salon_clients_set_updated_at on public.salon_clients;
create trigger salon_clients_set_updated_at
  before update on public.salon_clients
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. Appointments: lifecycle columns
-- ---------------------------------------------------------------------------
alter table public.appointments
  add column if not exists booking_code text,
  add column if not exists client_id uuid,
  add column if not exists internal_note text
    check (length(internal_note) <= 2000),
  add column if not exists cancellation_reason text
    check (length(cancellation_reason) <= 500),
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid
    references auth.users (id) on delete set null,
  add column if not exists archived_at timestamptz,
  add column if not exists buffer_minutes_snapshot integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.appointments'::regclass
      and conname = 'appointments_buffer_snapshot_check'
  ) then
    alter table public.appointments
      add constraint appointments_buffer_snapshot_check
      check (buffer_minutes_snapshot between 0 and 240);
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.appointments'::regclass
      and conname = 'appointments_client_fk'
  ) then
    -- Composite FK pins the client to the same salon. RESTRICT: client
    -- rows are anonymized, never deleted, so history stays linked.
    alter table public.appointments
      add constraint appointments_client_fk
      foreign key (salon_id, client_id)
      references public.salon_clients (salon_id, id) on delete restrict;
  end if;
end $$;

-- Blocked-until = service end + buffer. A generated column cannot
-- express this (timestamptz + interval is not immutable), so a trigger
-- maintains it on every insert and on ends_at/buffer updates; no API
-- role has an update grant on it. The exclusion constraint below and
-- every availability check use it.
alter table public.appointments
  add column if not exists blocked_until timestamptz;

create or replace function private.maintain_blocked_until()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  new.blocked_until := new.ends_at
    + pg_catalog.make_interval(mins => new.buffer_minutes_snapshot);
  return new;
end;
$function$;
revoke all on function private.maintain_blocked_until()
  from public, anon, authenticated;

drop trigger if exists appointments_maintain_blocked_until
  on public.appointments;
create trigger appointments_maintain_blocked_until
  before insert or update of ends_at, buffer_minutes_snapshot
  on public.appointments
  for each row execute function private.maintain_blocked_until();

update public.appointments
set blocked_until = ends_at
  + pg_catalog.make_interval(mins => buffer_minutes_snapshot)
where blocked_until is distinct from
  ends_at + pg_catalog.make_interval(mins => buffer_minutes_snapshot);

alter table public.appointments
  alter column blocked_until set not null;

-- Header duration is the whole span now (multi-service), so widen its
-- check from the single-service 480 cap.
alter table public.appointments
  drop constraint if exists appointments_duration_minutes_snapshot_check;
alter table public.appointments
  add constraint appointments_duration_minutes_snapshot_check
  check (duration_minutes_snapshot between 5 and 720);

-- Widen source for reception-created bookings; keep legacy values.
alter table public.appointments
  drop constraint if exists appointments_source_check;
alter table public.appointments
  add constraint appointments_source_check
  check (source in ('public_web', 'owner_manual', 'reception_manual', 'phone', 'walk_in'));

-- Status set is unchanged (reschedule_requested kept for existing rows);
-- re-asserted here so the contract is visible in one place.
alter table public.appointments
  drop constraint if exists appointments_status_check;
alter table public.appointments
  add constraint appointments_status_check
  check (status in ('pending', 'confirmed', 'reschedule_requested',
                    'completed', 'cancelled', 'no_show'));

-- Backfill booking codes for existing rows (deterministic from the id,
-- so a re-run fills nothing twice), then enforce per-salon uniqueness.
update public.appointments
set booking_code = 'M-' || upper(substr(md5(id::text), 1, 8))
where booking_code is null;

create unique index if not exists appointments_salon_booking_code_unique_idx
  on public.appointments (salon_id, booking_code)
  where booking_code is not null;
create index if not exists appointments_salon_client_idx
  on public.appointments (salon_id, client_id, starts_at desc);
create index if not exists appointments_list_idx
  on public.appointments (salon_id, starts_at, id)
  where archived_at is null;

-- Overlap exclusion now spans the buffer. Existing rows have buffer 0,
-- so recreating the constraint cannot fail on current data; a future
-- re-run recreates the identical constraint.
alter table public.appointments
  drop constraint if exists appointments_no_active_overlap;
alter table public.appointments
  add constraint appointments_no_active_overlap
  exclude using gist (
    salon_id with =,
    barber_id with =,
    tstzrange(starts_at, blocked_until, '[)') with &&
  )
  where (status in ('pending', 'confirmed', 'reschedule_requested')
         and barber_id is not null);

-- Column grants: new operational columns are readable by members (RLS
-- still scopes rows by role); writes stay RPC/guard mediated (see the
-- revokes below). booking_code/client_id/archived_at/cancelled_* are
-- never directly writable.
grant select (
  booking_code, client_id, internal_note, cancellation_reason,
  cancelled_at, archived_at, buffer_minutes_snapshot, blocked_until
) on public.appointments to authenticated;
-- customer_phone leaves the direct API entirely (security review):
-- column grants cannot be role-split, so a specialist could read the
-- full phone of their own appointments and defeat list masking.
-- Phones are served only by the role-checked RPCs (masked for
-- specialists). Direct lifecycle writes also end: status/time/barber/
-- cancellation_reason/customer_note changes go through the RPCs so
-- availability (time off, weekly hours, offers-service), no-show
-- timing and audit rules cannot be bypassed by a table update.
-- internal_note stays directly writable (RLS-scoped, event-logged).
revoke select (customer_phone) on public.appointments from authenticated;
revoke update (status, customer_note, starts_at, ends_at, barber_id,
               cancellation_reason)
  on public.appointments from authenticated;
grant update (internal_note) on public.appointments to authenticated;
revoke insert, delete on public.appointments from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Appointment items (multi-service, sequential, one specialist)
-- ---------------------------------------------------------------------------
create table if not exists public.appointment_items (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons (id) on delete cascade,
  appointment_id uuid not null,
  service_id uuid not null,
  barber_id uuid,
  sort_order integer not null check (sort_order between 0 and 19),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  service_name_ar_snapshot text not null,
  service_name_en_snapshot text not null default '',
  price_sar_snapshot numeric(10, 2) not null check (price_sar_snapshot >= 0),
  duration_minutes_snapshot integer not null
    check (duration_minutes_snapshot between 5 and 480),
  buffer_minutes_snapshot integer not null default 0
    check (buffer_minutes_snapshot between 0 and 120),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  unique (appointment_id, sort_order),
  foreign key (salon_id, appointment_id)
    references public.appointments (salon_id, id) on delete cascade,
  foreign key (salon_id, service_id)
    references public.services (salon_id, id) on delete restrict,
  foreign key (salon_id, barber_id)
    references public.barbers (salon_id, id) on delete restrict
);
create index if not exists appointment_items_appointment_idx
  on public.appointment_items (salon_id, appointment_id, sort_order);

alter table public.appointment_items enable row level security;
revoke all on table public.appointment_items from public, anon, authenticated;
-- Read follows appointment scoping; writes are RPC/trigger only.
grant select on public.appointment_items to authenticated;
drop policy if exists appointment_items_read_by_role on public.appointment_items;
create policy appointment_items_read_by_role
  on public.appointment_items for select to authenticated
  using (
    private.salon_role(salon_id) in ('owner', 'manager', 'receptionist')
    or (
      private.salon_role(salon_id) = 'specialist'
      and barber_id is not null
      and barber_id = private.salon_member_barber_id(salon_id)
    )
  );

-- Backfill one item per existing appointment from its header snapshots.
insert into public.appointment_items (
  salon_id, appointment_id, service_id, barber_id, sort_order,
  starts_at, ends_at, service_name_ar_snapshot, service_name_en_snapshot,
  price_sar_snapshot, duration_minutes_snapshot, buffer_minutes_snapshot
)
select a.salon_id, a.id, a.service_id, a.barber_id, 0,
       a.starts_at, a.ends_at, a.service_name_ar_snapshot,
       a.service_name_en_snapshot, a.price_sar_snapshot,
       a.duration_minutes_snapshot, a.buffer_minutes_snapshot
from public.appointments a
where not exists (
  select 1 from public.appointment_items i where i.appointment_id = a.id
);

-- ---------------------------------------------------------------------------
-- 5. Specialist weekly hours + dated time off
-- ---------------------------------------------------------------------------
create table if not exists public.barber_weekly_hours (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons (id) on delete cascade,
  barber_id uuid not null,
  weekday smallint not null check (weekday between 0 and 6),
  opens_at time,
  closes_at time,
  is_off boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (salon_id, barber_id, weekday),
  foreign key (salon_id, barber_id)
    references public.barbers (salon_id, id) on delete cascade,
  check (
    (is_off and opens_at is null and closes_at is null)
    or (not is_off and opens_at is not null and closes_at is not null
        and closes_at > opens_at)
  )
);

create table if not exists public.barber_time_off (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons (id) on delete cascade,
  barber_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text check (length(reason) <= 300),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  foreign key (salon_id, barber_id)
    references public.barbers (salon_id, id) on delete cascade
);
create index if not exists barber_time_off_barber_range_idx
  on public.barber_time_off (salon_id, barber_id, starts_at, ends_at);

alter table public.barber_weekly_hours enable row level security;
alter table public.barber_time_off enable row level security;
revoke all on table public.barber_weekly_hours from public, anon;
revoke all on table public.barber_time_off from public, anon;
grant select
  on public.barber_weekly_hours, public.barber_time_off to authenticated;
revoke insert, update, delete
  on public.barber_weekly_hours, public.barber_time_off
  from public, anon, authenticated;

-- Schedule reads: front-desk roles see everyone; a specialist sees only
-- their own rows. Writes go through the RPCs in section 10 only: no
-- write grants and no write policies, so direct API writes are denied.
drop policy if exists barber_weekly_hours_read_by_role on public.barber_weekly_hours;
create policy barber_weekly_hours_read_by_role
  on public.barber_weekly_hours for select to authenticated
  using (
    private.salon_role(salon_id) in ('owner', 'manager', 'receptionist')
    or (
      private.salon_role(salon_id) = 'specialist'
      and barber_id = private.salon_member_barber_id(salon_id)
    )
  );
drop policy if exists barber_time_off_read_by_role on public.barber_time_off;
create policy barber_time_off_read_by_role
  on public.barber_time_off for select to authenticated
  using (
    private.salon_role(salon_id) in ('owner', 'manager', 'receptionist')
    or (
      private.salon_role(salon_id) = 'specialist'
      and barber_id = private.salon_member_barber_id(salon_id)
    )
  );

drop trigger if exists barber_weekly_hours_set_updated_at
  on public.barber_weekly_hours;
create trigger barber_weekly_hours_set_updated_at
  before update on public.barber_weekly_hours
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 6. Appointment events: full audit log columns
-- ---------------------------------------------------------------------------
alter table public.appointment_events
  add column if not exists event_kind text not null default 'status_changed',
  add column if not exists metadata jsonb not null default '{}'::jsonb;

alter table public.appointment_events
  drop constraint if exists appointment_events_event_kind_check;
alter table public.appointment_events
  add constraint appointment_events_event_kind_check
  check (event_kind in ('created', 'status_changed', 'rescheduled',
                        'reassigned', 'note_updated', 'archived',
                        'unarchived'));
alter table public.appointment_events
  drop constraint if exists appointment_events_to_status_check;
alter table public.appointment_events
  add constraint appointment_events_to_status_check
  check (to_status in ('pending', 'confirmed', 'reschedule_requested',
                       'completed', 'cancelled', 'no_show'));

update public.appointment_events
set event_kind = 'created'
where from_status is null and event_kind = 'status_changed';

grant select (event_kind, metadata)
  on public.appointment_events to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Shared helpers, guard + audit triggers, client linking
-- ---------------------------------------------------------------------------

-- Masked phone for lists: keep country prefix hint + last 2 digits.
create or replace function private.mask_phone(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_phone is null or length(p_phone) < 5 then '•••'
    else left(p_phone, 3) || '•••••' || right(p_phone, 2)
  end;
$function$;
revoke all on function private.mask_phone(text) from public, anon, authenticated;

-- Role gate used by every batch-3 RPC. Returns the caller's role.
create or replace function private.require_salon_role(
  p_salon_id uuid,
  p_roles text[]
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text;
begin
  if (select auth.uid()) is null then
    raise exception 'AUTH_REQUIRED' using errcode = '28000';
  end if;
  v_role := private.salon_role(p_salon_id);
  if v_role is null or not (v_role = any (p_roles)) then
    raise exception 'SALON_ROLE_REQUIRED' using errcode = '42501';
  end if;
  return v_role;
end;
$function$;
revoke all on function private.require_salon_role(uuid, text[])
  from public, anon, authenticated;

-- The one availability rule every booking path shares. The blocked span
-- [p_starts_at, p_blocked_until) must fit inside salon business hours
-- AND the specialist's weekly hours (when they have any rows; missing
-- weekday = off), must not overlap dated time off, and must not overlap
-- another active appointment's blocked span. The exclusion constraint
-- remains the final arbiter under concurrency; this check exists for
-- friendly errors and slot generation. p_allow_outside_hours skips only
-- the hours checks (front-desk override for walk-ins), never overlaps.
create or replace function private.barber_available(
  p_salon_id uuid,
  p_barber_id uuid,
  p_starts_at timestamptz,
  p_blocked_until timestamptz,
  p_exclude_appointment_id uuid default null,
  p_allow_outside_hours boolean default false
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_timezone text;
  v_start_local timestamp;
  v_end_local timestamp;
  v_weekday smallint;
begin
  if p_barber_id is null then
    return true; -- unassigned appointments block nobody
  end if;

  if exists (
    select 1 from public.barber_time_off t
    where t.salon_id = p_salon_id
      and t.barber_id = p_barber_id
      and tstzrange(t.starts_at, t.ends_at, '[)')
          && tstzrange(p_starts_at, p_blocked_until, '[)')
  ) then
    return false;
  end if;

  if exists (
    select 1 from public.appointments a
    where a.salon_id = p_salon_id
      and a.barber_id = p_barber_id
      and a.status in ('pending', 'confirmed', 'reschedule_requested')
      and (p_exclude_appointment_id is null
           or a.id <> p_exclude_appointment_id)
      and tstzrange(a.starts_at, a.blocked_until, '[)')
          && tstzrange(p_starts_at, p_blocked_until, '[)')
  ) then
    return false;
  end if;

  if p_allow_outside_hours then
    return true;
  end if;

  select s.timezone into v_timezone
  from public.salons s where s.id = p_salon_id;
  if v_timezone is null then
    return false;
  end if;
  v_start_local := p_starts_at at time zone v_timezone;
  v_end_local := p_blocked_until at time zone v_timezone;
  if v_start_local::date <> v_end_local::date then
    return false;
  end if;
  v_weekday := extract(dow from v_start_local)::smallint;

  if not exists (
    select 1 from public.business_hours h
    where h.salon_id = p_salon_id
      and h.weekday = v_weekday
      and not h.is_closed
      and h.opens_at is not null and h.closes_at is not null
      and v_start_local::time >= h.opens_at
      and v_end_local::time <= h.closes_at
  ) then
    return false;
  end if;

  -- Weekly hours: no rows at all => business-hours fallback (existing
  -- salons keep working untouched). Any rows => that weekday must have
  -- an open row covering the span.
  if exists (
    select 1 from public.barber_weekly_hours w
    where w.salon_id = p_salon_id and w.barber_id = p_barber_id
  ) and not exists (
    select 1 from public.barber_weekly_hours w
    where w.salon_id = p_salon_id
      and w.barber_id = p_barber_id
      and w.weekday = v_weekday
      and not w.is_off
      and w.opens_at is not null and w.closes_at is not null
      and v_start_local::time >= w.opens_at
      and v_end_local::time <= w.closes_at
  ) then
    return false;
  end if;

  return true;
end;
$function$;
revoke all on function private.barber_available(uuid, uuid, timestamptz, timestamptz, uuid, boolean)
  from public, anon, authenticated;

-- Does the barber offer every service? Legacy rule preserved: when the
-- salon has no barber_services mapping at all, everyone offers
-- everything; once a mapping exists it is authoritative.
create or replace function private.barber_offers_services(
  p_salon_id uuid,
  p_barber_id uuid,
  p_service_ids uuid[]
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select p_barber_id is null
    or not exists (
      select 1 from public.barber_services bs where bs.salon_id = p_salon_id
    )
    or not exists (
      select 1 from pg_catalog.unnest(p_service_ids) as wanted(service_id)
      where not exists (
        select 1 from public.barber_services bs
        where bs.salon_id = p_salon_id
          and bs.barber_id = p_barber_id
          and bs.service_id = wanted.service_id
      )
    );
$function$;
revoke all on function private.barber_offers_services(uuid, uuid, uuid[])
  from public, anon, authenticated;

-- Before insert: fill booking_code, link/create the client record by
-- normalized phone. Runs for public, manual and any future path, so no
-- booking can exist without a client link. An archived client who books
-- again is unarchived; the stored name is refreshed to the latest one.
create or replace function private.prepare_appointment_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_phone text := private.normalize_phone(new.customer_phone);
  v_client_id uuid;
begin
  if new.booking_code is null then
    new.booking_code :=
      'M-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  end if;

  if new.client_id is null and length(v_phone) between 9 and 15 then
    insert into public.salon_clients (salon_id, display_name, phone_normalized)
    values (new.salon_id, trim(new.customer_name), v_phone)
    on conflict (salon_id, phone_normalized)
      where phone_normalized is not null and anonymized_at is null
      do nothing;
    select c.id into v_client_id
    from public.salon_clients c
    where c.salon_id = new.salon_id
      and c.phone_normalized = v_phone
      and c.anonymized_at is null;
    if v_client_id is not null then
      -- A public booking proves only that someone typed this phone; it
      -- must not rename the stored client record (impersonation via a
      -- known number). Staff-created bookings may refresh the name.
      update public.salon_clients
      set display_name = case when new.source = 'public_web'
                              then display_name
                              else trim(new.customer_name) end,
          archived_at = null,
          updated_at = now()
      where id = v_client_id
        and (archived_at is not null
             or (new.source <> 'public_web'
                 and display_name is distinct from trim(new.customer_name)));
      new.client_id := v_client_id;
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function private.prepare_appointment_insert()
  from public, anon, authenticated;

drop trigger if exists appointments_prepare_insert on public.appointments;
create trigger appointments_prepare_insert
  before insert on public.appointments
  for each row execute function private.prepare_appointment_insert();

-- Backfill clients for existing appointments, then link them.
insert into public.salon_clients (salon_id, display_name, phone_normalized)
select distinct on (a.salon_id, private.normalize_phone(a.customer_phone))
  a.salon_id,
  trim(a.customer_name),
  private.normalize_phone(a.customer_phone)
from public.appointments a
where a.client_id is null
  and length(private.normalize_phone(a.customer_phone)) between 9 and 15
order by a.salon_id, private.normalize_phone(a.customer_phone),
         a.created_at desc
on conflict (salon_id, phone_normalized)
  where phone_normalized is not null and anonymized_at is null
  do nothing;

update public.appointments a
set client_id = c.id
from public.salon_clients c
where a.client_id is null
  and c.salon_id = a.salon_id
  and c.phone_normalized = private.normalize_phone(a.customer_phone)
  and c.anonymized_at is null;

-- Guard trigger: batch-2 rules + batch-3 lifecycle. Direct API updates
-- (current_user anon/authenticated) get the strict path; SECURITY
-- DEFINER RPCs run as the function owner and are checked in the RPC,
-- but transition/identity rules below apply to everyone. The only
-- privileged exception is anonymize scrubbing name/phone.
create or replace function private.guard_appointment_update()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_direct boolean := current_user in ('anon', 'authenticated');
begin
  if (new.is_paid is distinct from old.is_paid
      or new.paid_at is distinct from old.paid_at
      or new.paid_amount_sar is distinct from old.paid_amount_sar
      or new.payment_method is distinct from old.payment_method)
     and v_direct then
    raise exception 'PAYMENT_RPC_REQUIRED' using errcode = '42501';
  end if;

  -- Direct API updates may only touch internal_note. Lifecycle fields
  -- change through the SECURITY DEFINER RPCs, which check availability
  -- (overlap, buffer, time off, weekly hours, offers-service), timing
  -- and roles; a direct update would bypass all of that (and could
  -- shrink ends_at to evade the buffer/overlap span).
  if v_direct
     and (new.status is distinct from old.status
          or new.starts_at is distinct from old.starts_at
          or new.ends_at is distinct from old.ends_at
          or new.barber_id is distinct from old.barber_id
          or new.customer_note is distinct from old.customer_note
          or new.cancellation_reason is distinct from old.cancellation_reason
          or new.archived_at is distinct from old.archived_at) then
    raise exception 'APPOINTMENT_RPC_REQUIRED' using errcode = '42501';
  end if;

  if private.salon_role(old.salon_id) = 'specialist'
     and (new.barber_id is distinct from old.barber_id
          or new.starts_at is distinct from old.starts_at
          or new.ends_at is distinct from old.ends_at
          or new.archived_at is distinct from old.archived_at) then
    raise exception 'SPECIALIST_CANNOT_RESCHEDULE' using errcode = '42501';
  end if;

  if new.salon_id is distinct from old.salon_id
    or new.service_id is distinct from old.service_id
    or new.booking_code is distinct from old.booking_code
    or (new.client_id is distinct from old.client_id
        and old.client_id is not null)
    or new.service_name_ar_snapshot is distinct from old.service_name_ar_snapshot
    or new.service_name_en_snapshot is distinct from old.service_name_en_snapshot
    or new.price_sar_snapshot is distinct from old.price_sar_snapshot
    or new.duration_minutes_snapshot is distinct from old.duration_minutes_snapshot
    or new.buffer_minutes_snapshot is distinct from old.buffer_minutes_snapshot
    or new.source is distinct from old.source then
    raise exception 'APPOINTMENT_IDENTITY_FIELDS_IMMUTABLE' using errcode = '22023';
  end if;

  -- Name/phone are identity too, except the anonymize RPC (privileged
  -- definer path) scrubbing them on a deletion request.
  if v_direct
     and (new.customer_name is distinct from old.customer_name
          or new.customer_phone is distinct from old.customer_phone) then
    raise exception 'APPOINTMENT_IDENTITY_FIELDS_IMMUTABLE' using errcode = '22023';
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'pending'
        and new.status in ('confirmed', 'cancelled', 'reschedule_requested'))
      or (old.status = 'confirmed'
        and new.status in ('completed', 'cancelled', 'no_show',
                           'reschedule_requested'))
      or (old.status = 'reschedule_requested'
        and new.status in ('confirmed', 'cancelled'))
    ) then
      raise exception 'INVALID_APPOINTMENT_STATUS_TRANSITION'
        using errcode = '22023';
    end if;
    if new.status = 'cancelled'
       and coalesce(trim(new.cancellation_reason), '') = '' then
      raise exception 'CANCELLATION_REASON_REQUIRED' using errcode = '22023';
    end if;
    if new.status = 'cancelled' and new.cancelled_at is null then
      new.cancelled_at := now();
      new.cancelled_by := (select auth.uid());
    end if;
  end if;

  -- Moving in time / reassigning is allowed while the appointment is
  -- still live (pending included: reception may move an unconfirmed
  -- request), never once terminal.
  if (new.starts_at is distinct from old.starts_at
      or new.ends_at is distinct from old.ends_at
      or new.barber_id is distinct from old.barber_id)
      and old.status in ('completed', 'cancelled', 'no_show') then
    raise exception 'APPOINTMENT_TERMINAL' using errcode = '22023';
  end if;

  if new.archived_at is distinct from old.archived_at
     and new.archived_at is not null
     and new.status not in ('completed', 'cancelled', 'no_show') then
    raise exception 'ARCHIVE_REQUIRES_TERMINAL_STATUS' using errcode = '22023';
  end if;

  return new;
end;
$function$;
revoke all on function private.guard_appointment_update()
  from public, anon, authenticated;

drop trigger if exists appointments_guard_update on public.appointments;
create trigger appointments_guard_update
  before update on public.appointments
  for each row execute function private.guard_appointment_update();

-- Audit log: one event per meaningful change, with actor + metadata.
-- Internal-note content is never copied into the log.
create or replace function public.record_appointment_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'INSERT' then
    insert into public.appointment_events
      (salon_id, appointment_id, actor_user_id, from_status, to_status,
       reason, event_kind, metadata)
    values
      (new.salon_id, new.id, (select auth.uid()), null, new.status,
       'appointment_created', 'created',
       jsonb_build_object(
         'starts_at', new.starts_at,
         'barber_id', new.barber_id,
         'source', new.source,
         'booking_code', new.booking_code));
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into public.appointment_events
      (salon_id, appointment_id, actor_user_id, from_status, to_status,
       reason, event_kind, metadata)
    values
      (new.salon_id, new.id, (select auth.uid()), old.status, new.status,
       case when new.status = 'cancelled'
            then new.cancellation_reason else null end,
       'status_changed', '{}'::jsonb);
  end if;

  if new.starts_at is distinct from old.starts_at
     or new.ends_at is distinct from old.ends_at then
    insert into public.appointment_events
      (salon_id, appointment_id, actor_user_id, from_status, to_status,
       reason, event_kind, metadata)
    values
      (new.salon_id, new.id, (select auth.uid()), old.status, new.status,
       null, 'rescheduled',
       jsonb_build_object(
         'old_starts_at', old.starts_at, 'new_starts_at', new.starts_at,
         'old_ends_at', old.ends_at, 'new_ends_at', new.ends_at));
  end if;

  if new.barber_id is distinct from old.barber_id then
    insert into public.appointment_events
      (salon_id, appointment_id, actor_user_id, from_status, to_status,
       reason, event_kind, metadata)
    values
      (new.salon_id, new.id, (select auth.uid()), old.status, new.status,
       null, 'reassigned',
       jsonb_build_object(
         'old_barber_id', old.barber_id, 'new_barber_id', new.barber_id));
  end if;

  if new.internal_note is distinct from old.internal_note then
    insert into public.appointment_events
      (salon_id, appointment_id, actor_user_id, from_status, to_status,
       reason, event_kind, metadata)
    values
      (new.salon_id, new.id, (select auth.uid()), old.status, new.status,
       null, 'note_updated', '{}'::jsonb);
  end if;

  if new.archived_at is distinct from old.archived_at then
    insert into public.appointment_events
      (salon_id, appointment_id, actor_user_id, from_status, to_status,
       reason, event_kind, metadata)
    values
      (new.salon_id, new.id, (select auth.uid()), old.status, new.status,
       null,
       case when new.archived_at is null then 'unarchived'
            else 'archived' end,
       '{}'::jsonb);
  end if;

  return new;
end;
$function$;
revoke all on function public.record_appointment_event()
  from public, anon, authenticated;

drop trigger if exists appointments_record_event on public.appointments;
create trigger appointments_record_event
  after insert or update on public.appointments
  for each row execute function public.record_appointment_event();

-- Keep items glued to the header: a reschedule shifts every item by the
-- same delta, a reassignment moves every item to the new specialist
-- (one-specialist model). Runs after the header update; item rows have
-- no exclusion constraint of their own because the header span covers
-- them.
create or replace function private.sync_appointment_items()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.starts_at is distinct from old.starts_at
     or new.barber_id is distinct from old.barber_id then
    update public.appointment_items i
    set starts_at = i.starts_at + (new.starts_at - old.starts_at),
        ends_at = i.ends_at + (new.starts_at - old.starts_at),
        barber_id = new.barber_id
    where i.appointment_id = new.id;
  end if;
  return new;
end;
$function$;
revoke all on function private.sync_appointment_items()
  from public, anon, authenticated;

drop trigger if exists appointments_sync_items on public.appointments;
create trigger appointments_sync_items
  after update of starts_at, barber_id on public.appointments
  for each row execute function private.sync_appointment_items();

-- Lazy pending expiry now records why (guard requires a reason).
create or replace function private.expire_stale_pending(p_salon_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_count integer;
begin
  update public.appointments a
  set status = 'cancelled',
      cancellation_reason = 'expired_unconfirmed',
      cancelled_at = now(),
      updated_at = now()
  where a.salon_id = p_salon_id
    and a.status = 'pending'
    and (a.created_at < now() - interval '24 hours'
         or a.starts_at <= now());
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;
revoke all on function private.expire_stale_pending(uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. Appointment write RPCs
-- ---------------------------------------------------------------------------

-- Canonical appointment summary returned by the write RPCs and embedded
-- in detail/list contracts. No payment fields (separate audited RPC).
create or replace function private.appointment_summary(
  p_appointment_id uuid,
  p_mask_phone boolean default false
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select jsonb_build_object(
    'id', a.id,
    'salon_id', a.salon_id,
    'booking_code', a.booking_code,
    'client_id', a.client_id,
    'service_id', a.service_id,
    'barber_id', a.barber_id,
    'customer_name', a.customer_name,
    'customer_phone', case when p_mask_phone
                           then private.mask_phone(a.customer_phone)
                           else a.customer_phone end,
    'phone_masked', p_mask_phone,
    'customer_note', a.customer_note,
    'internal_note', a.internal_note,
    'starts_at', a.starts_at,
    'ends_at', a.ends_at,
    'blocked_until', a.blocked_until,
    'status', a.status,
    'cancellation_reason', a.cancellation_reason,
    'cancelled_at', a.cancelled_at,
    'archived_at', a.archived_at,
    'service_name_ar_snapshot', a.service_name_ar_snapshot,
    'service_name_en_snapshot', a.service_name_en_snapshot,
    'price_sar_snapshot', a.price_sar_snapshot,
    'duration_minutes_snapshot', a.duration_minutes_snapshot,
    'buffer_minutes_snapshot', a.buffer_minutes_snapshot,
    'source', a.source,
    'created_at', a.created_at,
    'updated_at', a.updated_at,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id,
        'service_id', i.service_id,
        'barber_id', i.barber_id,
        'sort_order', i.sort_order,
        'starts_at', i.starts_at,
        'ends_at', i.ends_at,
        'service_name_ar_snapshot', i.service_name_ar_snapshot,
        'service_name_en_snapshot', i.service_name_en_snapshot,
        'price_sar_snapshot', i.price_sar_snapshot,
        'duration_minutes_snapshot', i.duration_minutes_snapshot,
        'buffer_minutes_snapshot', i.buffer_minutes_snapshot
      ) order by i.sort_order)
      from public.appointment_items i
      where i.appointment_id = a.id
    ), '[]'::jsonb)
  )
  from public.appointments a
  where a.id = p_appointment_id;
$function$;
revoke all on function private.appointment_summary(uuid, boolean)
  from public, anon, authenticated;

-- Load an appointment the caller may act on, or raise. Specialist scope:
-- only appointments assigned to their linked barber profile.
create or replace function private.load_scoped_appointment(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_role text,
  p_for_update boolean default true
)
returns public.appointments
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_appt public.appointments%rowtype;
begin
  if p_for_update then
    select * into v_appt from public.appointments a
    where a.id = p_appointment_id and a.salon_id = p_salon_id
    for update;
  else
    select * into v_appt from public.appointments a
    where a.id = p_appointment_id and a.salon_id = p_salon_id;
  end if;
  if not found then
    raise exception 'APPOINTMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_role = 'specialist'
     and (v_appt.barber_id is null
          or v_appt.barber_id is distinct from
             private.salon_member_barber_id(p_salon_id)) then
    raise exception 'APPOINTMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  return v_appt;
end;
$function$;
revoke all on function private.load_scoped_appointment(uuid, uuid, text, boolean)
  from public, anon, authenticated;

-- Status change with reason. Cancellation requires a reason; no_show
-- cannot be marked long before the start (almost always a misclick).
create or replace function private.set_appointment_status(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_status text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  v_appt public.appointments%rowtype;
begin
  if p_status is null or p_status not in
     ('pending', 'confirmed', 'reschedule_requested',
      'completed', 'cancelled', 'no_show') then
    raise exception 'INVALID_APPOINTMENT_STATUS' using errcode = '22023';
  end if;
  if p_status = 'cancelled'
     and coalesce(trim(p_reason), '') = '' then
    raise exception 'CANCELLATION_REASON_REQUIRED' using errcode = '22023';
  end if;
  if length(coalesce(p_reason, '')) > 500 then
    raise exception 'CANCELLATION_REASON_TOO_LONG' using errcode = '22023';
  end if;

  v_appt := private.load_scoped_appointment(
    p_salon_id, p_appointment_id, v_role);

  if p_status = 'no_show'
     and v_appt.starts_at > now() + interval '15 minutes' then
    raise exception 'NO_SHOW_TOO_EARLY' using errcode = '22023';
  end if;

  -- Guard trigger enforces the transition table; surface its code as-is.
  update public.appointments
  set status = p_status,
      cancellation_reason = case
        when p_status = 'cancelled' then trim(p_reason)
        else cancellation_reason end,
      cancelled_at = case
        when p_status = 'cancelled' then now() else cancelled_at end,
      cancelled_by = case
        when p_status = 'cancelled' then (select auth.uid())
        else cancelled_by end,
      updated_at = now()
  where id = p_appointment_id and salon_id = p_salon_id;

  return private.appointment_summary(
    p_appointment_id, v_role = 'specialist');
end;
$function$;

create or replace function public.set_appointment_status(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_status text,
  p_reason text default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.set_appointment_status(
    p_salon_id, p_appointment_id, p_status, p_reason);
$wrapper$;

revoke all on function private.set_appointment_status(uuid, uuid, text, text)
  from public, anon;
grant execute on function private.set_appointment_status(uuid, uuid, text, text)
  to authenticated;
revoke all on function public.set_appointment_status(uuid, uuid, text, text)
  from public, anon;
grant execute on function public.set_appointment_status(uuid, uuid, text, text)
  to authenticated;

-- Atomic reschedule (and optional reassignment in the same move). The
-- pre-check gives a friendly error; the exclusion constraint decides
-- under concurrency and is translated to APPOINTMENT_CONFLICT.
create or replace function private.reschedule_appointment(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_new_starts_at timestamptz,
  p_new_barber_id uuid default null,
  p_allow_outside_hours boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist']);
  v_appt public.appointments%rowtype;
  v_barber_id uuid;
  v_new_ends_at timestamptz;
  v_new_blocked_until timestamptz;
  v_service_ids uuid[];
begin
  if coalesce(p_allow_outside_hours, false)
     and v_role not in ('owner', 'manager') then
    raise exception 'OUTSIDE_HOURS_OVERRIDE_REQUIRES_MANAGER'
      using errcode = '42501';
  end if;
  perform private.expire_stale_pending(p_salon_id);
  if p_new_starts_at is null then
    raise exception 'INVALID_APPOINTMENT_TIME' using errcode = '22023';
  end if;
  v_appt := private.load_scoped_appointment(
    p_salon_id, p_appointment_id, v_role);
  if v_appt.status in ('completed', 'cancelled', 'no_show') then
    raise exception 'APPOINTMENT_TERMINAL' using errcode = '22023';
  end if;

  v_barber_id := coalesce(p_new_barber_id, v_appt.barber_id);
  if v_barber_id is not null and not exists (
    select 1 from public.barbers b
    where b.id = v_barber_id and b.salon_id = p_salon_id and b.is_active
  ) then
    raise exception 'BARBER_NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  select coalesce(array_agg(i.service_id order by i.sort_order),
                  array[v_appt.service_id])
    into v_service_ids
  from public.appointment_items i
  where i.appointment_id = p_appointment_id;

  if not private.barber_offers_services(
       p_salon_id, v_barber_id, v_service_ids) then
    raise exception 'BARBER_DOES_NOT_OFFER_SERVICE' using errcode = '22023';
  end if;

  v_new_ends_at := p_new_starts_at
    + (v_appt.ends_at - v_appt.starts_at);
  v_new_blocked_until := v_new_ends_at
    + pg_catalog.make_interval(mins => v_appt.buffer_minutes_snapshot);

  if not private.barber_available(
       p_salon_id, v_barber_id, p_new_starts_at, v_new_blocked_until,
       p_appointment_id, coalesce(p_allow_outside_hours, false)) then
    raise exception 'APPOINTMENT_CONFLICT' using errcode = '23P01';
  end if;

  begin
    update public.appointments
    set starts_at = p_new_starts_at,
        ends_at = v_new_ends_at,
        barber_id = v_barber_id,
        status = case when status = 'reschedule_requested'
                      then 'confirmed' else status end,
        updated_at = now()
    where id = p_appointment_id and salon_id = p_salon_id;
  exception
    when exclusion_violation then
      raise exception 'APPOINTMENT_CONFLICT' using errcode = '23P01';
  end;

  insert into public.notifications
    (salon_id, user_id, kind, title, body, appointment_id, payload)
  select p_salon_id, sm.user_id, 'appointment_updated',
         'appointment_updated', 'appointment_updated',
         p_appointment_id,
         jsonb_build_object(
           'appointment_id', p_appointment_id,
           'status', v_appt.status,
           'customer_name', v_appt.customer_name)
  from public.salon_members sm
  where sm.salon_id = p_salon_id
    and sm.is_active
    and sm.role in ('owner', 'manager', 'receptionist')
    and sm.user_id is distinct from (select auth.uid());

  return private.appointment_summary(p_appointment_id);
end;
$function$;

create or replace function public.reschedule_appointment(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_new_starts_at timestamptz,
  p_new_barber_id uuid default null,
  p_allow_outside_hours boolean default false
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.reschedule_appointment(
    p_salon_id, p_appointment_id, p_new_starts_at, p_new_barber_id,
    p_allow_outside_hours);
$wrapper$;

revoke all on function private.reschedule_appointment(uuid, uuid, timestamptz, uuid, boolean)
  from public, anon;
grant execute on function private.reschedule_appointment(uuid, uuid, timestamptz, uuid, boolean)
  to authenticated;
revoke all on function public.reschedule_appointment(uuid, uuid, timestamptz, uuid, boolean)
  from public, anon;
grant execute on function public.reschedule_appointment(uuid, uuid, timestamptz, uuid, boolean)
  to authenticated;

-- Reassign (or unassign with p_barber_id null + p_clear true) without
-- moving in time. Same conflict rule as reschedule.
create or replace function private.assign_appointment_barber(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_barber_id uuid default null,
  p_clear boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist']);
  v_appt public.appointments%rowtype;
  v_service_ids uuid[];
begin
  perform private.expire_stale_pending(p_salon_id);
  v_appt := private.load_scoped_appointment(
    p_salon_id, p_appointment_id, v_role);
  if v_appt.status in ('completed', 'cancelled', 'no_show') then
    raise exception 'APPOINTMENT_TERMINAL' using errcode = '22023';
  end if;

  if coalesce(p_clear, false) then
    update public.appointments
    set barber_id = null, updated_at = now()
    where id = p_appointment_id and salon_id = p_salon_id;
    return private.appointment_summary(p_appointment_id);
  end if;

  if p_barber_id is null then
    raise exception 'BARBER_REQUIRED' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.barbers b
    where b.id = p_barber_id and b.salon_id = p_salon_id and b.is_active
  ) then
    raise exception 'BARBER_NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  select coalesce(array_agg(i.service_id order by i.sort_order),
                  array[v_appt.service_id])
    into v_service_ids
  from public.appointment_items i
  where i.appointment_id = p_appointment_id;

  if not private.barber_offers_services(
       p_salon_id, p_barber_id, v_service_ids) then
    raise exception 'BARBER_DOES_NOT_OFFER_SERVICE' using errcode = '22023';
  end if;
  if not private.barber_available(
       p_salon_id, p_barber_id, v_appt.starts_at, v_appt.blocked_until,
       p_appointment_id, v_role in ('owner', 'manager')) then
    raise exception 'APPOINTMENT_CONFLICT' using errcode = '23P01';
  end if;

  begin
    update public.appointments
    set barber_id = p_barber_id, updated_at = now()
    where id = p_appointment_id and salon_id = p_salon_id;
  exception
    when exclusion_violation then
      raise exception 'APPOINTMENT_CONFLICT' using errcode = '23P01';
  end;

  return private.appointment_summary(p_appointment_id);
end;
$function$;

create or replace function public.assign_appointment_barber(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_barber_id uuid default null,
  p_clear boolean default false
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.assign_appointment_barber(
    p_salon_id, p_appointment_id, p_barber_id, p_clear);
$wrapper$;

revoke all on function private.assign_appointment_barber(uuid, uuid, uuid, boolean)
  from public, anon;
grant execute on function private.assign_appointment_barber(uuid, uuid, uuid, boolean)
  to authenticated;
revoke all on function public.assign_appointment_barber(uuid, uuid, uuid, boolean)
  from public, anon;
grant execute on function public.assign_appointment_barber(uuid, uuid, uuid, boolean)
  to authenticated;

-- Internal note (staff only; never shown on the public page). A
-- specialist may note their own appointments.
create or replace function private.set_appointment_internal_note(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_internal_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
begin
  if length(coalesce(p_internal_note, '')) > 2000 then
    raise exception 'INTERNAL_NOTE_TOO_LONG' using errcode = '22023';
  end if;
  perform private.load_scoped_appointment(
    p_salon_id, p_appointment_id, v_role);
  update public.appointments
  set internal_note = nullif(trim(coalesce(p_internal_note, '')), ''),
      updated_at = now()
  where id = p_appointment_id and salon_id = p_salon_id;
  return private.appointment_summary(
    p_appointment_id, v_role = 'specialist');
end;
$function$;

create or replace function public.set_appointment_internal_note(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_internal_note text
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.set_appointment_internal_note(
    p_salon_id, p_appointment_id, p_internal_note);
$wrapper$;

revoke all on function private.set_appointment_internal_note(uuid, uuid, text)
  from public, anon;
grant execute on function private.set_appointment_internal_note(uuid, uuid, text)
  to authenticated;
revoke all on function public.set_appointment_internal_note(uuid, uuid, text)
  from public, anon;
grant execute on function public.set_appointment_internal_note(uuid, uuid, text)
  to authenticated;

-- Archive / unarchive one terminal appointment (never a delete).
create or replace function private.archive_appointment(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_archived boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist']);
  v_appt public.appointments%rowtype;
begin
  v_appt := private.load_scoped_appointment(
    p_salon_id, p_appointment_id, v_role);
  if coalesce(p_archived, true)
     and v_appt.status not in ('completed', 'cancelled', 'no_show') then
    raise exception 'ARCHIVE_REQUIRES_TERMINAL_STATUS'
      using errcode = '22023';
  end if;
  update public.appointments
  set archived_at = case when coalesce(p_archived, true)
                         then coalesce(archived_at, now()) else null end,
      updated_at = now()
  where id = p_appointment_id and salon_id = p_salon_id;
  return private.appointment_summary(p_appointment_id);
end;
$function$;

create or replace function public.archive_appointment(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_archived boolean default true
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.archive_appointment(
    p_salon_id, p_appointment_id, p_archived);
$wrapper$;

revoke all on function private.archive_appointment(uuid, uuid, boolean)
  from public, anon;
grant execute on function private.archive_appointment(uuid, uuid, boolean)
  to authenticated;
revoke all on function public.archive_appointment(uuid, uuid, boolean)
  from public, anon;
grant execute on function public.archive_appointment(uuid, uuid, boolean)
  to authenticated;

-- Bulk-archive finished appointments older than N days (default 90).
-- Returns how many were archived. Manager+ only; nothing is deleted.
create or replace function private.archive_finished_appointments(
  p_salon_id uuid,
  p_older_than_days integer default 90
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_count integer;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);
  if p_older_than_days is null or p_older_than_days < 1 then
    raise exception 'INVALID_ARCHIVE_AGE' using errcode = '22023';
  end if;
  update public.appointments
  set archived_at = now(), updated_at = now()
  where salon_id = p_salon_id
    and archived_at is null
    and status in ('completed', 'cancelled', 'no_show')
    and starts_at < now() - make_interval(days => p_older_than_days);
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

create or replace function public.archive_finished_appointments(
  p_salon_id uuid,
  p_older_than_days integer default 90
)
returns integer
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.archive_finished_appointments(
    p_salon_id, p_older_than_days);
$wrapper$;

revoke all on function private.archive_finished_appointments(uuid, integer)
  from public, anon;
grant execute on function private.archive_finished_appointments(uuid, integer)
  to authenticated;
revoke all on function public.archive_finished_appointments(uuid, integer)
  from public, anon;
grant execute on function public.archive_finished_appointments(uuid, integer)
  to authenticated;

-- Shared insert core for manual + public multi-service booking. Caller
-- has already authorized the actor and checked availability/flood
-- limits; this validates services/barber, computes the sequential
-- item layout and inserts header + items atomically. The exclusion
-- constraint arbitrates concurrency (translated by callers).
-- Layout: item i starts at previous end + previous buffer; header
-- ends_at = last item end; header buffer = last item buffer, so
-- blocked_until = last end + last buffer. Header duration snapshot =
-- span (ends - starts) for backward-compatible readers.
create or replace function private.insert_appointment_with_items(
  p_salon_id uuid,
  p_service_ids uuid[],
  p_barber_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_customer_note text,
  p_internal_note text,
  p_starts_at timestamptz,
  p_status text,
  p_source text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_services public.services[];
  v_service public.services%rowtype;
  v_cursor timestamptz := p_starts_at;
  v_item_start timestamptz;
  v_total_price numeric := 0;
  v_last_buffer integer := 0;
  v_appointment_id uuid;
  v_idx integer := 0;
begin
  if p_service_ids is null
     or pg_catalog.array_length(p_service_ids, 1) is null
     or pg_catalog.array_length(p_service_ids, 1) not between 1 and 10 then
    raise exception 'INVALID_SERVICE_SET' using errcode = '22023';
  end if;
  if (select count(distinct s) from pg_catalog.unnest(p_service_ids) s)
     <> pg_catalog.array_length(p_service_ids, 1) then
    raise exception 'DUPLICATE_SERVICE' using errcode = '22023';
  end if;

  -- Resolve in caller order; every service must be active in this salon.
  select array_agg(s order by wanted.ord)
    into v_services
  from pg_catalog.unnest(p_service_ids) with ordinality as wanted(id, ord)
  join public.services s
    on s.id = wanted.id and s.salon_id = p_salon_id and s.is_active;
  if v_services is null
     or pg_catalog.array_length(v_services, 1)
        <> pg_catalog.array_length(p_service_ids, 1) then
    raise exception 'SERVICE_NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  if p_barber_id is not null then
    if not exists (
      select 1 from public.barbers b
      where b.id = p_barber_id and b.salon_id = p_salon_id and b.is_active
    ) then
      raise exception 'BARBER_NOT_AVAILABLE' using errcode = 'P0002';
    end if;
    if not private.barber_offers_services(
         p_salon_id, p_barber_id, p_service_ids) then
      raise exception 'BARBER_DOES_NOT_OFFER_SERVICE'
        using errcode = '22023';
    end if;
  end if;

  foreach v_service in array v_services loop
    v_total_price := v_total_price + v_service.price_sar;
    v_last_buffer := v_service.buffer_minutes;
    v_cursor := v_cursor
      + pg_catalog.make_interval(mins => v_service.duration_minutes)
      + pg_catalog.make_interval(mins => v_service.buffer_minutes);
  end loop;
  -- v_cursor is blocked_until; header ends one last-buffer earlier.
  if extract(epoch from (v_cursor - p_starts_at)) / 60 > 720 then
    raise exception 'APPOINTMENT_TOO_LONG' using errcode = '22023';
  end if;

  insert into public.appointments (
    salon_id, service_id, barber_id, customer_name, customer_phone,
    customer_note, internal_note, starts_at, ends_at, status,
    service_name_ar_snapshot, service_name_en_snapshot,
    price_sar_snapshot, duration_minutes_snapshot,
    buffer_minutes_snapshot, source
  ) values (
    p_salon_id, v_services[1].id, p_barber_id, trim(p_customer_name),
    private.normalize_phone(p_customer_phone),
    nullif(trim(coalesce(p_customer_note, '')), ''),
    nullif(trim(coalesce(p_internal_note, '')), ''),
    p_starts_at,
    v_cursor - pg_catalog.make_interval(mins => v_last_buffer),
    p_status,
    v_services[1].name_ar, v_services[1].name_en,
    v_total_price,
    (extract(epoch from (
      v_cursor - pg_catalog.make_interval(mins => v_last_buffer)
      - p_starts_at)) / 60)::integer,
    v_last_buffer,
    p_source
  )
  returning id into v_appointment_id;

  v_cursor := p_starts_at;
  foreach v_service in array v_services loop
    v_item_start := v_cursor;
    insert into public.appointment_items (
      salon_id, appointment_id, service_id, barber_id, sort_order,
      starts_at, ends_at, service_name_ar_snapshot,
      service_name_en_snapshot, price_sar_snapshot,
      duration_minutes_snapshot, buffer_minutes_snapshot
    ) values (
      p_salon_id, v_appointment_id, v_service.id, p_barber_id, v_idx,
      v_item_start,
      v_item_start
        + pg_catalog.make_interval(mins => v_service.duration_minutes),
      v_service.name_ar, v_service.name_en, v_service.price_sar,
      v_service.duration_minutes, v_service.buffer_minutes
    );
    v_cursor := v_item_start
      + pg_catalog.make_interval(mins => v_service.duration_minutes)
      + pg_catalog.make_interval(mins => v_service.buffer_minutes);
    v_idx := v_idx + 1;
  end loop;

  return v_appointment_id;
end;
$function$;
revoke all on function private.insert_appointment_with_items(uuid, uuid[], uuid, text, text, text, text, timestamptz, text, text)
  from public, anon, authenticated;

-- Total blocked span (durations + all buffers) for a service set, or
-- null when any service is unavailable. Used by slot generation.
create or replace function private.service_set_blocked_minutes(
  p_salon_id uuid,
  p_service_ids uuid[]
)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when count(s.id) = pg_catalog.array_length(p_service_ids, 1)
    then sum(s.duration_minutes + s.buffer_minutes)::integer
    else null
  end
  from pg_catalog.unnest(p_service_ids) as wanted(id)
  left join public.services s
    on s.id = wanted.id and s.salon_id = p_salon_id and s.is_active;
$function$;
revoke all on function private.service_set_blocked_minutes(uuid, uuid[])
  from public, anon, authenticated;

-- Reception manual booking: same conflict constraint as public booking,
-- multi-service capable, confirmed by default. Front-desk roles may
-- override working hours (walk-ins, late finishes); overlap and dated
-- time off can never be overridden.
create or replace function private.create_manual_appointment(
  p_salon_id uuid,
  p_service_ids uuid[],
  p_barber_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_starts_at timestamptz,
  p_customer_note text default null,
  p_internal_note text default null,
  p_source text default 'reception_manual',
  p_status text default 'confirmed',
  p_allow_outside_hours boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist']);
  v_phone text := private.normalize_phone(p_customer_phone);
  v_blocked_minutes integer;
  v_appointment_id uuid;
begin
  if p_customer_name is null
     or length(trim(p_customer_name)) not between 2 and 120 then
    raise exception 'INVALID_CUSTOMER_NAME' using errcode = '22023';
  end if;
  if length(v_phone) not between 9 and 15 then
    raise exception 'INVALID_CUSTOMER_PHONE' using errcode = '22023';
  end if;
  if p_starts_at is null
     or p_starts_at < now() - interval '1 day'
     or p_starts_at > now() + interval '365 days' then
    raise exception 'INVALID_APPOINTMENT_TIME' using errcode = '22023';
  end if;
  if coalesce(p_source, 'reception_manual') not in
     ('reception_manual', 'phone', 'walk_in', 'owner_manual') then
    raise exception 'INVALID_APPOINTMENT_SOURCE' using errcode = '22023';
  end if;
  if coalesce(p_source, 'reception_manual') = 'owner_manual'
     and v_role not in ('owner', 'manager') then
    raise exception 'INVALID_APPOINTMENT_SOURCE' using errcode = '42501';
  end if;
  if coalesce(p_allow_outside_hours, false)
     and v_role not in ('owner', 'manager') then
    raise exception 'OUTSIDE_HOURS_OVERRIDE_REQUIRES_MANAGER'
      using errcode = '42501';
  end if;
  perform private.expire_stale_pending(p_salon_id);
  if coalesce(p_status, 'confirmed') not in ('pending', 'confirmed') then
    raise exception 'INVALID_APPOINTMENT_STATUS' using errcode = '22023';
  end if;
  if length(coalesce(p_customer_note, '')) > 1000
     or length(coalesce(p_internal_note, '')) > 2000 then
    raise exception 'NOTE_TOO_LONG' using errcode = '22023';
  end if;
  v_blocked_minutes := private.service_set_blocked_minutes(
    p_salon_id, p_service_ids);
  if v_blocked_minutes is null then
    raise exception 'SERVICE_NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  if p_barber_id is not null
     and not private.barber_available(
       p_salon_id, p_barber_id, p_starts_at,
       p_starts_at + pg_catalog.make_interval(mins => v_blocked_minutes),
       null, coalesce(p_allow_outside_hours, false)) then
    raise exception 'APPOINTMENT_CONFLICT' using errcode = '23P01';
  end if;

  begin
    v_appointment_id := private.insert_appointment_with_items(
      p_salon_id, p_service_ids, p_barber_id, p_customer_name, v_phone,
      p_customer_note, p_internal_note, p_starts_at,
      coalesce(p_status, 'confirmed'),
      coalesce(p_source, 'reception_manual'));
  exception
    when exclusion_violation then
      raise exception 'APPOINTMENT_CONFLICT' using errcode = '23P01';
  end;

  insert into public.notifications
    (salon_id, user_id, kind, title, body, appointment_id, payload)
  select p_salon_id, sm.user_id, 'appointment_created',
         'appointment_created', 'appointment_created',
         v_appointment_id,
         jsonb_build_object(
           'appointment_id', v_appointment_id,
           'status', coalesce(p_status, 'confirmed'),
           'customer_name', trim(p_customer_name))
  from public.salon_members sm
  where sm.salon_id = p_salon_id
    and sm.is_active
    and sm.role in ('owner', 'manager', 'receptionist')
    and sm.user_id is distinct from (select auth.uid());

  return private.appointment_summary(v_appointment_id);
end;
$function$;

create or replace function public.create_manual_appointment(
  p_salon_id uuid,
  p_service_ids uuid[],
  p_barber_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_starts_at timestamptz,
  p_customer_note text default null,
  p_internal_note text default null,
  p_source text default 'reception_manual',
  p_status text default 'confirmed',
  p_allow_outside_hours boolean default false
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.create_manual_appointment(
    p_salon_id, p_service_ids, p_barber_id, p_customer_name,
    p_customer_phone, p_starts_at, p_customer_note, p_internal_note,
    p_source, p_status, p_allow_outside_hours);
$wrapper$;

revoke all on function private.create_manual_appointment(uuid, uuid[], uuid, text, text, timestamptz, text, text, text, text, boolean)
  from public, anon;
grant execute on function private.create_manual_appointment(uuid, uuid[], uuid, text, text, timestamptz, text, text, text, text, boolean)
  to authenticated;
revoke all on function public.create_manual_appointment(uuid, uuid[], uuid, text, text, timestamptz, text, text, text, text, boolean)
  from public, anon;
grant execute on function public.create_manual_appointment(uuid, uuid[], uuid, text, text, timestamptz, text, text, text, text, boolean)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Public booking + availability, schedule-aware
-- ---------------------------------------------------------------------------
-- Flood limits extracted from batch 1 so single + multi share them.
create or replace function private.check_booking_flood(
  p_salon_id uuid,
  p_phone text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ip text;
  v_ip_hash text;
begin
  v_ip := private.request_client_ip();
  if v_ip is not null then
    v_ip_hash := private.hash_client_ip(
      'booking:' || p_salon_id::text, v_ip);
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'menuun:booking:salon:' || p_salon_id::text, 0));
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'menuun:booking:phone:' || p_salon_id::text || ':' || p_phone, 0));
  if v_ip_hash is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('menuun:booking:ip:' || v_ip_hash, 0));
  end if;

  if (select count(*) from public.appointments a
      where a.salon_id = p_salon_id and a.customer_phone = p_phone
        and a.status = 'pending' and a.starts_at > now()) >= 3
     or (select count(*) from public.appointments a
         where a.salon_id = p_salon_id and a.customer_phone = p_phone
           and a.created_at > now() - interval '1 hour') >= 5
     or (select count(*) from public.appointments a
         where a.salon_id = p_salon_id
           and a.created_at > now() - interval '1 hour') >= 30
     or (select count(*) from public.appointments a
         where a.salon_id = p_salon_id and a.status = 'pending') >= 60 then
    raise exception 'BOOKING_RATE_LIMITED' using errcode = '54000';
  end if;

  if v_ip_hash is not null then
    if (select count(*) from private.booking_rate_events e
        where e.salon_id = p_salon_id and e.ip_hash = v_ip_hash
          and e.created_at > now() - interval '1 hour') >= 10 then
      raise exception 'BOOKING_RATE_LIMITED' using errcode = '54000';
    end if;
    insert into private.booking_rate_events (salon_id, ip_hash)
    values (p_salon_id, v_ip_hash);
    delete from private.booking_rate_events e
    where e.salon_id = p_salon_id
      and e.created_at < now() - interval '1 day';
  end if;
end;
$function$;
revoke all on function private.check_booking_flood(uuid, text)
  from public, anon, authenticated;

-- Public booking (single or multi-service through one body). The public
-- single-service wrapper keeps its exact batch-1 signature/return.
create or replace function private.request_salon_appointment_multi_internal(
  p_salon_slug text,
  p_service_ids uuid[],
  p_barber_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_starts_at timestamptz,
  p_customer_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_salon public.salons%rowtype;
  v_phone text := private.normalize_phone(p_customer_phone);
  v_blocked_minutes integer;
  v_appointment_id uuid;
begin
  if p_salon_slug is null or length(trim(p_salon_slug)) = 0 then
    raise exception 'INVALID_SALON' using errcode = '22023';
  end if;
  if p_customer_name is null
     or length(trim(p_customer_name)) not between 2 and 120 then
    raise exception 'INVALID_CUSTOMER_NAME' using errcode = '22023';
  end if;
  if length(v_phone) not between 9 and 15 then
    raise exception 'INVALID_CUSTOMER_PHONE' using errcode = '22023';
  end if;
  if p_customer_note is not null and length(p_customer_note) > 1000 then
    raise exception 'CUSTOMER_NOTE_TOO_LONG' using errcode = '22023';
  end if;
  if p_barber_id is null then
    raise exception 'BARBER_NOT_AVAILABLE' using errcode = 'P0002';
  end if;
  if p_service_ids is null
     or pg_catalog.array_length(p_service_ids, 1) is null
     or pg_catalog.array_length(p_service_ids, 1) not between 1 and 10 then
    raise exception 'INVALID_SERVICE_SET' using errcode = '22023';
  end if;

  select * into v_salon
  from public.salons s
  where s.slug = lower(trim(p_salon_slug))
    and s.is_active and s.is_published;
  if not found then
    raise exception 'SALON_NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  perform private.expire_stale_pending(v_salon.id);
  perform private.check_booking_flood(v_salon.id, v_phone);

  v_blocked_minutes := private.service_set_blocked_minutes(
    v_salon.id, p_service_ids);
  if v_blocked_minutes is null then
    raise exception 'SERVICE_NOT_AVAILABLE' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.barbers b
    where b.id = p_barber_id and b.salon_id = v_salon.id and b.is_active
  ) then
    raise exception 'BARBER_NOT_AVAILABLE' using errcode = 'P0002';
  end if;
  if not private.barber_offers_services(
       v_salon.id, p_barber_id, p_service_ids) then
    raise exception 'BARBER_DOES_NOT_OFFER_SERVICE' using errcode = '22023';
  end if;
  if p_starts_at is null or p_starts_at <= now()
     or p_starts_at > now() + interval '90 days' then
    raise exception 'INVALID_APPOINTMENT_TIME' using errcode = '22023';
  end if;
  if not private.barber_available(
       v_salon.id, p_barber_id, p_starts_at,
       p_starts_at + pg_catalog.make_interval(mins => v_blocked_minutes),
       null, false) then
    raise exception 'APPOINTMENT_CONFLICT' using errcode = '23P01';
  end if;

  begin
    v_appointment_id := private.insert_appointment_with_items(
      v_salon.id, p_service_ids, p_barber_id, p_customer_name, v_phone,
      p_customer_note, null, p_starts_at, 'pending', 'public_web');
  exception
    when exclusion_violation then
      raise exception 'APPOINTMENT_CONFLICT' using errcode = '23P01';
  end;

  insert into public.notifications
    (salon_id, user_id, kind, title, body, appointment_id)
  select v_salon.id, sm.user_id, 'appointment_created',
         'طلب حجز جديد', 'يوجد طلب حجز جديد بانتظار المراجعة.',
         v_appointment_id
  from public.salon_members sm
  where sm.salon_id = v_salon.id
    and sm.is_active
    and sm.role in ('owner', 'manager', 'receptionist');

  return v_appointment_id;
end;
$function$;

-- Batch-1 single-service entry point, same signature, now delegating
-- (so buffer/weekly/time-off/client-link/items apply to it too).
create or replace function private.request_salon_appointment_internal(
  p_salon_slug text,
  p_service_id uuid,
  p_barber_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_starts_at timestamptz,
  p_customer_note text default null
)
returns uuid
language sql
security definer
set search_path = ''
as $function$
  select private.request_salon_appointment_multi_internal(
    p_salon_slug, array[p_service_id], p_barber_id, p_customer_name,
    p_customer_phone, p_starts_at, p_customer_note);
$function$;

create or replace function public.request_salon_appointment_multi(
  p_salon_slug text,
  p_service_ids uuid[],
  p_barber_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_starts_at timestamptz,
  p_customer_note text default null
)
returns uuid
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.request_salon_appointment_multi_internal(
    p_salon_slug, p_service_ids, p_barber_id, p_customer_name,
    p_customer_phone, p_starts_at, p_customer_note);
$wrapper$;

revoke all on function private.request_salon_appointment_multi_internal(text, uuid[], uuid, text, text, timestamptz, text)
  from public;
grant execute on function private.request_salon_appointment_multi_internal(text, uuid[], uuid, text, text, timestamptz, text)
  to anon, authenticated;
revoke all on function public.request_salon_appointment_multi(text, uuid[], uuid, text, text, timestamptz, text)
  from public;
grant execute on function public.request_salon_appointment_multi(text, uuid[], uuid, text, text, timestamptz, text)
  to anon, authenticated;
-- request_salon_appointment_internal / public.request_salon_appointment
-- keep their batch-1 grants (anon+authenticated) unchanged.

-- Public slots, schedule-aware. Candidate starts keep the 30-minute
-- grid from business opening; a start is offered only when the whole
-- blocked span (duration + buffers) is available for that specialist.
create or replace function private.get_public_booking_slots_multi_internal(
  p_salon_slug text,
  p_service_ids uuid[],
  p_date date,
  p_barber_id uuid default null
)
returns table (starts_at timestamptz, barber_id uuid, barber_name text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_salon public.salons%rowtype;
  v_blocked_minutes integer;
  v_local_today date;
begin
  if p_salon_slug is null or length(trim(p_salon_slug)) = 0
     or p_service_ids is null or p_date is null
     or pg_catalog.array_length(p_service_ids, 1) is null
     or pg_catalog.array_length(p_service_ids, 1) not between 1 and 10 then
    raise exception 'INVALID_AVAILABILITY_REQUEST' using errcode = '22023';
  end if;

  select s.* into v_salon
  from public.salons s
  where s.slug = lower(trim(p_salon_slug))
    and s.is_active and s.is_published;
  if not found then
    raise exception 'SALON_NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  perform private.expire_stale_pending(v_salon.id);

  v_blocked_minutes := private.service_set_blocked_minutes(
    v_salon.id, p_service_ids);
  if v_blocked_minutes is null then
    raise exception 'SERVICE_NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  v_local_today := (now() at time zone v_salon.timezone)::date;
  if p_date < v_local_today or p_date > v_local_today + 90 then
    raise exception 'INVALID_AVAILABILITY_DATE' using errcode = '22023';
  end if;

  if p_barber_id is not null and not exists (
    select 1 from public.barbers b
    where b.id = p_barber_id and b.salon_id = v_salon.id and b.is_active
  ) then
    raise exception 'BARBER_NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  return query
  with candidates as (
    select
      (slot.local_start at time zone v_salon.timezone) as slot_start,
      b.id as candidate_barber_id,
      b.display_name::text as candidate_barber_name,
      b.sort_order as candidate_sort_order
    from public.business_hours h
    join lateral pg_catalog.generate_series(
      p_date::timestamp + h.opens_at,
      p_date::timestamp + h.closes_at
        - pg_catalog.make_interval(mins => v_blocked_minutes),
      interval '30 minutes'
    ) as slot(local_start) on true
    join public.barbers b
      on b.salon_id = v_salon.id
     and b.is_active
     and (p_barber_id is null or b.id = p_barber_id)
    where h.salon_id = v_salon.id
      and h.weekday = extract(dow from p_date)::smallint
      and not h.is_closed
      and h.opens_at is not null
      and h.closes_at is not null
      and h.closes_at > h.opens_at
      and (slot.local_start at time zone v_salon.timezone) > now()
      and (slot.local_start at time zone v_salon.timezone)
          <= now() + interval '90 days'
      and private.barber_offers_services(
            v_salon.id, b.id, p_service_ids)
      and private.barber_available(
            v_salon.id, b.id,
            (slot.local_start at time zone v_salon.timezone),
            (slot.local_start at time zone v_salon.timezone)
              + pg_catalog.make_interval(mins => v_blocked_minutes),
            null, false)
  )
  select distinct on (c.slot_start)
    c.slot_start, c.candidate_barber_id, c.candidate_barber_name
  from candidates c
  order by c.slot_start, c.candidate_sort_order, c.candidate_barber_id;
end;
$function$;

create or replace function private.get_public_booking_slots_internal(
  p_salon_slug text,
  p_service_id uuid,
  p_date date,
  p_barber_id uuid default null
)
returns table (starts_at timestamptz, barber_id uuid, barber_name text)
language sql
security definer
set search_path = ''
as $function$
  select * from private.get_public_booking_slots_multi_internal(
    p_salon_slug, array[p_service_id], p_date, p_barber_id);
$function$;

create or replace function public.get_public_booking_slots_multi(
  p_salon_slug text,
  p_service_ids uuid[],
  p_date date,
  p_barber_id uuid default null
)
returns table (starts_at timestamptz, barber_id uuid, barber_name text)
language sql
security invoker
set search_path = ''
as $wrapper$
  select * from private.get_public_booking_slots_multi_internal(
    p_salon_slug, p_service_ids, p_date, p_barber_id);
$wrapper$;

revoke all on function private.get_public_booking_slots_multi_internal(text, uuid[], date, uuid)
  from public;
grant execute on function private.get_public_booking_slots_multi_internal(text, uuid[], date, uuid)
  to anon, authenticated;
revoke all on function public.get_public_booking_slots_multi(text, uuid[], date, uuid)
  from public;
grant execute on function public.get_public_booking_slots_multi(text, uuid[], date, uuid)
  to anon, authenticated;
-- get_public_booking_slots_internal / public.get_public_booking_slots
-- keep their existing grants unchanged.

-- ---------------------------------------------------------------------------
-- 10. Schedule management RPCs
-- ---------------------------------------------------------------------------
-- Replace a specialist's whole weekly pattern atomically. Manager+.
-- p_rows: [{"weekday":0..6,"opens_at":"09:00","closes_at":"21:00",
--           "is_off":false}, ...] — an empty array clears the pattern
-- (back to business-hours fallback). Missing weekdays = day off.
create or replace function private.set_barber_weekly_hours(
  p_salon_id uuid,
  p_barber_id uuid,
  p_rows jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row jsonb;
  v_weekday integer;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);
  if not exists (
    select 1 from public.barbers b
    where b.id = p_barber_id and b.salon_id = p_salon_id
  ) then
    raise exception 'BARBER_NOT_AVAILABLE' using errcode = 'P0002';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array'
     or jsonb_array_length(p_rows) > 7 then
    raise exception 'INVALID_WEEKLY_HOURS' using errcode = '22023';
  end if;

  delete from public.barber_weekly_hours
  where salon_id = p_salon_id and barber_id = p_barber_id;

  for v_row in select value from jsonb_array_elements(p_rows) loop
    begin
      v_weekday := (v_row ->> 'weekday')::integer;
    exception when invalid_text_representation then
      raise exception 'INVALID_WEEKLY_HOURS' using errcode = '22023';
    end;
    if v_weekday is null or v_weekday not between 0 and 6 then
      raise exception 'INVALID_WEEKLY_HOURS' using errcode = '22023';
    end if;
    begin
      insert into public.barber_weekly_hours (
        salon_id, barber_id, weekday, opens_at, closes_at, is_off)
      values (
        p_salon_id, p_barber_id, v_weekday::smallint,
        case when coalesce((v_row ->> 'is_off')::boolean, false)
             then null else (v_row ->> 'opens_at')::time end,
        case when coalesce((v_row ->> 'is_off')::boolean, false)
             then null else (v_row ->> 'closes_at')::time end,
        coalesce((v_row ->> 'is_off')::boolean, false));
    exception
      when unique_violation or check_violation
        or invalid_datetime_format or invalid_text_representation then
        raise exception 'INVALID_WEEKLY_HOURS' using errcode = '22023';
    end;
  end loop;

  return private.get_barber_schedule(p_salon_id, p_barber_id);
end;
$function$;

-- Weekly pattern + upcoming time off for one specialist (or all when
-- p_barber_id is null; specialist callers only ever see themselves).
create or replace function private.get_barber_schedule(
  p_salon_id uuid,
  p_barber_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  v_barber_id uuid := p_barber_id;
begin
  if v_role = 'specialist' then
    -- Null here would mean "all barbers" below; an unlinked specialist
    -- must see nobody, never everybody.
    v_barber_id := coalesce(
      private.salon_member_barber_id(p_salon_id),
      '00000000-0000-0000-0000-000000000000'::uuid);
  end if;
  return jsonb_build_object(
    'weekly_hours', coalesce((
      select jsonb_agg(jsonb_build_object(
        'barber_id', w.barber_id,
        'weekday', w.weekday,
        'opens_at', w.opens_at,
        'closes_at', w.closes_at,
        'is_off', w.is_off
      ) order by w.barber_id, w.weekday)
      from public.barber_weekly_hours w
      where w.salon_id = p_salon_id
        and (v_barber_id is null or w.barber_id = v_barber_id)
    ), '[]'::jsonb),
    'time_off', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id,
        'barber_id', t.barber_id,
        'starts_at', t.starts_at,
        'ends_at', t.ends_at,
        'reason', t.reason
      ) order by t.starts_at)
      from public.barber_time_off t
      where t.salon_id = p_salon_id
        and (v_barber_id is null or t.barber_id = v_barber_id)
        and t.ends_at > now() - interval '30 days'
    ), '[]'::jsonb)
  );
end;
$function$;

create or replace function public.set_barber_weekly_hours(
  p_salon_id uuid,
  p_barber_id uuid,
  p_rows jsonb
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.set_barber_weekly_hours(p_salon_id, p_barber_id, p_rows);
$wrapper$;

create or replace function public.get_barber_schedule(
  p_salon_id uuid,
  p_barber_id uuid default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.get_barber_schedule(p_salon_id, p_barber_id);
$wrapper$;

revoke all on function private.set_barber_weekly_hours(uuid, uuid, jsonb)
  from public, anon;
grant execute on function private.set_barber_weekly_hours(uuid, uuid, jsonb)
  to authenticated;
revoke all on function public.set_barber_weekly_hours(uuid, uuid, jsonb)
  from public, anon;
grant execute on function public.set_barber_weekly_hours(uuid, uuid, jsonb)
  to authenticated;
revoke all on function private.get_barber_schedule(uuid, uuid)
  from public, anon;
grant execute on function private.get_barber_schedule(uuid, uuid)
  to authenticated;
revoke all on function public.get_barber_schedule(uuid, uuid)
  from public, anon;
grant execute on function public.get_barber_schedule(uuid, uuid)
  to authenticated;

-- Dated leave/exception. Manager+ for anyone; a specialist for
-- themselves. Existing appointments inside the window are reported
-- (conflicting_appointments) but not auto-cancelled — reception decides.
create or replace function private.add_barber_time_off(
  p_salon_id uuid,
  p_barber_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'specialist']);
  v_id uuid;
  v_conflicts integer;
begin
  if v_role = 'specialist'
     and p_barber_id is distinct from
         private.salon_member_barber_id(p_salon_id) then
    raise exception 'SALON_ROLE_REQUIRED' using errcode = '42501';
  end if;
  if p_starts_at is null or p_ends_at is null
     or p_ends_at <= p_starts_at
     or p_ends_at - p_starts_at > interval '366 days' then
    raise exception 'INVALID_TIME_OFF_RANGE' using errcode = '22023';
  end if;
  if length(coalesce(p_reason, '')) > 300 then
    raise exception 'TIME_OFF_REASON_TOO_LONG' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.barbers b
    where b.id = p_barber_id and b.salon_id = p_salon_id
  ) then
    raise exception 'BARBER_NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  insert into public.barber_time_off (
    salon_id, barber_id, starts_at, ends_at, reason, created_by)
  values (
    p_salon_id, p_barber_id, p_starts_at, p_ends_at,
    nullif(trim(coalesce(p_reason, '')), ''), (select auth.uid()))
  returning id into v_id;

  select count(*) into v_conflicts
  from public.appointments a
  where a.salon_id = p_salon_id
    and a.barber_id = p_barber_id
    and a.status in ('pending', 'confirmed', 'reschedule_requested')
    and tstzrange(a.starts_at, a.blocked_until, '[)')
        && tstzrange(p_starts_at, p_ends_at, '[)');

  return jsonb_build_object(
    'id', v_id,
    'barber_id', p_barber_id,
    'starts_at', p_starts_at,
    'ends_at', p_ends_at,
    'reason', nullif(trim(coalesce(p_reason, '')), ''),
    'conflicting_appointments', v_conflicts);
end;
$function$;

create or replace function public.add_barber_time_off(
  p_salon_id uuid,
  p_barber_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_reason text default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.add_barber_time_off(
    p_salon_id, p_barber_id, p_starts_at, p_ends_at, p_reason);
$wrapper$;

create or replace function private.remove_barber_time_off(
  p_salon_id uuid,
  p_time_off_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'specialist']);
  v_deleted integer;
begin
  delete from public.barber_time_off t
  where t.id = p_time_off_id
    and t.salon_id = p_salon_id
    and (v_role in ('owner', 'manager')
         or t.barber_id = private.salon_member_barber_id(p_salon_id));
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$function$;

create or replace function public.remove_barber_time_off(
  p_salon_id uuid,
  p_time_off_id uuid
)
returns boolean
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.remove_barber_time_off(p_salon_id, p_time_off_id);
$wrapper$;

revoke all on function private.add_barber_time_off(uuid, uuid, timestamptz, timestamptz, text)
  from public, anon;
grant execute on function private.add_barber_time_off(uuid, uuid, timestamptz, timestamptz, text)
  to authenticated;
revoke all on function public.add_barber_time_off(uuid, uuid, timestamptz, timestamptz, text)
  from public, anon;
grant execute on function public.add_barber_time_off(uuid, uuid, timestamptz, timestamptz, text)
  to authenticated;
revoke all on function private.remove_barber_time_off(uuid, uuid)
  from public, anon;
grant execute on function private.remove_barber_time_off(uuid, uuid)
  to authenticated;
revoke all on function public.remove_barber_time_off(uuid, uuid)
  from public, anon;
grant execute on function public.remove_barber_time_off(uuid, uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 11. Server-side list / detail / events contract for the UI
-- ---------------------------------------------------------------------------
-- Keyset pagination: pass the last row's (starts_at, id) as cursor.
-- total_count is the full filtered count (same on every row), so the
-- UI can show "showing X of Y" instead of silently truncating.
-- Specialist callers are forced to their own appointments and get a
-- masked phone in lists; detail (own appointment) shows the full one.
create or replace function private.list_appointments(
  p_salon_id uuid,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_statuses text[] default null,
  p_barber_id uuid default null,
  p_search text default null,
  p_include_archived boolean default false,
  p_sort text default 'asc',
  p_limit integer default 50,
  p_cursor_starts_at timestamptz default null,
  p_cursor_id uuid default null
)
returns table (
  id uuid,
  booking_code text,
  client_id uuid,
  service_id uuid,
  barber_id uuid,
  barber_name text,
  customer_name text,
  customer_phone text,
  phone_masked boolean,
  starts_at timestamptz,
  ends_at timestamptz,
  blocked_until timestamptz,
  status text,
  service_name_ar_snapshot text,
  service_name_en_snapshot text,
  service_names_ar text[],
  price_sar_snapshot numeric,
  duration_minutes_snapshot integer,
  buffer_minutes_snapshot integer,
  source text,
  has_internal_note boolean,
  cancellation_reason text,
  archived_at timestamptz,
  created_at timestamptz,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  v_barber_id uuid := p_barber_id;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_sort text := case when p_sort = 'desc' then 'desc' else 'asc' end;
  v_search text := nullif(trim(coalesce(p_search, '')), '');
  v_search_digits text :=
    nullif(regexp_replace(coalesce(p_search, ''), '[^0-9]', '', 'g'), '');
  v_like text;
begin
  if v_role = 'specialist' then
    -- Null would mean "all barbers"; unlinked specialist sees nobody.
    v_barber_id := coalesce(
      private.salon_member_barber_id(p_salon_id),
      '00000000-0000-0000-0000-000000000000'::uuid);
  end if;
  if v_search is not null then
    v_search := left(v_search, 100);
    v_like := '%' || replace(replace(replace(
      v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  return query
  with filtered as (
    select a.*
    from public.appointments a
    where a.salon_id = p_salon_id
      and (p_from is null or a.starts_at >= p_from)
      and (p_to is null or a.starts_at < p_to)
      and (p_statuses is null
           or pg_catalog.array_length(p_statuses, 1) is null
           or a.status = any (p_statuses))
      and (v_barber_id is null or a.barber_id = v_barber_id)
      and (coalesce(p_include_archived, false)
           or a.archived_at is null)
      and (
        v_search is null
        or a.customer_name ilike v_like escape '\'
        or a.booking_code ilike v_like escape '\'
        -- Phone-digit search is front-desk only: for a specialist it
        -- would be a substring oracle defeating the masked phone.
        or (v_role <> 'specialist'
            and v_search_digits is not null
            and length(v_search_digits) >= 3
            and (a.customer_phone like '%' || v_search_digits || '%'
                 -- 0551… typed locally must match stored 966551…
                 or a.customer_phone like '%'
                    || regexp_replace(v_search_digits, '^0+', '')
                    || '%'))
      )
  ),
  counted as (
    select f.*, count(*) over () as total
    from filtered f
  )
  select
    c.id,
    c.booking_code::text,
    c.client_id,
    c.service_id,
    c.barber_id,
    b.display_name::text,
    c.customer_name::text,
    case when v_role = 'specialist'
         then private.mask_phone(c.customer_phone)
         else c.customer_phone end::text,
    (v_role = 'specialist'),
    c.starts_at,
    c.ends_at,
    c.blocked_until,
    c.status::text,
    c.service_name_ar_snapshot::text,
    c.service_name_en_snapshot::text,
    coalesce((
      select array_agg(i.service_name_ar_snapshot order by i.sort_order)
      from public.appointment_items i
      where i.appointment_id = c.id
    ), array[c.service_name_ar_snapshot])::text[],
    c.price_sar_snapshot,
    c.duration_minutes_snapshot,
    c.buffer_minutes_snapshot,
    c.source::text,
    (c.internal_note is not null),
    c.cancellation_reason::text,
    c.archived_at,
    c.created_at,
    c.total
  from counted c
  left join public.barbers b
    on b.id = c.barber_id and b.salon_id = c.salon_id
  where p_cursor_starts_at is null
     or p_cursor_id is null
     or (v_sort = 'asc'
         and (c.starts_at, c.id) > (p_cursor_starts_at, p_cursor_id))
     or (v_sort = 'desc'
         and (c.starts_at, c.id) < (p_cursor_starts_at, p_cursor_id))
  order by
    case when v_sort = 'asc' then c.starts_at end asc,
    case when v_sort = 'asc' then c.id end asc,
    case when v_sort = 'desc' then c.starts_at end desc,
    case when v_sort = 'desc' then c.id end desc
  limit v_limit;
end;
$function$;

create or replace function public.list_appointments(
  p_salon_id uuid,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_statuses text[] default null,
  p_barber_id uuid default null,
  p_search text default null,
  p_include_archived boolean default false,
  p_sort text default 'asc',
  p_limit integer default 50,
  p_cursor_starts_at timestamptz default null,
  p_cursor_id uuid default null
)
returns table (
  id uuid,
  booking_code text,
  client_id uuid,
  service_id uuid,
  barber_id uuid,
  barber_name text,
  customer_name text,
  customer_phone text,
  phone_masked boolean,
  starts_at timestamptz,
  ends_at timestamptz,
  blocked_until timestamptz,
  status text,
  service_name_ar_snapshot text,
  service_name_en_snapshot text,
  service_names_ar text[],
  price_sar_snapshot numeric,
  duration_minutes_snapshot integer,
  buffer_minutes_snapshot integer,
  source text,
  has_internal_note boolean,
  cancellation_reason text,
  archived_at timestamptz,
  created_at timestamptz,
  total_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select * from private.list_appointments(
    p_salon_id, p_from, p_to, p_statuses, p_barber_id, p_search,
    p_include_archived, p_sort, p_limit, p_cursor_starts_at, p_cursor_id);
$wrapper$;

revoke all on function private.list_appointments(uuid, timestamptz, timestamptz, text[], uuid, text, boolean, text, integer, timestamptz, uuid)
  from public, anon;
grant execute on function private.list_appointments(uuid, timestamptz, timestamptz, text[], uuid, text, boolean, text, integer, timestamptz, uuid)
  to authenticated;
revoke all on function public.list_appointments(uuid, timestamptz, timestamptz, text[], uuid, text, boolean, text, integer, timestamptz, uuid)
  from public, anon;
grant execute on function public.list_appointments(uuid, timestamptz, timestamptz, text[], uuid, text, boolean, text, integer, timestamptz, uuid)
  to authenticated;

-- Audit log for one appointment, role-scoped like the appointment.
-- actor_label is the member's barber display name when linked, else
-- their role; 'system' for lazy expiry / public creation. Emails are
-- never exposed here.
create or replace function private.list_appointment_events(
  p_salon_id uuid,
  p_appointment_id uuid
)
returns table (
  id uuid,
  event_kind text,
  from_status text,
  to_status text,
  reason text,
  metadata jsonb,
  actor_label text,
  actor_role text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
begin
  perform private.load_scoped_appointment(
    p_salon_id, p_appointment_id, v_role, false);
  return query
  select
    e.id,
    e.event_kind::text,
    e.from_status::text,
    e.to_status::text,
    e.reason::text,
    e.metadata,
    coalesce(b.display_name, sm.role, 'system')::text,
    sm.role::text,
    e.created_at
  from public.appointment_events e
  left join public.salon_members sm
    on sm.salon_id = e.salon_id and sm.user_id = e.actor_user_id
  left join public.barbers b
    on b.id = sm.barber_id and b.salon_id = e.salon_id
  where e.salon_id = p_salon_id
    and e.appointment_id = p_appointment_id
  order by e.created_at asc, e.id asc;
end;
$function$;

create or replace function public.list_appointment_events(
  p_salon_id uuid,
  p_appointment_id uuid
)
returns table (
  id uuid,
  event_kind text,
  from_status text,
  to_status text,
  reason text,
  metadata jsonb,
  actor_label text,
  actor_role text,
  created_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select * from private.list_appointment_events(
    p_salon_id, p_appointment_id);
$wrapper$;

revoke all on function private.list_appointment_events(uuid, uuid)
  from public, anon;
grant execute on function private.list_appointment_events(uuid, uuid)
  to authenticated;
revoke all on function public.list_appointment_events(uuid, uuid)
  from public, anon;
grant execute on function public.list_appointment_events(uuid, uuid)
  to authenticated;

-- Full detail: summary + client (notes included only when consent was
-- recorded; specialist only for their own appointment's client) +
-- payment block only for roles that may see payments.
create or replace function private.get_appointment_detail(
  p_salon_id uuid,
  p_appointment_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  v_appt public.appointments%rowtype;
  v_result jsonb;
begin
  v_appt := private.load_scoped_appointment(
    p_salon_id, p_appointment_id, v_role, false);
  v_result := private.appointment_summary(
    p_appointment_id, v_role = 'specialist');

  v_result := v_result || jsonb_build_object(
    'barber_name', (
      select b.display_name::text from public.barbers b
      where b.id = v_appt.barber_id and b.salon_id = p_salon_id),
    'client', (
      select jsonb_build_object(
        'id', c.id,
        'display_name', c.display_name,
        'phone_normalized', case when v_role = 'specialist'
          then private.mask_phone(c.phone_normalized)
          else c.phone_normalized end,
        'phone_masked', (v_role = 'specialist'),
        'preference_notes', case
          when c.notes_consent_at is not null
          then c.preference_notes else null end,
        'sensitivity_notes', case
          when c.notes_consent_at is not null
          then c.sensitivity_notes else null end,
        'notes_consent_at', c.notes_consent_at,
        'archived_at', c.archived_at,
        'anonymized_at', c.anonymized_at)
      from public.salon_clients c
      where c.id = v_appt.client_id and c.salon_id = p_salon_id)
  );

  if v_role in ('owner', 'manager', 'receptionist') then
    v_result := v_result || jsonb_build_object(
      'payment', jsonb_build_object(
        'is_paid', v_appt.is_paid,
        'paid_at', v_appt.paid_at,
        'paid_amount_sar', v_appt.paid_amount_sar,
        'payment_method', v_appt.payment_method));
  end if;

  return v_result;
end;
$function$;

create or replace function public.get_appointment_detail(
  p_salon_id uuid,
  p_appointment_id uuid
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select private.get_appointment_detail(p_salon_id, p_appointment_id);
$wrapper$;

revoke all on function private.get_appointment_detail(uuid, uuid)
  from public, anon;
grant execute on function private.get_appointment_detail(uuid, uuid)
  to authenticated;
revoke all on function public.get_appointment_detail(uuid, uuid)
  from public, anon;
grant execute on function public.get_appointment_detail(uuid, uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 12. Client record RPCs (the only door to salon_clients)
-- ---------------------------------------------------------------------------
-- List: front-desk roles see the salon's clients; a specialist only
-- clients who have at least one appointment with them, phone masked,
-- notes never in lists. Keyset by (display_name, id).
create or replace function private.list_clients(
  p_salon_id uuid,
  p_search text default null,
  p_include_archived boolean default false,
  p_limit integer default 50,
  p_cursor_name text default null,
  p_cursor_id uuid default null
)
returns table (
  id uuid,
  display_name text,
  phone_normalized text,
  phone_masked boolean,
  has_notes boolean,
  notes_consent_at timestamptz,
  archived_at timestamptz,
  appointments_count bigint,
  completed_count bigint,
  no_show_count bigint,
  last_visit_at timestamptz,
  next_appointment_at timestamptz,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  v_barber_id uuid := private.salon_member_barber_id(p_salon_id);
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_search text := nullif(trim(coalesce(p_search, '')), '');
  v_digits text :=
    nullif(regexp_replace(coalesce(p_search, ''), '[^0-9]', '', 'g'), '');
  v_like text;
begin
  if v_search is not null then
    v_search := left(v_search, 100);
    v_like := '%' || replace(replace(replace(
      v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  return query
  with visible as (
    select c.*
    from public.salon_clients c
    where c.salon_id = p_salon_id
      and c.anonymized_at is null
      and (coalesce(p_include_archived, false)
           or c.archived_at is null)
      and (
        v_role <> 'specialist'
        or exists (
          select 1 from public.appointments a
          where a.salon_id = p_salon_id
            and a.client_id = c.id
            and a.barber_id = v_barber_id
        )
      )
      and (
        v_search is null
        or c.display_name ilike v_like escape '\'
        -- Front-desk only (specialist substring oracle, see above).
        or (v_role <> 'specialist'
            and v_digits is not null and length(v_digits) >= 3
            and (c.phone_normalized like '%' || v_digits || '%'
                 or c.phone_normalized like '%'
                    || regexp_replace(v_digits, '^0+', '') || '%'))
      )
  ),
  counted as (
    select v.*, count(*) over () as total from visible v
  )
  select
    c.id,
    c.display_name::text,
    case when v_role = 'specialist'
         then private.mask_phone(c.phone_normalized)
         else c.phone_normalized end::text,
    (v_role = 'specialist'),
    (c.preference_notes is not null
     or c.sensitivity_notes is not null),
    c.notes_consent_at,
    c.archived_at,
    (select count(*) from public.appointments a
     where a.salon_id = p_salon_id and a.client_id = c.id
       and (v_role <> 'specialist' or a.barber_id = v_barber_id)),
    (select count(*) from public.appointments a
     where a.salon_id = p_salon_id and a.client_id = c.id
       and a.status = 'completed'
       and (v_role <> 'specialist' or a.barber_id = v_barber_id)),
    (select count(*) from public.appointments a
     where a.salon_id = p_salon_id and a.client_id = c.id
       and a.status = 'no_show'
       and (v_role <> 'specialist' or a.barber_id = v_barber_id)),
    (select max(a.starts_at) from public.appointments a
     where a.salon_id = p_salon_id and a.client_id = c.id
       and a.status = 'completed'
       and (v_role <> 'specialist' or a.barber_id = v_barber_id)),
    (select min(a.starts_at) from public.appointments a
     where a.salon_id = p_salon_id and a.client_id = c.id
       and a.status in ('pending', 'confirmed', 'reschedule_requested')
       and a.starts_at > now()
       and (v_role <> 'specialist' or a.barber_id = v_barber_id)),
    c.total
  from counted c
  where p_cursor_name is null
     or p_cursor_id is null
     or (c.display_name, c.id) > (p_cursor_name, p_cursor_id)
  order by c.display_name asc, c.id asc
  limit v_limit;
end;
$function$;

create or replace function public.list_clients(
  p_salon_id uuid,
  p_search text default null,
  p_include_archived boolean default false,
  p_limit integer default 50,
  p_cursor_name text default null,
  p_cursor_id uuid default null
)
returns table (
  id uuid,
  display_name text,
  phone_normalized text,
  phone_masked boolean,
  has_notes boolean,
  notes_consent_at timestamptz,
  archived_at timestamptz,
  appointments_count bigint,
  completed_count bigint,
  no_show_count bigint,
  last_visit_at timestamptz,
  next_appointment_at timestamptz,
  total_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select * from private.list_clients(
    p_salon_id, p_search, p_include_archived, p_limit,
    p_cursor_name, p_cursor_id);
$wrapper$;

revoke all on function private.list_clients(uuid, text, boolean, integer, text, uuid)
  from public, anon;
grant execute on function private.list_clients(uuid, text, boolean, integer, text, uuid)
  to authenticated;
revoke all on function public.list_clients(uuid, text, boolean, integer, text, uuid)
  from public, anon;
grant execute on function public.list_clients(uuid, text, boolean, integer, text, uuid)
  to authenticated;

-- One client + stats + recent appointments (specialist: only their own
-- appointments with this client, and only if at least one exists).
create or replace function private.get_client(
  p_salon_id uuid,
  p_client_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  v_barber_id uuid := private.salon_member_barber_id(p_salon_id);
  v_client public.salon_clients%rowtype;
begin
  select * into v_client
  from public.salon_clients c
  where c.id = p_client_id and c.salon_id = p_salon_id;
  if not found then
    raise exception 'CLIENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_role = 'specialist' and not exists (
    select 1 from public.appointments a
    where a.salon_id = p_salon_id
      and a.client_id = p_client_id
      and a.barber_id = v_barber_id
  ) then
    raise exception 'CLIENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'id', v_client.id,
    'salon_id', v_client.salon_id,
    'display_name', v_client.display_name,
    'phone_normalized', case when v_role = 'specialist'
      then private.mask_phone(v_client.phone_normalized)
      else v_client.phone_normalized end,
    'phone_masked', (v_role = 'specialist'),
    'preference_notes', case
      when v_client.notes_consent_at is not null
      then v_client.preference_notes else null end,
    'sensitivity_notes', case
      when v_client.notes_consent_at is not null
      then v_client.sensitivity_notes else null end,
    'notes_consent_at', v_client.notes_consent_at,
    'notes_consent_source', v_client.notes_consent_source,
    'archived_at', v_client.archived_at,
    'anonymized_at', v_client.anonymized_at,
    'created_at', v_client.created_at,
    'stats', jsonb_build_object(
      'appointments_count', (
        select count(*) from public.appointments a
        where a.salon_id = p_salon_id and a.client_id = p_client_id
          and (v_role <> 'specialist' or a.barber_id = v_barber_id)),
      'completed_count', (
        select count(*) from public.appointments a
        where a.salon_id = p_salon_id and a.client_id = p_client_id
          and a.status = 'completed'
          and (v_role <> 'specialist' or a.barber_id = v_barber_id)),
      'no_show_count', (
        select count(*) from public.appointments a
        where a.salon_id = p_salon_id and a.client_id = p_client_id
          and a.status = 'no_show'
          and (v_role <> 'specialist' or a.barber_id = v_barber_id)),
      'cancelled_count', (
        select count(*) from public.appointments a
        where a.salon_id = p_salon_id and a.client_id = p_client_id
          and a.status = 'cancelled'
          and (v_role <> 'specialist' or a.barber_id = v_barber_id))
    ),
    'recent_appointments', coalesce((
      select jsonb_agg(x.summary order by x.starts_at desc)
      from (
        select a.starts_at,
               private.appointment_summary(
                 a.id, v_role = 'specialist') as summary
        from public.appointments a
        where a.salon_id = p_salon_id and a.client_id = p_client_id
          and (v_role <> 'specialist' or a.barber_id = v_barber_id)
        order by a.starts_at desc
        limit 20
      ) x
    ), '[]'::jsonb)
  );
end;
$function$;

create or replace function public.get_client(
  p_salon_id uuid,
  p_client_id uuid
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select private.get_client(p_salon_id, p_client_id);
$wrapper$;

revoke all on function private.get_client(uuid, uuid) from public, anon;
grant execute on function private.get_client(uuid, uuid) to authenticated;
revoke all on function public.get_client(uuid, uuid) from public, anon;
grant execute on function public.get_client(uuid, uuid) to authenticated;

-- Preference/sensitivity notes. Storing either note requires explicit
-- consent in the same call (recorded with who/when/source); clearing
-- both notes never needs consent and also clears the consent record.
-- Front-desk roles only; specialists read but do not edit.
create or replace function private.update_client_notes(
  p_salon_id uuid,
  p_client_id uuid,
  p_preference_notes text,
  p_sensitivity_notes text,
  p_consent boolean default false,
  p_consent_source text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_pref text := nullif(trim(coalesce(p_preference_notes, '')), '');
  v_sens text := nullif(trim(coalesce(p_sensitivity_notes, '')), '');
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist']);
  if length(coalesce(v_pref, '')) > 2000
     or length(coalesce(v_sens, '')) > 2000
     or length(coalesce(p_consent_source, '')) > 120 then
    raise exception 'CLIENT_NOTES_TOO_LONG' using errcode = '22023';
  end if;
  if (v_pref is not null or v_sens is not null)
     and not coalesce(p_consent, false) then
    raise exception 'CLIENT_NOTES_CONSENT_REQUIRED'
      using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.salon_clients c
    where c.id = p_client_id and c.salon_id = p_salon_id
      and c.anonymized_at is null
  ) then
    raise exception 'CLIENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  update public.salon_clients
  set preference_notes = v_pref,
      sensitivity_notes = v_sens,
      notes_consent_at = case
        when v_pref is null and v_sens is null then null
        else now() end,
      notes_consent_by = case
        when v_pref is null and v_sens is null then null
        else (select auth.uid()) end,
      notes_consent_source = case
        when v_pref is null and v_sens is null then null
        else nullif(trim(coalesce(p_consent_source, '')), '') end,
      updated_at = now()
  where id = p_client_id and salon_id = p_salon_id;

  return private.get_client(p_salon_id, p_client_id);
end;
$function$;

create or replace function public.update_client_notes(
  p_salon_id uuid,
  p_client_id uuid,
  p_preference_notes text,
  p_sensitivity_notes text,
  p_consent boolean default false,
  p_consent_source text default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.update_client_notes(
    p_salon_id, p_client_id, p_preference_notes, p_sensitivity_notes,
    p_consent, p_consent_source);
$wrapper$;

revoke all on function private.update_client_notes(uuid, uuid, text, text, boolean, text)
  from public, anon;
grant execute on function private.update_client_notes(uuid, uuid, text, text, boolean, text)
  to authenticated;
revoke all on function public.update_client_notes(uuid, uuid, text, text, boolean, text)
  from public, anon;
grant execute on function public.update_client_notes(uuid, uuid, text, text, boolean, text)
  to authenticated;

-- Archive/unarchive a client record (front desk). Archived clients are
-- hidden from default lists; a new booking unarchives automatically.
create or replace function private.archive_client(
  p_salon_id uuid,
  p_client_id uuid,
  p_archived boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist']);
  update public.salon_clients
  set archived_at = case when coalesce(p_archived, true)
                         then coalesce(archived_at, now()) else null end,
      updated_at = now()
  where id = p_client_id and salon_id = p_salon_id
    and anonymized_at is null;
  if not found then
    raise exception 'CLIENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  return private.get_client(p_salon_id, p_client_id);
end;
$function$;

create or replace function public.archive_client(
  p_salon_id uuid,
  p_client_id uuid,
  p_archived boolean default true
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.archive_client(p_salon_id, p_client_id, p_archived);
$wrapper$;

revoke all on function private.archive_client(uuid, uuid, boolean)
  from public, anon;
grant execute on function private.archive_client(uuid, uuid, boolean)
  to authenticated;
revoke all on function public.archive_client(uuid, uuid, boolean)
  from public, anon;
grant execute on function public.archive_client(uuid, uuid, boolean)
  to authenticated;

-- Export everything held about one client (owner/manager only): the
-- record, all appointments with items, and their audit events. The UI
-- downloads this jsonb as-is; nothing is sent anywhere by the platform.
create or replace function private.export_client_data(
  p_salon_id uuid,
  p_client_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_client public.salon_clients%rowtype;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);
  select * into v_client
  from public.salon_clients c
  where c.id = p_client_id and c.salon_id = p_salon_id;
  if not found then
    raise exception 'CLIENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'exported_at', now(),
    'salon_id', p_salon_id,
    'client', jsonb_build_object(
      'id', v_client.id,
      'display_name', v_client.display_name,
      'phone_normalized', v_client.phone_normalized,
      'preference_notes', v_client.preference_notes,
      'sensitivity_notes', v_client.sensitivity_notes,
      'notes_consent_at', v_client.notes_consent_at,
      'notes_consent_source', v_client.notes_consent_source,
      'archived_at', v_client.archived_at,
      'anonymized_at', v_client.anonymized_at,
      'created_at', v_client.created_at),
    'appointments', coalesce((
      select jsonb_agg(
        private.appointment_summary(a.id) order by a.starts_at)
      from public.appointments a
      where a.salon_id = p_salon_id and a.client_id = p_client_id
    ), '[]'::jsonb),
    'appointment_events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'appointment_id', e.appointment_id,
        'event_kind', e.event_kind,
        'from_status', e.from_status,
        'to_status', e.to_status,
        'reason', e.reason,
        'created_at', e.created_at
      ) order by e.created_at)
      from public.appointment_events e
      join public.appointments a
        on a.id = e.appointment_id and a.salon_id = e.salon_id
      where e.salon_id = p_salon_id and a.client_id = p_client_id
    ), '[]'::jsonb)
  );
end;
$function$;

create or replace function public.export_client_data(
  p_salon_id uuid,
  p_client_id uuid
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select private.export_client_data(p_salon_id, p_client_id);
$wrapper$;

revoke all on function private.export_client_data(uuid, uuid)
  from public, anon;
grant execute on function private.export_client_data(uuid, uuid)
  to authenticated;
revoke all on function public.export_client_data(uuid, uuid)
  from public, anon;
grant execute on function public.export_client_data(uuid, uuid)
  to authenticated;

-- Deletion on the client's request (owner/manager, explicit confirm).
-- Scrubs identity everywhere it was copied: client row, appointment
-- name/phone/note, notification title/body/payload. Dates, statuses,
-- services and amounts stay so salon records remain coherent. Future
-- appointments of this client are cancelled with reason
-- 'client_deletion_request' first. Irreversible.
create or replace function private.anonymize_client(
  p_salon_id uuid,
  p_client_id uuid,
  p_confirm boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_cancelled integer;
  v_phone text;
  v_appt_ids uuid[];
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);
  if not coalesce(p_confirm, false) then
    raise exception 'ANONYMIZE_CONFIRM_REQUIRED' using errcode = '22023';
  end if;
  select c.phone_normalized into v_phone
  from public.salon_clients c
  where c.id = p_client_id and c.salon_id = p_salon_id
    and c.anonymized_at is null;
  if not found then
    raise exception 'CLIENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  update public.appointments
  set status = 'cancelled',
      cancellation_reason = 'client_deletion_request',
      cancelled_at = now(),
      cancelled_by = (select auth.uid()),
      updated_at = now()
  where salon_id = p_salon_id
    and client_id = p_client_id
    and status in ('pending', 'confirmed', 'reschedule_requested');
  get diagnostics v_cancelled = row_count;

  -- Every appointment carrying this identity, linked or not (captured
  -- before the phone is scrubbed below).
  select coalesce(array_agg(a.id), '{}'::uuid[]) into v_appt_ids
  from public.appointments a
  where a.salon_id = p_salon_id
    and (a.client_id = p_client_id
         or (v_phone is not null
             and private.normalize_phone(a.customer_phone) = v_phone));

  -- Privileged definer path: the guard allows name/phone scrubbing
  -- only when current_user is not anon/authenticated. Also scrub
  -- appointments never linked to the client row but carrying the same
  -- phone (legacy/invalid-format rows), and free-text cancellation
  -- reasons, which can contain the client's name or story.
  update public.appointments
  set customer_name = 'عميل محذوف',
      customer_phone = '000000000',
      customer_note = null,
      internal_note = null,
      cancellation_reason = case
        when cancellation_reason is null then null
        when cancellation_reason in
             ('expired_unconfirmed', 'client_deletion_request')
          then cancellation_reason
        else 'anonymized' end,
      updated_at = now()
  where salon_id = p_salon_id and id = any (v_appt_ids);

  -- Audit events copy the cancellation reason; scrub those too.
  update public.appointment_events e
  set reason = case
        when e.reason in
             ('expired_unconfirmed', 'client_deletion_request',
              'appointment_created')
          then e.reason
        else 'anonymized' end
  where e.salon_id = p_salon_id
    and e.appointment_id = any (v_appt_ids)
    and e.reason is not null;

  update public.notifications n
  set title = n.kind,
      body = n.kind,
      payload = (coalesce(n.payload, '{}'::jsonb)
                 - 'customer_name' - 'customer_phone')
  where n.salon_id = p_salon_id
    and n.appointment_id = any (v_appt_ids);

  update public.salon_clients
  set display_name = 'عميل محذوف',
      phone_normalized = null,
      preference_notes = null,
      sensitivity_notes = null,
      notes_consent_at = null,
      notes_consent_by = null,
      notes_consent_source = null,
      archived_at = coalesce(archived_at, now()),
      anonymized_at = now(),
      updated_at = now()
  where id = p_client_id and salon_id = p_salon_id;

  return jsonb_build_object(
    'id', p_client_id,
    'anonymized', true,
    'cancelled_future_appointments', v_cancelled);
end;
$function$;

create or replace function public.anonymize_client(
  p_salon_id uuid,
  p_client_id uuid,
  p_confirm boolean default false
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.anonymize_client(p_salon_id, p_client_id, p_confirm);
$wrapper$;

revoke all on function private.anonymize_client(uuid, uuid, boolean)
  from public, anon;
grant execute on function private.anonymize_client(uuid, uuid, boolean)
  to authenticated;
revoke all on function public.anonymize_client(uuid, uuid, boolean)
  from public, anon;
grant execute on function public.anonymize_client(uuid, uuid, boolean)
  to authenticated;

commit;
