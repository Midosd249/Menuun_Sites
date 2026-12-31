-- Menuun Sites / Ahmed fixes batch (2026-12-31): client-change
-- notifications + safe group booking.
-- Apply ONLY to the salons Supabase project ref kphypflbkbcvgcaupxxm.
-- Never apply to Menu_V3 / restaurants. Idempotent; NOT applied by
-- author (preview first, separate approval).
--
-- Section A: client reschedule/cancel reach the salon everywhere.
--   * Push: new kind client_rescheduled generated from
--     appointment_events (dedupe key = event id, so every move pushes
--     once and only once); payload text stays identity-free.
--   * Notification payloads enriched server-side (times, service,
--     participant label, group size, timezone) so the studio list and
--     alert window can show old -> new without extra queries.
-- Section B: group booking (root group + one child appointment per
--   person, 2..6). See docs/group-booking.md.
--
-- Code tolerates the pre-migration schema: group UI probes the slots
-- RPC and hides itself honestly when it is missing; notification copy
-- falls back to the generic lines when payload fields are absent.

begin;

-- [pglite:push]
-- ---------------------------------------------------------------------------
-- A1. Push outbox: allow client_rescheduled
-- ---------------------------------------------------------------------------
alter table private.push_outbox
  drop constraint if exists push_outbox_kind_check;
alter table private.push_outbox
  add constraint push_outbox_kind_check
  check (kind in ('booking_created', 'client_cancelled',
                  'client_rescheduled', 'reminder_due', 'test'));

-- A2. Push enqueue: booking_created + client_cancelled (existing),
-- honouring the group suppress flag (group RPC inserts ONE row).
create or replace function private.enqueue_push_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if coalesce(current_setting('menuun.suppress_appointment_notifications', true), '') = '1' then
    return new;
  end if;
  if tg_op = 'INSERT' and new.source = 'public_web' then
    insert into private.push_outbox (salon_id, kind, appointment_id, dedupe_key)
    values (new.salon_id, 'booking_created', new.id,
            'booking_created:' || new.id::text)
    on conflict (dedupe_key) do nothing;
  elsif tg_op = 'UPDATE'
        and new.status = 'cancelled'
        and old.status is distinct from 'cancelled'
        and private.current_actor_kind() = 'client_link' then
    insert into private.push_outbox (salon_id, kind, appointment_id, dedupe_key)
    values (new.salon_id, 'client_cancelled', new.id,
            'client_cancelled:' || new.id::text)
    on conflict (dedupe_key) do nothing;
  end if;
  return new;
end;
$function$;
revoke all on function private.enqueue_push_event()
  from public, anon, authenticated;
drop trigger if exists appointments_enqueue_push on public.appointments;
create trigger appointments_enqueue_push
  after insert or update of status on public.appointments
  for each row execute function private.enqueue_push_event();

-- A3. Client reschedule push, generated from the audit event itself:
-- the event id is the dedupe key, so retries/replays cannot double
-- push and a second move pushes again with its own key.
create or replace function private.enqueue_push_reschedule_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.event_kind = 'rescheduled'
     and new.actor_kind = 'client_link'
     and coalesce(current_setting('menuun.suppress_appointment_notifications', true), '') <> '1' then
    insert into private.push_outbox (salon_id, kind, appointment_id, dedupe_key)
    values (new.salon_id, 'client_rescheduled', new.appointment_id,
            'client_rescheduled:' || new.id::text)
    on conflict (dedupe_key) do nothing;
  end if;
  return new;
end;
$function$;
revoke all on function private.enqueue_push_reschedule_event()
  from public, anon, authenticated;
drop trigger if exists appointment_events_enqueue_push_reschedule
  on public.appointment_events;
create trigger appointment_events_enqueue_push_reschedule
  after insert on public.appointment_events
  for each row execute function private.enqueue_push_reschedule_event();

-- A4. Notification payload enrichment (server-written facts only).
-- Existing payload keys (old_starts_at/new_starts_at from the
-- reschedule RPC) are preserved; enrichment adds the rest.
create or replace function private.normalize_notification_payload()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_appt public.appointments%rowtype;
  v_timezone text;
  v_group_size integer;
begin
  new.payload := coalesce(new.payload, '{}'::jsonb)
    || jsonb_build_object('salon_id', new.salon_id);

  if new.appointment_id is not null then
    select * into v_appt from public.appointments a
    where a.id = new.appointment_id and a.salon_id = new.salon_id;
    if found then
      select s.timezone into v_timezone
      from public.salons s where s.id = new.salon_id;
      if v_appt.group_id is not null then
        select count(*) into v_group_size
        from public.appointments g
        where g.group_id = v_appt.group_id
          and g.status in ('pending', 'confirmed', 'reschedule_requested');
      end if;
      new.payload := new.payload || jsonb_build_object(
        'appointment_id', new.appointment_id,
        'customer_name', v_appt.customer_name,
        'status', v_appt.status,
        'starts_at', v_appt.starts_at,
        'ends_at', v_appt.ends_at,
        'service_name_ar', v_appt.service_name_ar_snapshot,
        'service_name_en', v_appt.service_name_en_snapshot,
        'participant_label', v_appt.participant_label,
        'group_id', v_appt.group_id,
        'group_size', v_group_size,
        'timezone', v_timezone
      );
    end if;
  end if;

  if new.user_id is not null and new.locale is null then
    select p.locale into new.locale
    from private.user_profiles p
    where p.user_id = new.user_id;
    new.locale := coalesce(new.locale, 'ar');
  end if;

  if new.kind in (
    'appointment_created', 'appointment_updated',
    'team_invitation_accepted', 'team_role_changed', 'slug_changed',
    'appointment_client_cancelled', 'appointment_client_rescheduled'
  ) then
    new.title := new.kind;
    new.body := new.kind;
  end if;

  return new;
end;
$function$;
revoke all on function private.normalize_notification_payload()
  from public, anon, authenticated;
drop trigger if exists notifications_structured_payload
  on public.notifications;
create trigger notifications_structured_payload
  before insert on public.notifications
  for each row execute function private.normalize_notification_payload();

-- A5. Specialist/lifecycle fan-out honour the group suppress flag
-- (bodies identical to batch 4 apart from the guard).
create or replace function private.notify_appointment_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_kind text;
begin
  if tg_op = 'INSERT' then
    return new;
  end if;
  if coalesce(current_setting('menuun.suppress_appointment_notifications', true), '') = '1' then
    return new;
  end if;
  if new.status is distinct from old.status then
    if private.current_actor_kind() = 'client_link'
       and new.status = 'confirmed' then
      return new;
    end if;
    v_kind := case
      when private.current_actor_kind() = 'client_link'
           and new.status = 'cancelled'
      then 'appointment_client_cancelled'
      else 'appointment_updated' end;
    insert into public.notifications
      (salon_id, user_id, kind, title, body, appointment_id, payload)
    select distinct on (sm.user_id)
      new.salon_id, sm.user_id, v_kind, v_kind, v_kind, new.id,
      jsonb_build_object(
        'appointment_id', new.id,
        'status', new.status,
        'customer_name', new.customer_name,
        'actor_kind', private.current_actor_kind())
    from public.salon_members sm
    where sm.salon_id = new.salon_id
      and sm.is_active
      and sm.role in ('owner', 'manager', 'receptionist')
    order by sm.user_id;
  end if;
  return new;
end;
$function$;
revoke all on function private.notify_appointment_lifecycle()
  from public, anon, authenticated;
drop trigger if exists appointments_notify_lifecycle
  on public.appointments;
create trigger appointments_notify_lifecycle
  after insert or update of status on public.appointments
  for each row execute function private.notify_appointment_lifecycle();

create or replace function private.notify_specialist_appointment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_kind text;
begin
  if new.barber_id is null then
    return new;
  end if;
  if coalesce(current_setting('menuun.suppress_appointment_notifications', true), '') = '1' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    v_kind := 'appointment_created';
  elsif new.status is distinct from old.status
     or new.barber_id is distinct from old.barber_id then
    if private.current_actor_kind() = 'client_link'
       and new.status = 'confirmed'
       and new.barber_id is not distinct from old.barber_id then
      return new;
    end if;
    v_kind := case
      when private.current_actor_kind() = 'client_link'
           and new.status = 'cancelled'
      then 'appointment_client_cancelled'
      else 'appointment_updated' end;
  else
    return new;
  end if;

  insert into public.notifications
    (salon_id, user_id, kind, title, body, appointment_id, payload)
  select distinct on (sm.user_id)
    new.salon_id, sm.user_id, v_kind, v_kind, v_kind, new.id,
    jsonb_build_object(
      'appointment_id', new.id,
      'status', new.status,
      'customer_name', new.customer_name,
      'actor_kind', private.current_actor_kind()
    )
  from public.salon_members sm
  where sm.salon_id = new.salon_id
    and sm.is_active
    and sm.role = 'specialist'
    and sm.barber_id = new.barber_id
    and sm.user_id is distinct from (select auth.uid())
    and not exists (
      select 1 from public.salon_members other
      where other.salon_id = new.salon_id
        and other.user_id = sm.user_id
        and other.is_active
        and other.role in ('owner', 'manager', 'receptionist')
    )
    and not (
      v_kind = 'appointment_created'
      and exists (
        select 1 from public.notifications n
        where n.appointment_id = new.id
          and n.user_id = sm.user_id
          and n.kind = 'appointment_created'
      )
    )
  order by sm.user_id;

  return new;
end;
$function$;
revoke all on function private.notify_specialist_appointment()
  from public, anon, authenticated;
drop trigger if exists appointments_notify_specialist
  on public.appointments;
create trigger appointments_notify_specialist
  after insert or update of status, barber_id on public.appointments
  for each row execute function private.notify_specialist_appointment();
-- [/pglite:push]

-- [pglite:group]
-- ---------------------------------------------------------------------------
-- B1. Group root + child columns
-- ---------------------------------------------------------------------------
create table if not exists public.appointment_groups (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons (id) on delete cascade,
  mode text not null check (mode in ('parallel', 'sequential', 'fastest')),
  mode_used text check (mode_used in ('parallel', 'sequential')),
  responsible_name text not null
    check (length(trim(responsible_name)) between 2 and 120),
  responsible_phone text not null,
  participant_count integer not null check (participant_count between 2 and 6),
  total_price_sar numeric(10, 2) not null default 0
    check (total_price_sar >= 0),
  idempotency_key text check (
    idempotency_key is null or length(idempotency_key) between 8 and 80),
  request_fingerprint text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (salon_id, id)
);
create unique index if not exists appointment_groups_idempotency_idx
  on public.appointment_groups (salon_id, responsible_phone, idempotency_key)
  where idempotency_key is not null;
create index if not exists appointment_groups_salon_created_idx
  on public.appointment_groups (salon_id, created_at desc);
alter table public.appointment_groups enable row level security;
revoke all on table public.appointment_groups from public, anon, authenticated;
-- Never the responsible phone or idempotency key through the API:
-- column-level grant excludes both, and only front-desk roles read.
grant select (id, salon_id, mode, mode_used, responsible_name,
              participant_count, total_price_sar, created_at, updated_at)
  on public.appointment_groups to authenticated;
drop policy if exists appointment_groups_read_by_member
  on public.appointment_groups;
create policy appointment_groups_read_by_member
  on public.appointment_groups for select to authenticated
  using (exists (
    select 1 from public.salon_members sm
    where sm.salon_id = appointment_groups.salon_id
      and sm.user_id = (select auth.uid()) and sm.is_active
      and sm.role in ('owner', 'manager', 'receptionist')));

alter table public.appointments
  add column if not exists group_id uuid,
  add column if not exists group_position integer
    check (group_position is null or group_position between 0 and 5),
  add column if not exists participant_label text
    check (participant_label is null
           or length(trim(participant_label)) between 1 and 60);
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.appointments'::regclass
      and conname = 'appointments_group_fk'
  ) then
    alter table public.appointments
      add constraint appointments_group_fk
      foreign key (salon_id, group_id)
      references public.appointment_groups (salon_id, id)
      on delete restrict;
  end if;
end $$;
create index if not exists appointments_group_idx
  on public.appointments (group_id, group_position)
  where group_id is not null;
grant select (group_id, group_position, participant_label)
  on public.appointments to authenticated;

-- Parallel group children share responsible phone + start time by
-- design; the batch-8 pending-idempotency index must distinguish
-- them by specialist. A true duplicate (same phone, time AND
-- specialist) is still blocked; flood caps still guard volume.
drop index if exists public.appointments_public_pending_idempotency_idx;
create unique index appointments_public_pending_idempotency_idx
  on public.appointments (
    salon_id, customer_phone, starts_at,
    coalesce(barber_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where source = 'public_web' and status = 'pending';

-- B2. Availability excluding a whole group (reschedule planning).
-- Mirrors private.barber_available; the exclusion constraint remains
-- the final arbiter at write time.
create or replace function private.barber_available_excluding_group(
  p_salon_id uuid,
  p_barber_id uuid,
  p_starts_at timestamptz,
  p_blocked_until timestamptz,
  p_exclude_group_id uuid default null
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
    return false;
  end if;
  if exists (
    select 1 from public.barber_time_off t
    where t.salon_id = p_salon_id and t.barber_id = p_barber_id
      and tstzrange(t.starts_at, t.ends_at, '[)')
          && tstzrange(p_starts_at, p_blocked_until, '[)')
  ) then
    return false;
  end if;
  if exists (
    select 1 from public.appointments a
    where a.salon_id = p_salon_id and a.barber_id = p_barber_id
      and a.status in ('pending', 'confirmed', 'reschedule_requested')
      and (p_exclude_group_id is null
           or a.group_id is distinct from p_exclude_group_id)
      and tstzrange(a.starts_at, a.blocked_until, '[)')
          && tstzrange(p_starts_at, p_blocked_until, '[)')
  ) then
    return false;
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
    where h.salon_id = p_salon_id and h.weekday = v_weekday
      and not h.is_closed
      and h.opens_at is not null and h.closes_at is not null
      and v_start_local::time >= h.opens_at
      and v_end_local::time <= h.closes_at
  ) then
    return false;
  end if;
  if exists (
    select 1 from public.barber_weekly_hours w
    where w.salon_id = p_salon_id and w.barber_id = p_barber_id
  ) and not exists (
    select 1 from public.barber_weekly_hours w
    where w.salon_id = p_salon_id and w.barber_id = p_barber_id
      and w.weekday = v_weekday and not w.is_off
      and w.opens_at is not null and w.closes_at is not null
      and v_start_local::time >= w.opens_at
      and v_end_local::time <= w.closes_at
  ) then
    return false;
  end if;
  return true;
end;
$function$;
revoke all on function private.barber_available_excluding_group(
  uuid, uuid, timestamptz, timestamptz, uuid)
  from public, anon, authenticated;

-- B3. Participant parsing/validation. Labels are optional free text
-- (e.g. "ابني") capped at 60 chars; no child identity data is asked.
drop function if exists private.group_participants(jsonb);
create or replace function private.group_participants(
  p_participants jsonb,
  p_allow_single boolean default false
)
returns table (pos integer, service_id uuid, label text)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_count integer;
begin
  if p_participants is null
     or pg_catalog.jsonb_typeof(p_participants) <> 'array' then
    raise exception 'INVALID_GROUP_PARTICIPANTS' using errcode = '22023';
  end if;
  v_count := pg_catalog.jsonb_array_length(p_participants);
  -- Public creation requires 2..6; managing an existing group after
  -- a partial cancel may legitimately have ONE person left.
  if v_count not between (case when p_allow_single then 1 else 2 end) and 6 then
    raise exception 'INVALID_GROUP_SIZE' using errcode = '22023';
  end if;
  return query
  select (item.ord - 1)::integer,
         (item.value ->> 'service_id')::uuid,
         nullif(left(trim(coalesce(item.value ->> 'label', '')), 60), '')
  from pg_catalog.jsonb_array_elements(p_participants)
    with ordinality as item(value, ord);
exception
  when invalid_text_representation then
    raise exception 'INVALID_GROUP_PARTICIPANTS' using errcode = '22023';
end;
$function$;
revoke all on function private.group_participants(jsonb, boolean)
  from public, anon, authenticated;

-- B4. Exact parallel matching (backtracking): every participant gets
-- a DIFFERENT specialist who offers their service and is free for
-- the whole blocked span. Returns assignments jsonb or null.
create or replace function private.group_match_parallel(
  p_salon_id uuid,
  p_parts jsonb,          -- [{pos,service_id,label,duration,buffer,price}]
  p_starts_at timestamptz,
  p_exclude_group_id uuid,
  p_used uuid[] default array[]::uuid[]
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_part jsonb := p_parts -> 0;
  v_rest jsonb;
  v_barber record;
  v_tail jsonb;
  v_blocked timestamptz;
begin
  if v_part is null then
    return '[]'::jsonb;
  end if;
  select coalesce(pg_catalog.jsonb_agg(e.value order by e.ord), '[]'::jsonb)
    into v_rest
  from pg_catalog.jsonb_array_elements(p_parts)
    with ordinality as e(value, ord)
  where e.ord > 1;
  v_blocked := p_starts_at + pg_catalog.make_interval(
    mins => (v_part ->> 'duration')::integer
          + (v_part ->> 'buffer')::integer);
  for v_barber in
    select b.id, b.display_name::text as display_name
    from public.barbers b
    where b.salon_id = p_salon_id and b.is_active
      and not (b.id = any (p_used))
      and private.barber_offers_services(
            p_salon_id, b.id, array[(v_part ->> 'service_id')::uuid])
      and private.barber_available_excluding_group(
            p_salon_id, b.id, p_starts_at, v_blocked, p_exclude_group_id)
    order by b.sort_order, b.id
  loop
    v_tail := private.group_match_parallel(
      p_salon_id, v_rest, p_starts_at, p_exclude_group_id,
      p_used || v_barber.id);
    if v_tail is not null then
      return pg_catalog.jsonb_build_array(jsonb_build_object(
        'position', (v_part ->> 'pos')::integer,
        'service_id', v_part ->> 'service_id',
        'label', v_part -> 'label',
        'barber_id', v_barber.id,
        'barber_name', v_barber.display_name,
        'starts_at', p_starts_at,
        'ends_at', p_starts_at + pg_catalog.make_interval(
          mins => (v_part ->> 'duration')::integer),
        'price_sar', (v_part ->> 'price')::numeric,
        'duration_minutes', (v_part ->> 'duration')::integer
      )) || v_tail;
    end if;
  end loop;
  return null;
end;
$function$;
revoke all on function private.group_match_parallel(
  uuid, jsonb, timestamptz, uuid, uuid[])
  from public, anon, authenticated;

-- B5. Plan a group at a start time. Returns
-- {mode_used, starts_at, ends_at, total_price_sar, assignments:[...]}
-- or null when no exact plan exists. 'fastest' = earlier group end
-- of parallel vs sequential-single-specialist (hybrid deferred).
drop function if exists private.group_plan(
  uuid, jsonb, text, uuid, timestamptz, uuid);
create or replace function private.group_plan(
  p_salon_id uuid,
  p_participants jsonb,
  p_mode text,
  p_barber_id uuid,
  p_starts_at timestamptz,
  p_exclude_group_id uuid default null,
  p_allow_single boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_parts jsonb;
  v_total numeric;
  v_parallel jsonb;
  v_sequential jsonb;
  v_barber record;
  v_cursor timestamptz;
  v_assignments jsonb;
  v_part jsonb;
begin
  if p_mode not in ('parallel', 'sequential', 'fastest') then
    raise exception 'INVALID_GROUP_MODE' using errcode = '22023';
  end if;
  select pg_catalog.jsonb_agg(jsonb_build_object(
           'pos', gp.pos, 'service_id', gp.service_id, 'label', gp.label,
           'duration', s.duration_minutes, 'buffer', s.buffer_minutes,
           'price', s.price_sar) order by gp.pos),
         sum(s.price_sar)
    into v_parts, v_total
  from private.group_participants(p_participants, p_allow_single) gp
  join public.services s
    on s.id = gp.service_id and s.salon_id = p_salon_id and s.is_active;
  if v_parts is null
     or pg_catalog.jsonb_array_length(v_parts)
        <> pg_catalog.jsonb_array_length(p_participants) then
    raise exception 'SERVICE_NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  if p_mode in ('parallel', 'fastest') and p_barber_id is null then
    v_parallel := private.group_match_parallel(
      p_salon_id, v_parts, p_starts_at, p_exclude_group_id);
  end if;

  if p_mode in ('sequential', 'fastest') or p_barber_id is not null then
    -- One specialist for everyone, back to back (buffers between).
    for v_barber in
      select b.id, b.display_name::text as display_name
      from public.barbers b
      where b.salon_id = p_salon_id and b.is_active
        and (p_barber_id is null or b.id = p_barber_id)
        and private.barber_offers_services(
              p_salon_id, b.id,
              (select array_agg((e.value ->> 'service_id')::uuid)
               from pg_catalog.jsonb_array_elements(v_parts) e))
      order by b.sort_order, b.id
    loop
      v_cursor := p_starts_at;
      v_assignments := '[]'::jsonb;
      for v_part in
        select e.value from pg_catalog.jsonb_array_elements(v_parts) e
      loop
        if not private.barber_available_excluding_group(
             p_salon_id, v_barber.id, v_cursor,
             v_cursor + pg_catalog.make_interval(
               mins => (v_part ->> 'duration')::integer
                     + (v_part ->> 'buffer')::integer),
             p_exclude_group_id) then
          v_assignments := null;
          exit;
        end if;
        v_assignments := v_assignments || jsonb_build_object(
          'position', (v_part ->> 'pos')::integer,
          'service_id', v_part ->> 'service_id',
          'label', v_part -> 'label',
          'barber_id', v_barber.id,
          'barber_name', v_barber.display_name,
          'starts_at', v_cursor,
          'ends_at', v_cursor + pg_catalog.make_interval(
            mins => (v_part ->> 'duration')::integer),
          'price_sar', (v_part ->> 'price')::numeric,
          'duration_minutes', (v_part ->> 'duration')::integer);
        v_cursor := v_cursor + pg_catalog.make_interval(
          mins => (v_part ->> 'duration')::integer
                + (v_part ->> 'buffer')::integer);
      end loop;
      if v_assignments is not null then
        v_sequential := v_assignments;
        exit;
      end if;
    end loop;
  end if;

  if p_mode = 'parallel' and p_barber_id is null then
    if v_parallel is null then return null; end if;
    return jsonb_build_object(
      'mode_used', 'parallel', 'starts_at', p_starts_at,
      'ends_at', (select max((e.value ->> 'ends_at')::timestamptz)
                  from pg_catalog.jsonb_array_elements(v_parallel) e),
      'total_price_sar', v_total, 'assignments', v_parallel);
  end if;
  if p_mode = 'sequential' or p_barber_id is not null then
    if v_sequential is null then return null; end if;
    return jsonb_build_object(
      'mode_used', 'sequential', 'starts_at', p_starts_at,
      'ends_at', (select max((e.value ->> 'ends_at')::timestamptz)
                  from pg_catalog.jsonb_array_elements(v_sequential) e),
      'total_price_sar', v_total, 'assignments', v_sequential);
  end if;
  -- fastest
  if v_parallel is null and v_sequential is null then
    return null;
  end if;
  if v_sequential is null
     or (v_parallel is not null
         and (select max((e.value ->> 'ends_at')::timestamptz)
              from pg_catalog.jsonb_array_elements(v_parallel) e)
             <= (select max((e.value ->> 'ends_at')::timestamptz)
                 from pg_catalog.jsonb_array_elements(v_sequential) e)) then
    return jsonb_build_object(
      'mode_used', 'parallel', 'starts_at', p_starts_at,
      'ends_at', (select max((e.value ->> 'ends_at')::timestamptz)
                  from pg_catalog.jsonb_array_elements(v_parallel) e),
      'total_price_sar', v_total, 'assignments', v_parallel);
  end if;
  return jsonb_build_object(
    'mode_used', 'sequential', 'starts_at', p_starts_at,
    'ends_at', (select max((e.value ->> 'ends_at')::timestamptz)
                from pg_catalog.jsonb_array_elements(v_sequential) e),
    'total_price_sar', v_total, 'assignments', v_sequential);
end;
$function$;
revoke all on function private.group_plan(
  uuid, jsonb, text, uuid, timestamptz, uuid, boolean)
  from public, anon, authenticated;

-- B6. One notification set per group event (front desk + assigned
-- specialists, one row per person).
create or replace function private.notify_group_event(
  p_salon_id uuid,
  p_root_appointment_id uuid,
  p_kind text,
  p_payload jsonb,
  p_barber_ids uuid[] default array[]::uuid[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  insert into public.notifications
    (salon_id, user_id, kind, title, body, appointment_id, payload)
  select distinct on (sm.user_id)
    p_salon_id, sm.user_id, p_kind, p_kind, p_kind,
    p_root_appointment_id, coalesce(p_payload, '{}'::jsonb)
  from public.salon_members sm
  where sm.salon_id = p_salon_id and sm.is_active
    and (sm.role in ('owner', 'manager', 'receptionist')
         or (sm.role = 'specialist' and sm.barber_id = any (p_barber_ids)))
  order by sm.user_id;
end;
$function$;
revoke all on function private.notify_group_event(uuid, uuid, text, jsonb, uuid[])
  from public, anon, authenticated;

-- B7. Public group slots: real plans on the 30-minute grid.
create or replace function private.get_public_group_slots(
  p_salon_slug text,
  p_participants jsonb,
  p_mode text,
  p_date date,
  p_barber_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_salon public.salons%rowtype;
  v_local_today date;
  v_slots jsonb := '[]'::jsonb;
  v_candidate timestamptz;
  v_plan jsonb;
  v_hours record;
begin
  select * into v_salon from public.salons s
  where s.slug = lower(trim(coalesce(p_salon_slug, '')))
    and s.is_active and s.is_published;
  if not found then
    raise exception 'SALON_NOT_AVAILABLE' using errcode = 'P0002';
  end if;
  perform private.expire_stale_pending(v_salon.id);
  -- Rate-limit the anonymous planner: 60 slot queries/hour/IP/salon.
  declare
    v_ip text := private.request_client_ip();
    v_ip_hash text;
  begin
    if v_ip is not null then
      v_ip_hash := private.hash_client_ip(
        'group-slots:' || v_salon.id::text, v_ip);
      if (select count(*) from private.booking_rate_events e
          where e.salon_id = v_salon.id and e.ip_hash = v_ip_hash
            and e.created_at > now() - interval '1 hour') >= 60 then
        raise exception 'BOOKING_RATE_LIMITED' using errcode = '54000';
      end if;
      insert into private.booking_rate_events (salon_id, ip_hash)
      values (v_salon.id, v_ip_hash);
    end if;
  end;
  v_local_today := (now() at time zone v_salon.timezone)::date;
  if p_date is null or p_date < v_local_today
     or p_date > v_local_today + 90 then
    raise exception 'INVALID_AVAILABILITY_DATE' using errcode = '22023';
  end if;
  select * into v_hours from public.business_hours h
  where h.salon_id = v_salon.id
    and h.weekday = extract(dow from p_date)::smallint
    and not h.is_closed and h.opens_at is not null
    and h.closes_at is not null and h.closes_at > h.opens_at;
  if not found then
    return jsonb_build_object('ok', true, 'date', p_date, 'slots', '[]'::jsonb);
  end if;
  for v_candidate in
    select (slot.local_start at time zone v_salon.timezone)
    from pg_catalog.generate_series(
      p_date::timestamp + v_hours.opens_at,
      p_date::timestamp + v_hours.closes_at - interval '15 minutes',
      interval '30 minutes') as slot(local_start)
  loop
    if v_candidate <= now()
       or v_candidate > now() + interval '90 days' then
      continue;
    end if;
    v_plan := private.group_plan(
      v_salon.id, p_participants, p_mode, p_barber_id, v_candidate);
    if v_plan is not null then
      v_slots := v_slots || (v_plan || jsonb_build_object(
        'participant_count', pg_catalog.jsonb_array_length(p_participants)));
    end if;
    if pg_catalog.jsonb_array_length(v_slots) >= 40 then
      exit;
    end if;
  end loop;
  return jsonb_build_object(
    'ok', true, 'date', p_date, 'timezone', v_salon.timezone::text,
    'slots', v_slots);
end;
$function$;
create or replace function public.get_public_group_slots(
  p_salon_slug text, p_participants jsonb, p_mode text, p_date date,
  p_barber_id uuid default null
)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.get_public_group_slots(
    p_salon_slug, p_participants, p_mode, p_date, p_barber_id);
$wrapper$;
revoke all on function private.get_public_group_slots(text, jsonb, text, date, uuid)
  from public;
grant execute on function private.get_public_group_slots(text, jsonb, text, date, uuid)
  to anon, authenticated;
revoke all on function public.get_public_group_slots(text, jsonb, text, date, uuid)
  from public;
grant execute on function public.get_public_group_slots(text, jsonb, text, date, uuid)
  to anon, authenticated;

-- B8. Atomic group booking: root + one child per person, all or
-- nothing (single transaction; exclusion constraint arbitrates).
-- One flood check, one deposit (root child), one notification set,
-- one push, one manage token (on the root child).
create or replace function private.request_group_appointment(
  p_salon_slug text,
  p_participants jsonb,
  p_mode text,
  p_barber_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_starts_at timestamptz,
  p_customer_note text default null,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_salon public.salons%rowtype;
  v_phone text := private.normalize_phone(p_customer_phone);
  v_plan jsonb;
  v_group_id uuid;
  v_existing public.appointment_groups%rowtype;
  v_assignment jsonb;
  v_child_id uuid;
  v_root_id uuid;
  v_children jsonb := '[]'::jsonb;
  v_barber_ids uuid[] := array[]::uuid[];
  v_issued jsonb;
  v_fingerprint text := md5(jsonb_build_object(
    'participants', p_participants, 'mode', p_mode,
    'barber_id', p_barber_id, 'name', trim(coalesce(p_customer_name, '')),
    'starts_at', p_starts_at,
    'note', coalesce(p_customer_note, ''))::text);
begin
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
  if p_idempotency_key is not null
     and length(p_idempotency_key) not between 8 and 80 then
    raise exception 'INVALID_IDEMPOTENCY_KEY' using errcode = '22023';
  end if;
  select * into v_salon from public.salons s
  where s.slug = lower(trim(coalesce(p_salon_slug, '')))
    and s.is_active and s.is_published;
  if not found then
    raise exception 'SALON_NOT_AVAILABLE' using errcode = 'P0002';
  end if;
  if p_starts_at is null or p_starts_at <= now()
     or p_starts_at > now() + interval '90 days' then
    raise exception 'INVALID_APPOINTMENT_TIME' using errcode = '22023';
  end if;

  -- Serialize retries of the same request; replay returns the same
  -- group with a rotated manage token (possession of the client-
  -- generated key + phone proves the same client session).
  if p_idempotency_key is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'menuun:group:' || v_salon.id::text || ':' || v_phone || ':'
      || p_idempotency_key, 0));
    select * into v_existing from public.appointment_groups g
    where g.salon_id = v_salon.id
      and g.responsible_phone = v_phone
      and g.idempotency_key = p_idempotency_key;
    if found then
      -- Replay is only the SAME request retried promptly: same
      -- payload fingerprint, within 24h, group still has an active
      -- future child. Anything else is a key-reuse error, never a
      -- fake success with a fresh token.
      if v_existing.request_fingerprint is not null
         and v_existing.request_fingerprint <> v_fingerprint then
        raise exception 'IDEMPOTENCY_PAYLOAD_MISMATCH'
          using errcode = '22023';
      end if;
      if v_existing.created_at < now() - interval '24 hours'
         or not exists (
           select 1 from public.appointments a
           where a.group_id = v_existing.id
             and a.status in ('pending', 'confirmed',
                              'reschedule_requested')
             and a.starts_at > now()) then
        raise exception 'IDEMPOTENCY_REPLAY_EXPIRED'
          using errcode = '22023';
      end if;
      select a.id into v_root_id from public.appointments a
      where a.group_id = v_existing.id
      order by a.group_position limit 1;
      v_issued := private.issue_manage_token(v_root_id);
      -- Original times/participants, not the retry's slot.
      return jsonb_build_object(
        'ok', true, 'idempotent_replay', true,
        'group_id', v_existing.id,
        'appointment_id', v_root_id,
        'booking_code', (select a.booking_code
                         from public.appointments a where a.id = v_root_id),
        'starts_at', (select min(a.starts_at)
                      from public.appointments a
                      where a.group_id = v_existing.id),
        'ends_at', (select max(a.ends_at)
                    from public.appointments a
                    where a.group_id = v_existing.id),
        'participants', coalesce((
          select pg_catalog.jsonb_agg(jsonb_build_object(
            'appointment_id', a.id, 'position', a.group_position,
            'label', a.participant_label, 'service_id', a.service_id,
            'barber_id', a.barber_id,
            'barber_name', (select b.display_name::text
                            from public.barbers b where b.id = a.barber_id),
            'starts_at', a.starts_at, 'ends_at', a.ends_at,
            'price_sar', a.price_sar_snapshot,
            'service_name_ar', a.service_name_ar_snapshot,
            'service_name_en', a.service_name_en_snapshot)
            order by a.group_position)
          from public.appointments a
          where a.group_id = v_existing.id), '[]'::jsonb),
        'total_price_sar', v_existing.total_price_sar,
        'participant_count', v_existing.participant_count,
        'mode_used', v_existing.mode_used) || v_issued;
    end if;
  end if;

  perform private.expire_stale_pending(v_salon.id);
  -- Flood: ONE request counts once; pending capacity counts persons
  -- (check_booking_flood is group-aware below).
  perform private.check_booking_flood(
    v_salon.id, v_phone,
    pg_catalog.jsonb_array_length(p_participants));

  v_plan := private.group_plan(
    v_salon.id, p_participants, p_mode, p_barber_id, p_starts_at);
  if v_plan is null then
    raise exception 'APPOINTMENT_CONFLICT' using errcode = '23P01';
  end if;

  insert into public.appointment_groups (
    salon_id, mode, mode_used, responsible_name, responsible_phone,
    participant_count, total_price_sar, idempotency_key,
    request_fingerprint)
  values (
    v_salon.id, p_mode, v_plan ->> 'mode_used',
    trim(p_customer_name), v_phone,
    pg_catalog.jsonb_array_length(p_participants),
    (v_plan ->> 'total_price_sar')::numeric, p_idempotency_key,
    v_fingerprint)
  returning id into v_group_id;

  perform pg_catalog.set_config(
    'menuun.suppress_appointment_notifications', '1', true);
  begin
    for v_assignment in
      select e.value
      from pg_catalog.jsonb_array_elements(v_plan -> 'assignments') e
      order by (e.value ->> 'position')::integer
    loop
      -- Deposit once per group: only the root child is held.
      perform pg_catalog.set_config(
        'menuun.group_deposit_child',
        case when (v_assignment ->> 'position')::integer = 0
             then '0' else '1' end, true);
      v_child_id := private.insert_appointment_with_items(
        v_salon.id,
        array[(v_assignment ->> 'service_id')::uuid],
        (v_assignment ->> 'barber_id')::uuid,
        p_customer_name, v_phone, p_customer_note,
        'حجز جماعي (' || pg_catalog.jsonb_array_length(p_participants)
          || ' أشخاص)',
        (v_assignment ->> 'starts_at')::timestamptz,
        'pending', 'public_web');
      update public.appointments
      set group_id = v_group_id,
          group_position = (v_assignment ->> 'position')::integer,
          participant_label = nullif(v_assignment ->> 'label', '')
      where id = v_child_id;
      if (v_assignment ->> 'position')::integer = 0 then
        v_root_id := v_child_id;
      end if;
      if not ((v_assignment ->> 'barber_id')::uuid = any (v_barber_ids)) then
        v_barber_ids := v_barber_ids
          || (v_assignment ->> 'barber_id')::uuid;
      end if;
      v_children := v_children || (v_assignment || jsonb_build_object(
        'appointment_id', v_child_id));
    end loop;
  exception
    when exclusion_violation then
      raise exception 'APPOINTMENT_CONFLICT' using errcode = '23P01';
  end;
  perform pg_catalog.set_config(
    'menuun.suppress_appointment_notifications', '0', true);
  perform pg_catalog.set_config('menuun.group_deposit_child', '0', true);

  perform private.notify_group_event(
    v_salon.id, v_root_id, 'appointment_created',
    jsonb_build_object(
      'group_id', v_group_id,
      'group_size', pg_catalog.jsonb_array_length(p_participants),
      'mode_used', v_plan ->> 'mode_used',
      'total_price_sar', (v_plan ->> 'total_price_sar')::numeric),
    v_barber_ids);
  insert into private.push_outbox (salon_id, kind, appointment_id, dedupe_key)
  values (v_salon.id, 'booking_created', v_root_id,
          'booking_created:group:' || v_group_id::text)
  on conflict (dedupe_key) do nothing;

  v_issued := private.issue_manage_token(v_root_id);
  return jsonb_build_object(
    'ok', true, 'idempotent_replay', false,
    'group_id', v_group_id,
    'appointment_id', v_root_id,
    'booking_code', (select a.booking_code from public.appointments a
                     where a.id = v_root_id),
    'mode_used', v_plan ->> 'mode_used',
    'starts_at', v_plan -> 'starts_at',
    'ends_at', v_plan -> 'ends_at',
    'total_price_sar', (v_plan ->> 'total_price_sar')::numeric,
    'participant_count', pg_catalog.jsonb_array_length(p_participants),
    'participants', v_children) || v_issued;
end;
$function$;
create or replace function public.request_group_appointment(
  p_salon_slug text, p_participants jsonb, p_mode text, p_barber_id uuid,
  p_customer_name text, p_customer_phone text, p_starts_at timestamptz,
  p_customer_note text default null, p_idempotency_key text default null
)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.request_group_appointment(
    p_salon_slug, p_participants, p_mode, p_barber_id, p_customer_name,
    p_customer_phone, p_starts_at, p_customer_note, p_idempotency_key);
$wrapper$;
revoke all on function private.request_group_appointment(
  text, jsonb, text, uuid, text, text, timestamptz, text, text) from public;
grant execute on function private.request_group_appointment(
  text, jsonb, text, uuid, text, text, timestamptz, text, text)
  to anon, authenticated;
revoke all on function public.request_group_appointment(
  text, jsonb, text, uuid, text, text, timestamptz, text, text) from public;
grant execute on function public.request_group_appointment(
  text, jsonb, text, uuid, text, text, timestamptz, text, text)
  to anon, authenticated;

-- B9. Manage-token resolution is group-aware (batch-10 body +
-- active-sibling validity + sibling locking).
create or replace function private.resolve_manage_token(
  p_token text,
  p_for_update boolean default false,
  p_allow_terminal boolean default false
)
returns table (appointment_id uuid, error_code text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  -- Length/shape gate BEFORE any hashing of attacker input: only a
  -- well-shaped 43-char token is hashed as a credential; anything
  -- else fingerprints from a bounded prefix so a megabyte "token"
  -- costs nothing and still counts toward the failure budget.
  v_well_shaped boolean :=
    p_token is not null and p_token ~ '^[A-Za-z0-9_-]{43}$';
  v_hash bytea := case
    when v_well_shaped then private.manage_token_hash(p_token)
    else pg_catalog.sha256(convert_to(
      'menuun:invalid-token-shape:' || left(coalesce(p_token, ''), 64),
      'UTF8'))
    end;
  v_ip text := private.request_client_ip();
  v_ip_hash text;
  v_token_row private.appointment_manage_tokens%rowtype;
  v_appt public.appointments%rowtype;
  v_diff integer := 0;
  v_i integer;
  v_valid boolean := false;
begin
  if v_ip is not null then
    v_ip_hash := private.hash_client_ip('manage-link', v_ip);
  end if;

  -- Serialize count-then-insert per IP and per fingerprint (fixed
  -- order) so concurrent failures cannot all slip under the limit.
  if v_ip_hash is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('menuun:manage:ip:' || v_ip_hash, 0));
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'menuun:manage:token:' || encode(v_hash, 'hex'), 0));

  -- Validity first: a correct token is NEVER blocked by the IP
  -- failure budget (a shared NAT / salon wifi must not lock the real
  -- client out because someone else probed from the same address).
  -- The budget only shapes answers to FAILED attempts.
  if v_well_shaped then
    select * into v_token_row
    from private.appointment_manage_tokens t
    where t.token_hash = v_hash;
    v_valid := found;
    if v_valid then
      for v_i in 0..31 loop
        v_diff := v_diff | (
          pg_catalog.get_byte(v_token_row.token_hash, v_i)
          # pg_catalog.get_byte(v_hash, v_i));
      end loop;
      v_valid := v_diff = 0
        and v_token_row.revoked_at is null
        and v_token_row.expires_at > now();
    end if;
    if v_valid then
      select * into v_appt from public.appointments a
      where a.id = v_token_row.appointment_id;
      v_valid := found
        and (v_appt.status in ('pending', 'confirmed',
                              'reschedule_requested')
             -- Group root cancelled partially: link stays alive
             -- while any sibling is still active.
             or (v_appt.group_id is not null and exists (
                   select 1 from public.appointments sib
                   where sib.group_id = v_appt.group_id
                     and sib.status in ('pending', 'confirmed',
                                        'reschedule_requested')))
             or (p_allow_terminal
                 and v_appt.status in ('cancelled', 'completed', 'no_show')
                 -- Early cancellation receipt cap: 14 days from the
                 -- cancellation, not months until the appointment.
                 and (v_appt.status <> 'cancelled'
                      or v_appt.cancelled_at is null
                      or now() < v_appt.cancelled_at
                                   + interval '14 days')));
      -- A stale pending request auto-cancels exactly as in the public
      -- booking paths (24h unconfirmed or start passed). The link then
      -- shows the honest expired state until its real expiry.
      if v_valid and v_appt.status = 'pending'
         and (v_appt.created_at < now() - interval '24 hours'
              or v_appt.starts_at <= now()) then
        perform private.expire_stale_pending(v_appt.salon_id);
        select * into v_appt from public.appointments a
        where a.id = v_token_row.appointment_id;
        -- Re-validate fully: terminal receipt only when the caller
        -- asked for it; write paths stay invalid after expiry.
        v_valid := v_token_row.revoked_at is null
          and v_token_row.expires_at > now()
          and (v_appt.status in ('pending', 'confirmed',
                                 'reschedule_requested')
               or (v_appt.group_id is not null and exists (
                     select 1 from public.appointments sib
                     where sib.group_id = v_appt.group_id
                       and sib.status in ('pending', 'confirmed',
                                          'reschedule_requested')))
               or (p_allow_terminal
                   and v_appt.status in ('cancelled', 'completed',
                                         'no_show')));
      end if;
    end if;
  end if;

  if not v_valid then
    if (v_ip_hash is not null and (
          select count(*) from private.manage_link_rate_events e
          where e.ip_hash = v_ip_hash
            and e.created_at > now() - interval '15 minutes') >= 20)
       or (select count(*) from private.manage_link_rate_events e
           where e.token_fingerprint = v_hash
             and e.created_at > now() - interval '15 minutes') >= 10 then
      return query select null::uuid, 'MANAGE_LINK_RATE_LIMITED'::text;
      return;
    end if;
    insert into private.manage_link_rate_events
      (ip_hash, token_fingerprint)
    values (v_ip_hash, v_hash);
    -- Cleanup + hard cap on every recorded failure: nothing older
    -- than a day, and never more than the newest 10000 rows (the
    -- identity id makes the cap a cheap PK-range delete).
    delete from private.manage_link_rate_events e
    where e.created_at < now() - interval '1 day'
       or e.id <= (select coalesce(max(e2.id), 0) - 10000
                   from private.manage_link_rate_events e2);
    return query select null::uuid, 'MANAGE_LINK_INVALID'::text;
    return;
  end if;

  if p_for_update then
    select * into v_appt from public.appointments a
    where a.id = v_token_row.appointment_id
    for update;
    select * into v_token_row
    from private.appointment_manage_tokens t
    where t.appointment_id = v_appt.id
    for update;
    -- Lock group siblings in stable order for group writes.
    if v_appt.group_id is not null then
      perform 1 from public.appointments sib
      where sib.group_id = v_appt.group_id
      order by sib.group_position, sib.id
      for update;
    end if;
    if v_token_row.token_hash is distinct from v_hash
       or v_token_row.revoked_at is not null
       or v_token_row.expires_at <= now()
       or (v_appt.status not in ('pending', 'confirmed',
                                'reschedule_requested')
           and not (v_appt.group_id is not null and exists (
             select 1 from public.appointments sib
             where sib.group_id = v_appt.group_id
               and sib.status in ('pending', 'confirmed',
                                  'reschedule_requested')))) then
      insert into private.manage_link_rate_events
        (ip_hash, token_fingerprint)
      values (v_ip_hash, v_hash);
      return query select null::uuid, 'MANAGE_LINK_INVALID'::text;
      return;
    end if;
  end if;

  return query select v_token_row.appointment_id, null::text;
end;
$function$;
revoke all on function private.resolve_manage_token(text, boolean, boolean)
  from public, anon, authenticated;

-- B10. Group block merged into the managed payload.
create or replace function private.managed_group_block(
  p_appointment_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_group_id uuid;
  v_group public.appointment_groups%rowtype;
begin
  select a.group_id into v_group_id
  from public.appointments a where a.id = p_appointment_id;
  if v_group_id is null then
    return '{}'::jsonb;
  end if;
  select * into v_group from public.appointment_groups g
  where g.id = v_group_id;
  return jsonb_build_object('group', jsonb_build_object(
    'group_id', v_group.id,
    'mode', v_group.mode,
    'mode_used', v_group.mode_used,
    'participant_count', v_group.participant_count,
    'total_price_sar', (
      select coalesce(sum(a.price_sar_snapshot), 0)
      from public.appointments a
      where a.group_id = v_group.id
        and a.status in ('pending', 'confirmed', 'reschedule_requested')),
    'participants', coalesce((
      select pg_catalog.jsonb_agg(jsonb_build_object(
        'appointment_id', a.id,
        'position', a.group_position,
        'label', a.participant_label,
        'status', a.status,
        'starts_at', a.starts_at,
        'ends_at', a.ends_at,
        'service_name_ar_snapshot', a.service_name_ar_snapshot,
        'service_name_en_snapshot', a.service_name_en_snapshot,
        'price_sar_snapshot', a.price_sar_snapshot,
        'duration_minutes_snapshot', a.duration_minutes_snapshot,
        'barber_name', (
          select b.display_name::text from public.barbers b
          where b.id = a.barber_id and b.salon_id = a.salon_id),
        'barber_name_en', (
          select b.display_name_en::text from public.barbers b
          where b.id = a.barber_id and b.salon_id = a.salon_id)
      ) order by a.group_position)
      from public.appointments a
      where a.group_id = v_group.id), '[]'::jsonb)));
end;
$function$;
revoke all on function private.managed_group_block(uuid)
  from public, anon, authenticated;

create or replace function private.managed_payload_with_group(
  p_appointment_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select private.managed_appointment_payload(p_appointment_id)
      || private.managed_group_block(p_appointment_id);
$function$;
revoke all on function private.managed_payload_with_group(uuid)
  from public, anon, authenticated;

-- get_managed_appointment: batch-10 body + group block merge.
create or replace function private.get_managed_appointment(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_resolved record;
  v_deposit jsonb;
begin
  select * into v_resolved
  from private.resolve_manage_token(p_token, false, true);
  if v_resolved.error_code is not null then
    return jsonb_build_object('ok', false, 'error', v_resolved.error_code);
  end if;
  perform private.expire_stale_pending(
    (select a.salon_id from public.appointments a
     where a.id = v_resolved.appointment_id));
  select jsonb_build_object(
      'deposit_status', coalesce(
        nullif(a.deposit_status, 'none'),
        (select sib.deposit_status from public.appointments sib
         where sib.group_id = a.group_id
           and sib.deposit_status = 'awaiting' limit 1),
        a.deposit_status),
      'deposit_amount_sar', coalesce(a.deposit_amount_sar,
        (select sib.deposit_amount_sar from public.appointments sib
         where sib.group_id = a.group_id
           and sib.deposit_status = 'awaiting' limit 1)),
      'deposit_deadline', coalesce(a.deposit_deadline,
        (select sib.deposit_deadline from public.appointments sib
         where sib.group_id = a.group_id
           and sib.deposit_status = 'awaiting' limit 1)),
      'deposit_instructions', case
        when a.status in ('cancelled', 'completed', 'no_show') then ''
        else coalesce(
          (select d.instructions from public.salon_deposit_settings d
           where d.salon_id = a.salon_id), '') end)
    into v_deposit
  from public.appointments a
  where a.id = v_resolved.appointment_id;
  return jsonb_build_object(
    'ok', true,
    'appointment',
    private.managed_payload_with_group(v_resolved.appointment_id)
      || coalesce(v_deposit, '{}'::jsonb));
end;
$function$;
revoke all on function private.get_managed_appointment(text) from public;
grant execute on function private.get_managed_appointment(text)
  to anon, authenticated;

create or replace function private.extend_group_token_expiry(
  p_root_appointment_id uuid,
  p_group_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  update private.appointment_manage_tokens t
  set expires_at = greatest(t.expires_at, coalesce((
        select max(a.ends_at) + interval '48 hours'
        from public.appointments a
        where a.group_id = p_group_id
          and a.status in ('pending', 'confirmed',
                           'reschedule_requested')),
        t.expires_at))
  where t.appointment_id = p_root_appointment_id
    and t.revoked_at is null;
end;
$function$;
revoke all on function private.extend_group_token_expiry(uuid, uuid)
  from public, anon, authenticated;

-- B11. Group cancel: explicit partial (ids) or whole group (null).
create or replace function private.cancel_managed_group(
  p_token text,
  p_appointment_ids uuid[] default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_resolved record;
  v_root public.appointments%rowtype;
  v_notice integer;
  v_targets uuid[];
  v_barber_ids uuid[];
  v_earliest timestamptz;
begin
  select * into v_resolved
  from private.resolve_manage_token(p_token, true);
  if v_resolved.error_code is not null then
    return jsonb_build_object('ok', false, 'error', v_resolved.error_code);
  end if;
  if length(coalesce(p_reason, '')) > 500 then
    return jsonb_build_object(
      'ok', false, 'error', 'INVALID_CANCELLATION_REASON');
  end if;
  select * into v_root from public.appointments a
  where a.id = v_resolved.appointment_id;
  if v_root.group_id is null then
    return private.cancel_managed_appointment(p_token, p_reason);
  end if;
  select coalesce(v_root.cancel_notice_hours_snapshot,
                  p.cancel_notice_hours, 4) into v_notice
  from (select 1) one
  left join public.salon_client_policies p
    on p.salon_id = v_root.salon_id;

  select array_agg(a.id order by a.group_position),
         array_agg(distinct a.barber_id),
         min(a.starts_at)
    into v_targets, v_barber_ids, v_earliest
  from public.appointments a
  where a.group_id = v_root.group_id
    and a.status in ('pending', 'confirmed', 'reschedule_requested')
    and (p_appointment_ids is null or a.id = any (p_appointment_ids));
  if v_targets is null then
    return jsonb_build_object(
      'ok', false, 'error', 'MANAGE_LINK_INVALID',
      'appointment', private.managed_payload_with_group(v_root.id));
  end if;
  if p_appointment_ids is not null
     and pg_catalog.array_length(v_targets, 1)
         <> pg_catalog.array_length(p_appointment_ids, 1) then
    return jsonb_build_object(
      'ok', false, 'error', 'MANAGE_LINK_INVALID',
      'appointment', private.managed_payload_with_group(v_root.id));
  end if;
  if now() >= v_earliest
     or now() > v_earliest
          - pg_catalog.make_interval(hours => v_notice) then
    return jsonb_build_object(
      'ok', false, 'error', 'CANCEL_NOTICE_PERIOD_PASSED',
      'appointment', private.managed_payload_with_group(v_root.id));
  end if;

  perform pg_catalog.set_config('menuun.actor_kind', 'client_link', true);
  perform pg_catalog.set_config(
    'menuun.suppress_appointment_notifications', '1', true);
  -- Partial cancel that includes the deposit root must not kill the
  -- hold for the remaining group: transfer it to the earliest
  -- remaining active sibling first (review blocker 2).
  if v_root.id = any (v_targets)
     and v_root.deposit_status = 'awaiting'
     and exists (
       select 1 from public.appointments a
       where a.group_id = v_root.group_id
         and a.status in ('pending', 'confirmed', 'reschedule_requested')
         and not (a.id = any (v_targets))) then
    update public.appointments a
    set deposit_status = 'awaiting',
        deposit_amount_sar = v_root.deposit_amount_sar,
        deposit_deadline = v_root.deposit_deadline,
        updated_at = now()
    where a.id = (
      select sib.id from public.appointments sib
      where sib.group_id = v_root.group_id
        and sib.status in ('pending', 'confirmed',
                           'reschedule_requested')
        and not (sib.id = any (v_targets))
      order by sib.group_position limit 1);
    update public.appointments
    set deposit_status = 'none', deposit_amount_sar = null,
        deposit_deadline = null, updated_at = now()
    where id = v_root.id;
  end if;
  update public.appointments
  set status = 'cancelled',
      cancellation_reason = coalesce(
        nullif(trim(coalesce(p_reason, '')), ''),
        'ألغى العميل عبر رابط الإدارة'),
      cancellation_reason_client =
        nullif(trim(coalesce(p_reason, '')), ''),
      cancelled_at = now(),
      cancelled_by = null,
      updated_at = now()
  where id = any (v_targets);
  perform pg_catalog.set_config(
    'menuun.suppress_appointment_notifications', '0', true);

  perform private.notify_group_event(
    v_root.salon_id, v_root.id, 'appointment_client_cancelled',
    jsonb_build_object(
      'group_id', v_root.group_id,
      'cancelled_count', pg_catalog.array_length(v_targets, 1),
      'partial', p_appointment_ids is not null),
    v_barber_ids);
  insert into private.push_outbox (salon_id, kind, appointment_id, dedupe_key)
  values (v_root.salon_id, 'client_cancelled', v_root.id,
          'client_cancelled:group:' || v_root.group_id::text || ':'
          || md5(array_to_string(v_targets, ',')))
  on conflict (dedupe_key) do nothing;
  perform private.extend_group_token_expiry(v_root.id, v_root.group_id);

  return jsonb_build_object(
    'ok', true,
    'appointment', private.managed_payload_with_group(v_root.id));
end;
$function$;
create or replace function public.cancel_managed_group(
  p_token text, p_appointment_ids uuid[] default null,
  p_reason text default null
)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.cancel_managed_group(
    p_token, p_appointment_ids, p_reason);
$wrapper$;
revoke all on function private.cancel_managed_group(text, uuid[], text)
  from public;
grant execute on function private.cancel_managed_group(text, uuid[], text)
  to anon, authenticated;
revoke all on function public.cancel_managed_group(text, uuid[], text)
  from public;
grant execute on function public.cancel_managed_group(text, uuid[], text)
  to anon, authenticated;

-- B12. Group reschedule slots + reschedule-all.
create or replace function private.group_current_participants(
  p_group_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(jsonb_build_object(
           'service_id', a.service_id,
           'label', a.participant_label,
           'appointment_id', a.id,
           'position', a.group_position)
         order by a.group_position), '[]'::jsonb)
  from public.appointments a
  where a.group_id = p_group_id
    and a.status in ('pending', 'confirmed', 'reschedule_requested');
$function$;
revoke all on function private.group_current_participants(uuid)
  from public, anon, authenticated;

create or replace function private.get_managed_group_slots(
  p_token text,
  p_date date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_resolved record;
  v_root public.appointments%rowtype;
  v_salon public.salons%rowtype;
  v_group public.appointment_groups%rowtype;
  v_notice integer;
  v_participants jsonb;
  v_slots jsonb := '[]'::jsonb;
  v_candidate timestamptz;
  v_plan jsonb;
  v_hours record;
  v_local_today date;
begin
  select * into v_resolved from private.resolve_manage_token(p_token);
  if v_resolved.error_code is not null then
    return jsonb_build_object('ok', false, 'error', v_resolved.error_code);
  end if;
  select * into v_root from public.appointments a
  where a.id = v_resolved.appointment_id;
  if v_root.group_id is null then
    return private.get_managed_slots(p_token, p_date);
  end if;
  select * into v_salon from public.salons s where s.id = v_root.salon_id;
  select * into v_group from public.appointment_groups g
  where g.id = v_root.group_id;
  select coalesce(v_root.reschedule_notice_hours_snapshot,
                  p.reschedule_notice_hours, 4) into v_notice
  from (select 1) one
  left join public.salon_client_policies p
    on p.salon_id = v_root.salon_id;
  v_local_today := (now() at time zone v_salon.timezone)::date;
  if p_date is null or p_date < v_local_today
     or p_date > v_local_today + 90 then
    return jsonb_build_object(
      'ok', false, 'error', 'INVALID_AVAILABILITY_DATE');
  end if;
  if not (v_salon.is_active and v_salon.is_published)
     or now() > (select min(a.starts_at) from public.appointments a
                 where a.group_id = v_group.id
                   and a.status in ('pending', 'confirmed',
                                    'reschedule_requested'))
          - pg_catalog.make_interval(hours => v_notice) then
    return jsonb_build_object(
      'ok', true, 'date', p_date, 'timezone', v_salon.timezone::text,
      'can_reschedule', false, 'slots', '[]'::jsonb);
  end if;
  v_participants := private.group_current_participants(v_group.id);
  select * into v_hours from public.business_hours h
  where h.salon_id = v_salon.id
    and h.weekday = extract(dow from p_date)::smallint
    and not h.is_closed and h.opens_at is not null
    and h.closes_at is not null and h.closes_at > h.opens_at;
  if not found then
    return jsonb_build_object(
      'ok', true, 'date', p_date, 'timezone', v_salon.timezone::text,
      'can_reschedule', true, 'slots', '[]'::jsonb);
  end if;
  for v_candidate in
    select (slot.local_start at time zone v_salon.timezone)
    from pg_catalog.generate_series(
      p_date::timestamp + v_hours.opens_at,
      p_date::timestamp + v_hours.closes_at - interval '15 minutes',
      interval '30 minutes') as slot(local_start)
  loop
    if v_candidate < now() + pg_catalog.make_interval(hours => v_notice)
       or v_candidate > now() + interval '90 days' then
      continue;
    end if;
    begin
      v_plan := private.group_plan(
        v_salon.id, v_participants, v_group.mode, null, v_candidate,
        v_group.id, true);
    exception
      when raise_exception then
        if sqlerrm = 'SERVICE_NOT_AVAILABLE' then
          return jsonb_build_object(
            'ok', false, 'error', 'SERVICE_NOT_AVAILABLE');
        end if;
        raise;
    end;
    if v_plan is not null then
      v_slots := v_slots || v_plan;
    end if;
    if pg_catalog.jsonb_array_length(v_slots) >= 40 then
      exit;
    end if;
  end loop;
  return jsonb_build_object(
    'ok', true, 'date', p_date, 'timezone', v_salon.timezone::text,
    'can_reschedule', true, 'slots', v_slots);
end;
$function$;
create or replace function public.get_managed_group_slots(
  p_token text, p_date date
)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.get_managed_group_slots(p_token, p_date);
$wrapper$;
revoke all on function private.get_managed_group_slots(text, date)
  from public;
grant execute on function private.get_managed_group_slots(text, date)
  to anon, authenticated;
revoke all on function public.get_managed_group_slots(text, date)
  from public;
grant execute on function public.get_managed_group_slots(text, date)
  to anon, authenticated;

create or replace function private.reschedule_managed_group(
  p_token text,
  p_starts_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_resolved record;
  v_root public.appointments%rowtype;
  v_salon public.salons%rowtype;
  v_group public.appointment_groups%rowtype;
  v_notice integer;
  v_participants jsonb;
  v_plan jsonb;
  v_assignment jsonb;
  v_old_start timestamptz;
  v_barber_ids uuid[] := array[]::uuid[];
  v_recent integer;
  v_local_start timestamp;
begin
  select * into v_resolved
  from private.resolve_manage_token(p_token, true);
  if v_resolved.error_code is not null then
    return jsonb_build_object('ok', false, 'error', v_resolved.error_code);
  end if;
  select * into v_root from public.appointments a
  where a.id = v_resolved.appointment_id;
  if v_root.group_id is null then
    return private.reschedule_managed_appointment(p_token, p_starts_at);
  end if;
  select * into v_salon from public.salons s where s.id = v_root.salon_id;
  select * into v_group from public.appointment_groups g
  where g.id = v_root.group_id;
  select coalesce(v_root.reschedule_notice_hours_snapshot,
                  p.reschedule_notice_hours, 4) into v_notice
  from (select 1) one
  left join public.salon_client_policies p
    on p.salon_id = v_root.salon_id;
  if not (v_salon.is_active and v_salon.is_published) then
    return jsonb_build_object(
      'ok', false, 'error', 'SALON_NOT_AVAILABLE',
      'appointment', private.managed_payload_with_group(v_root.id));
  end if;
  if p_starts_at is null or p_starts_at <= now()
     or p_starts_at > now() + interval '90 days' then
    return jsonb_build_object(
      'ok', false, 'error', 'INVALID_APPOINTMENT_TIME');
  end if;
  select min(a.starts_at) into v_old_start
  from public.appointments a
  where a.group_id = v_group.id
    and a.status in ('pending', 'confirmed', 'reschedule_requested');
  if now() > v_old_start - pg_catalog.make_interval(hours => v_notice)
     or p_starts_at < now() + pg_catalog.make_interval(hours => v_notice) then
    return jsonb_build_object(
      'ok', false, 'error', 'RESCHEDULE_NOTICE_PERIOD_PASSED',
      'appointment', private.managed_payload_with_group(v_root.id));
  end if;
  v_local_start := p_starts_at at time zone v_salon.timezone;
  if extract(second from v_local_start) <> 0
     or extract(minute from v_local_start)::integer % 30 <> 0 then
    return jsonb_build_object(
      'ok', false, 'error', 'INVALID_APPOINTMENT_TIME');
  end if;
  -- Same start = no-op: no events, no notifications, no push flood.
  if p_starts_at = v_old_start then
    return jsonb_build_object(
      'ok', true, 'noop', true,
      'appointment', private.managed_payload_with_group(v_root.id));
  end if;
  -- Limit counts group reschedules (one event timestamp per move,
  -- across all children — the root may itself be cancelled).
  select count(distinct e.created_at) into v_recent
  from public.appointment_events e
  join public.appointments a on a.id = e.appointment_id
  where a.group_id = v_group.id
    and e.event_kind = 'rescheduled'
    and e.actor_kind = 'client_link'
    and e.created_at > now() - interval '24 hours';
  if v_recent >= 5 then
    return jsonb_build_object(
      'ok', false, 'error', 'RESCHEDULE_LIMIT_REACHED',
      'appointment', private.managed_payload_with_group(v_root.id));
  end if;

  v_participants := private.group_current_participants(v_group.id);
  begin
    v_plan := private.group_plan(
      v_salon.id, v_participants, v_group.mode, null, p_starts_at,
      v_group.id, true);
  exception
    when raise_exception then
      if sqlerrm = 'SERVICE_NOT_AVAILABLE' then
        return jsonb_build_object(
          'ok', false, 'error', 'SERVICE_NOT_AVAILABLE',
          'appointment', private.managed_payload_with_group(v_root.id));
      end if;
      raise;
  end;
  if v_plan is null then
    return jsonb_build_object(
      'ok', false, 'error', 'APPOINTMENT_CONFLICT',
      'appointment', private.managed_payload_with_group(v_root.id));
  end if;

  perform pg_catalog.set_config('menuun.actor_kind', 'client_link', true);
  perform pg_catalog.set_config(
    'menuun.suppress_appointment_notifications', '1', true);
  begin
    -- Phase 1: park every child far in the future (events and
    -- notifications suppressed) so sequential children moving into
    -- each other's old slots cannot false-conflict with themselves.
    perform pg_catalog.set_config(
      'menuun.suppress_appointment_events', '1', true);
    update public.appointments a
    set starts_at = a.starts_at + interval '10 years',
        ends_at = a.ends_at + interval '10 years',
        blocked_until = a.blocked_until + interval '10 years',
        updated_at = now()
    where a.group_id = v_group.id
      and a.status in ('pending', 'confirmed', 'reschedule_requested');
    perform pg_catalog.set_config(
      'menuun.suppress_appointment_events', '0', true);
    -- Phase 2: final positions (real rescheduled events fire here).
    for v_assignment in
      select e.value
      from pg_catalog.jsonb_array_elements(v_plan -> 'assignments') e
    loop
      update public.appointments a
      set starts_at = (v_assignment ->> 'starts_at')::timestamptz,
          ends_at = (v_assignment ->> 'ends_at')::timestamptz,
          blocked_until = (v_assignment ->> 'ends_at')::timestamptz
            + (a.blocked_until - a.ends_at),
          barber_id = (v_assignment ->> 'barber_id')::uuid,
          status = case when a.status = 'reschedule_requested'
                        then 'confirmed' else a.status end,
          updated_at = now()
      where a.id = ((v_participants
                     -> (v_assignment ->> 'position')::integer)
                    ->> 'appointment_id')::uuid
        and a.group_id = v_group.id
        and a.status in ('pending', 'confirmed', 'reschedule_requested');
      if not ((v_assignment ->> 'barber_id')::uuid = any (v_barber_ids)) then
        v_barber_ids := v_barber_ids
          || (v_assignment ->> 'barber_id')::uuid;
      end if;
    end loop;
  exception
    when exclusion_violation then
      return jsonb_build_object(
        'ok', false, 'error', 'APPOINTMENT_CONFLICT',
        'appointment', private.managed_payload_with_group(v_root.id));
  end;
  perform pg_catalog.set_config(
    'menuun.suppress_appointment_notifications', '0', true);
  update public.appointment_groups
  set mode_used = v_plan ->> 'mode_used', updated_at = now()
  where id = v_group.id;

  perform private.notify_group_event(
    v_root.salon_id, v_root.id, 'appointment_client_rescheduled',
    jsonb_build_object(
      'group_id', v_group.id,
      'old_starts_at', v_old_start,
      'new_starts_at', p_starts_at),
    v_barber_ids);
  insert into private.push_outbox (salon_id, kind, appointment_id, dedupe_key)
  values (v_root.salon_id, 'client_rescheduled', v_root.id,
          'client_rescheduled:group:' || v_group.id::text || ':'
          || gen_random_uuid()::text)
  on conflict (dedupe_key) do nothing;
  perform private.extend_group_token_expiry(v_root.id, v_group.id);

  return jsonb_build_object(
    'ok', true,
    'appointment', private.managed_payload_with_group(v_root.id));
end;
$function$;
create or replace function public.reschedule_managed_group(
  p_token text, p_starts_at timestamptz
)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.reschedule_managed_group(p_token, p_starts_at);
$wrapper$;
revoke all on function private.reschedule_managed_group(text, timestamptz)
  from public;
grant execute on function private.reschedule_managed_group(text, timestamptz)
  to anon, authenticated;
revoke all on function public.reschedule_managed_group(text, timestamptz)
  from public;
grant execute on function public.reschedule_managed_group(text, timestamptz)
  to anon, authenticated;

-- B13. Deposit once per group (root child only).
create or replace function private.apply_deposit_hold()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_settings public.salon_deposit_settings%rowtype;
begin
  new.deposit_status := 'none';
  new.deposit_amount_sar := null;
  new.deposit_deadline := null;
  new.deposit_decided_at := null;
  new.deposit_decided_by := null;
  -- Group booking: deposit is charged ONCE, on the root child only.
  if new.source = 'public_web' and new.status = 'pending'
     and coalesce(current_setting('menuun.group_deposit_child', true), '0')
         <> '1' then
    select * into v_settings
    from public.salon_deposit_settings d
    where d.salon_id = new.salon_id and d.enabled;
    if found then
      new.deposit_status := 'awaiting';
      new.deposit_amount_sar := v_settings.amount_sar;
      -- The hold never outlives the appointment start itself.
      new.deposit_deadline := least(
        now() + make_interval(hours => v_settings.hold_hours),
        new.starts_at);
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function private.apply_deposit_hold()
  from public, anon, authenticated;

drop trigger if exists appointments_apply_deposit_hold
  on public.appointments;
create trigger appointments_apply_deposit_hold
  before insert on public.appointments
  for each row execute function private.apply_deposit_hold();

-- Deposit fields change only through the decision RPC / expiry (both
-- SECURITY DEFINER). A direct API update touching them is refused,
-- mirroring the payment-column guard. Cancelling an awaiting booking
-- by any other path (client manage link, studio cancel) closes the
-- hold as expired so it never dangles.

-- B14. Deposit expiry cancels the whole group.
create or replace function private.expire_stale_pending(p_salon_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_count integer;
  v_deposit_count integer;
begin
  update public.appointments a
  set status = 'cancelled',
      cancellation_reason = 'deposit_hold_expired',
      cancelled_at = now(),
      deposit_status = 'expired',
      deposit_decided_at = now(),
      updated_at = now()
  where a.salon_id = p_salon_id
    and a.status = 'pending'
    and a.deposit_status = 'awaiting'
    and a.deposit_deadline is not null
    and a.deposit_deadline <= now();
  get diagnostics v_deposit_count = row_count;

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
  -- Group deposit expiry cancels the whole group together. This
  -- must run BEFORE the return (it was dead code in review round 1).
  update public.appointments sib
  set status = 'cancelled',
      cancellation_reason = 'deposit_hold_expired',
      cancelled_at = now(), updated_at = now()
  where sib.salon_id = p_salon_id
    and sib.status in ('pending', 'confirmed', 'reschedule_requested')
    and sib.group_id is not null
    and exists (
      select 1 from public.appointments root
      where root.group_id = sib.group_id
        and root.group_position = 0
        and root.status = 'cancelled'
        and root.cancellation_reason = 'deposit_hold_expired'
        and root.deposit_status = 'expired');
  return v_count + v_deposit_count;
end;
$function$;
revoke all on function private.expire_stale_pending(uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Deposit RPCs
-- ---------------------------------------------------------------------------

-- Public: what the booking form announces before booking. Also lazily
-- expires holds for this salon so freed slots reappear on page load.

-- B15. Flood: hourly caps count REQUESTS (a group = 1);
-- pending caps still count persons (capacity).
drop function if exists private.check_booking_flood(uuid, text);
create or replace function private.check_booking_flood(
  p_salon_id uuid,
  p_phone text,
  p_incoming_count integer default 1
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ip text;
  v_ip_hash text;
  v_retry_after integer;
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

  select case when count(*) = 0 then null
              else greatest(60, ceil(extract(epoch from (
                     min(window_start) + interval '1 hour' - now())))::integer)
         end
    into v_retry_after
  from (
    select min(a.created_at) as window_start
    from public.appointments a
    where a.salon_id = p_salon_id and a.customer_phone = p_phone
      and a.source = 'public_web'
      and a.created_at > now() - interval '1 hour'
    having count(distinct coalesce(a.group_id, a.id)) >= 5
    union all
    select min(a.created_at)
    from public.appointments a
    where a.salon_id = p_salon_id
      and a.source = 'public_web'
      and a.created_at > now() - interval '1 hour'
    having count(distinct coalesce(a.group_id, a.id)) >= 20
    union all
    select min(e.created_at)
    from private.booking_rate_events e
    where v_ip_hash is not null
      and e.salon_id = p_salon_id and e.ip_hash = v_ip_hash
      and e.created_at > now() - interval '1 hour'
    having count(*) >= 6
  ) windows;

  -- Caps count public-web bookings only: staff/manual bookings must
  -- never lock a client (or the salon) out of public booking, and a
  -- flood cannot hide behind manual rows either.
  -- Pending capacity counts PERSONS including the incoming group:
  -- one group request may fill up to its own size, but may not stack
  -- on top of existing pending persons beyond the caps.
  if v_retry_after is not null
     or (select count(*) from public.appointments a
         where a.salon_id = p_salon_id and a.customer_phone = p_phone
           and a.source = 'public_web'
           and a.status = 'pending' and a.starts_at > now())
        + greatest(coalesce(p_incoming_count, 1), 1)
        > greatest(2, greatest(coalesce(p_incoming_count, 1), 1))
     or (select count(*) from public.appointments a
         where a.salon_id = p_salon_id and a.source = 'public_web'
           and a.status = 'pending')
        + greatest(coalesce(p_incoming_count, 1), 1) > 30 then
    raise exception 'BOOKING_RATE_LIMITED'
      using errcode = '54000',
            detail = pg_catalog.jsonb_build_object(
              'retry_after_seconds',
              (ceil(coalesce(v_retry_after, 3600) / 300.0) * 300)::integer)::text;
  end if;

  if v_ip_hash is not null then
    insert into private.booking_rate_events (salon_id, ip_hash)
    values (p_salon_id, v_ip_hash);
    delete from private.booking_rate_events e
    where e.salon_id = p_salon_id
      and e.created_at < now() - interval '1 day';
  end if;
end;
$function$;
revoke all on function private.check_booking_flood(uuid, text, integer)
  from public, anon, authenticated;


-- B16. Deposit decision cascades to the whole group.
create or replace function private.decide_appointment_deposit(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_confirm boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_appt public.appointments%rowtype;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist']);
  perform private.expire_stale_pending(p_salon_id);
  select * into v_appt
  from public.appointments a
  where a.id = p_appointment_id and a.salon_id = p_salon_id
  for update;
  if not found then
    raise exception 'APPOINTMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_appt.deposit_status <> 'awaiting' or v_appt.status <> 'pending' then
    raise exception 'DEPOSIT_NOT_AWAITING' using errcode = '22023';
  end if;
  if p_confirm then
    update public.appointments
    set deposit_status = 'confirmed',
        deposit_decided_at = now(),
        deposit_decided_by = (select auth.uid()),
        status = 'confirmed',
        updated_at = now()
    where id = p_appointment_id;
  else
    update public.appointments
    set deposit_status = 'rejected',
        deposit_decided_at = now(),
        deposit_decided_by = (select auth.uid()),
        status = 'cancelled',
        cancellation_reason = 'deposit_rejected',
        cancelled_at = now(),
        cancelled_by = (select auth.uid()),
        updated_at = now()
    where id = p_appointment_id;
  end if;
  -- Group deposit decision applies to the whole group at once.
  if v_appt.group_id is not null then
    perform pg_catalog.set_config(
      'menuun.suppress_appointment_notifications', '1', true);
    if p_confirm then
      update public.appointments
      set status = 'confirmed', updated_at = now()
      where group_id = v_appt.group_id and status = 'pending'
        and id <> p_appointment_id;
    else
      update public.appointments
      set status = 'cancelled',
          cancellation_reason = 'deposit_rejected',
          cancelled_at = now(),
          cancelled_by = (select auth.uid()),
          updated_at = now()
      where group_id = v_appt.group_id
        and status in ('pending', 'confirmed', 'reschedule_requested')
        and id <> p_appointment_id;
    end if;
    perform pg_catalog.set_config(
      'menuun.suppress_appointment_notifications', '0', true);
  end if;
  return private.appointment_summary(p_appointment_id, false);
end;
$function$;


-- B17. One reminder per group.
create or replace function private.list_due_reminders(
  p_salon_id uuid,
  p_limit integer default 50
)
returns table (
  appointment_id uuid,
  booking_code text,
  customer_name text,
  customer_phone text,
  status text,
  starts_at timestamptz,
  ends_at timestamptz,
  barber_id uuid,
  barber_name text,
  service_names_ar text[],
  service_names_en text[],
  price_sar_snapshot numeric,
  offset_hours integer,
  due_at timestamptz,
  salon_name_ar text,
  salon_name_en text,
  timezone text,
  reminder_template text,
  manage_link_available boolean,
  manage_link_requires_rotation boolean
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_policy public.salon_client_policies%rowtype;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist']);
  perform private.expire_stale_pending(p_salon_id);
  v_policy := private.ensure_salon_client_policy(p_salon_id);
  if not v_policy.reminders_enabled then
    return;
  end if;
  -- Inactive/unpublished salon: no reminder queue (rotation is
  -- blocked too, so a reminder could not carry a working link).
  if not exists (
    select 1 from public.salons s
    where s.id = p_salon_id and s.is_active and s.is_published
  ) then
    return;
  end if;

  return query
  select
    a.id,
    a.booking_code::text,
    a.customer_name::text,
    a.customer_phone::text,
    a.status::text,
    a.starts_at,
    a.ends_at,
    a.barber_id,
    b.display_name::text,
    coalesce(items.names_ar, array[a.service_name_ar_snapshot::text]),
    coalesce(items.names_en, array[a.service_name_en_snapshot::text]),
    a.price_sar_snapshot,
    candidate.offset_hours,
    a.starts_at
      - pg_catalog.make_interval(hours => candidate.offset_hours),
    s.name_ar::text,
    s.name_en::text,
    s.timezone::text,
    v_policy.reminder_template::text,
    exists (
      select 1 from private.appointment_manage_tokens t
      where t.appointment_id = a.id
        and t.revoked_at is null and t.expires_at > now()),
    true
  from public.appointments a
  join public.salons s on s.id = a.salon_id
  left join public.barbers b
    on b.id = a.barber_id and b.salon_id = a.salon_id
  left join lateral (
    select
      array_agg(i.service_name_ar_snapshot::text
                order by i.sort_order) as names_ar,
      array_agg(i.service_name_en_snapshot::text
                order by i.sort_order) as names_en
    from public.appointment_items i
    where i.appointment_id = a.id
  ) items on true
  cross join lateral (
    select min(o) as offset_hours
    from pg_catalog.unnest(v_policy.reminder_offsets_hours) o
    where now() >= a.starts_at - pg_catalog.make_interval(hours => o)
  ) candidate
  where a.salon_id = p_salon_id
    and a.status in ('pending', 'confirmed', 'reschedule_requested')
    and a.starts_at > now()
    and candidate.offset_hours is not null
    -- One reminder per group: only the earliest active child.
    and (a.group_id is null or (
      not exists (
        select 1 from public.appointments sib
        where sib.group_id = a.group_id
          and sib.status in ('pending', 'confirmed',
                             'reschedule_requested')
          and (sib.starts_at, sib.group_position)
              < (a.starts_at, a.group_position))
      -- And never a second reminder for the same group+offset, even
      -- if the reminded child was later cancelled.
      and not exists (
        select 1 from public.appointment_reminders r2
        join public.appointments sib2 on sib2.id = r2.appointment_id
        where sib2.group_id = a.group_id
          and r2.offset_hours = candidate.offset_hours)))
    and not exists (
      select 1 from public.appointment_reminders r
      where r.appointment_id = a.id
        and r.offset_hours = candidate.offset_hours)
  order by a.starts_at asc, a.id asc
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$function$;


-- B18. Deposit guard is group-aware; event recording can be
-- suppressed for the mechanical phase of a group move.
create or replace function private.guard_deposit_fields()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if current_user in ('anon', 'authenticated')
     and (new.deposit_status is distinct from old.deposit_status
          or new.deposit_amount_sar is distinct from old.deposit_amount_sar
          or new.deposit_deadline is distinct from old.deposit_deadline
          or new.deposit_decided_at is distinct from old.deposit_decided_at
          or new.deposit_decided_by is distinct from old.deposit_decided_by)
  then
    raise exception 'DEPOSIT_RPC_REQUIRED' using errcode = '42501';
  end if;
  -- Confirming the appointment while its deposit is still awaiting
  -- would silently skip the deposit decision; force the explicit
  -- one-tap deposit confirmation instead.
  if old.deposit_status = 'awaiting'
     and new.status = 'confirmed'
     and new.deposit_status = 'awaiting' then
    raise exception 'DEPOSIT_AWAITING_CONFIRMATION' using errcode = '22023';
  end if;
  -- Confirming ANY group child while the group deposit is awaiting
  -- would bypass the one-tap deposit decision (review blocker 2).
  -- The decision RPC confirms the root first (deposit_status becomes
  -- 'confirmed'), so its cascade passes this guard.
  if new.status = 'confirmed' and old.status <> 'confirmed'
     and new.group_id is not null
     and exists (
       select 1 from public.appointments holder
       where holder.group_id = new.group_id
         and holder.id <> new.id
         and holder.deposit_status = 'awaiting') then
    raise exception 'DEPOSIT_AWAITING_CONFIRMATION' using errcode = '22023';
  end if;
  if new.status = 'cancelled'
     and old.deposit_status = 'awaiting'
     and new.deposit_status = 'awaiting' then
    new.deposit_status := 'expired';
    new.deposit_decided_at := coalesce(new.deposit_decided_at, now());
  end if;
  return new;
end;
$function$;
revoke all on function private.guard_deposit_fields()
  from public, anon, authenticated;

drop trigger if exists appointments_guard_deposit_fields
  on public.appointments;
create trigger appointments_guard_deposit_fields
  before update on public.appointments
  for each row execute function private.guard_deposit_fields();

-- ---------------------------------------------------------------------------
-- 3. Lazy expiry now also releases deposit holds past their deadline
-- ---------------------------------------------------------------------------


create or replace function public.record_appointment_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor_kind text := private.current_actor_kind();
  v_actor_label text := case
    when private.current_actor_kind() = 'client_link'
    then 'العميل عبر الرابط' else null end;
begin
  -- Two-phase group reschedule moves children via a temporary time;
  -- that mechanical step must not write audit events or count
  -- toward the client reschedule limit.
  if coalesce(current_setting(
       'menuun.suppress_appointment_events', true), '0') = '1' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    insert into public.appointment_events
      (salon_id, appointment_id, actor_user_id, from_status, to_status,
       reason, event_kind, metadata, actor_kind, actor_label)
    values
      (new.salon_id, new.id, (select auth.uid()), null, new.status,
       'appointment_created', 'created',
       jsonb_build_object(
         'starts_at', new.starts_at,
         'barber_id', new.barber_id,
         'source', new.source,
         'booking_code', new.booking_code),
       v_actor_kind, v_actor_label);
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into public.appointment_events
      (salon_id, appointment_id, actor_user_id, from_status, to_status,
       reason, event_kind, metadata, actor_kind, actor_label)
    values
      (new.salon_id, new.id, (select auth.uid()), old.status, new.status,
       case when new.status = 'cancelled'
            then new.cancellation_reason else null end,
       'status_changed',
       jsonb_build_object('actor_kind', v_actor_kind),
       v_actor_kind, v_actor_label);
  end if;

  if new.starts_at is distinct from old.starts_at
     or new.ends_at is distinct from old.ends_at then
    insert into public.appointment_events
      (salon_id, appointment_id, actor_user_id, from_status, to_status,
       reason, event_kind, metadata, actor_kind, actor_label)
    values
      (new.salon_id, new.id, (select auth.uid()), old.status, new.status,
       null, 'rescheduled',
       jsonb_build_object(
         'old_starts_at', old.starts_at, 'new_starts_at', new.starts_at,
         'old_ends_at', old.ends_at, 'new_ends_at', new.ends_at,
         'actor_kind', v_actor_kind),
       v_actor_kind, v_actor_label);
  end if;

  if new.barber_id is distinct from old.barber_id then
    insert into public.appointment_events
      (salon_id, appointment_id, actor_user_id, from_status, to_status,
       reason, event_kind, metadata, actor_kind, actor_label)
    values
      (new.salon_id, new.id, (select auth.uid()), old.status, new.status,
       null, 'reassigned',
       jsonb_build_object(
         'old_barber_id', old.barber_id, 'new_barber_id', new.barber_id),
       v_actor_kind, v_actor_label);
  end if;

  if new.internal_note is distinct from old.internal_note then
    insert into public.appointment_events
      (salon_id, appointment_id, actor_user_id, from_status, to_status,
       reason, event_kind, metadata, actor_kind, actor_label)
    values
      (new.salon_id, new.id, (select auth.uid()), old.status, new.status,
       null, 'note_updated', '{}'::jsonb, v_actor_kind, v_actor_label);
  end if;

  if new.archived_at is distinct from old.archived_at then
    insert into public.appointment_events
      (salon_id, appointment_id, actor_user_id, from_status, to_status,
       reason, event_kind, metadata, actor_kind, actor_label)
    values
      (new.salon_id, new.id, (select auth.uid()), old.status, new.status,
       null,
       case when new.archived_at is null then 'unarchived'
            else 'archived' end,
       '{}'::jsonb, v_actor_kind, v_actor_label);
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


-- B19. Single-appointment RPCs delegate for group tokens;
-- list_appointments carries group fields for the studio.
create or replace function private.cancel_managed_appointment(
  p_token text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_resolved record;
  v_appt public.appointments%rowtype;
  v_notice integer;
begin
  select * into v_resolved
  from private.resolve_manage_token(p_token, true);
  if v_resolved.error_code is not null then
    return jsonb_build_object('ok', false, 'error', v_resolved.error_code);
  end if;
  if length(coalesce(p_reason, '')) > 500 then
    return jsonb_build_object(
      'ok', false, 'error', 'INVALID_CANCELLATION_REASON');
  end if;
  select * into v_appt from public.appointments a
  where a.id = v_resolved.appointment_id;
  -- A group token must never dismantle the group one child at a
  -- time through the single-appointment RPC: delegate to group.
  if v_appt.group_id is not null then
    return private.cancel_managed_group(p_token, null, p_reason);
  end if;
  -- Snapshot terms; salon active/published state deliberately does
  -- not block cancellation (the client must always be able to exit).
  select coalesce(v_appt.cancel_notice_hours_snapshot,
                  p.cancel_notice_hours, 4) into v_notice
  from (select 1) one
  left join public.salon_client_policies p
    on p.salon_id = v_appt.salon_id;

  if now() >= v_appt.starts_at
     or now() > v_appt.starts_at
          - pg_catalog.make_interval(hours => v_notice) then
    return jsonb_build_object(
      'ok', false, 'error', 'CANCEL_NOTICE_PERIOD_PASSED',
      'appointment',
      private.managed_payload_with_group(v_appt.id));
  end if;

  perform pg_catalog.set_config(
    'menuun.actor_kind', 'client_link', true);
  update public.appointments
  set status = 'cancelled',
      cancellation_reason = coalesce(
        nullif(trim(coalesce(p_reason, '')), ''),
        'ألغى العميل عبر رابط الإدارة'),
      -- The client's own words are client-visible by definition.
      cancellation_reason_client =
        nullif(trim(coalesce(p_reason, '')), ''),
      cancelled_at = now(),
      cancelled_by = null,
      updated_at = now()
  where id = v_appt.id;

  -- Payload after cancellation: can_* are false. The link stays
  -- read-only until its real expiry (appointment end + 48h) so the
  -- client sees an honest cancelled state instead of "invalid link".
  return jsonb_build_object(
    'ok', true,
    'appointment', private.managed_payload_with_group(v_appt.id));
end;
$function$;


create or replace function private.reschedule_managed_appointment(
  p_token text,
  p_starts_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_resolved record;
  v_appt public.appointments%rowtype;
  v_salon public.salons%rowtype;
  v_notice integer;
  v_new_ends_at timestamptz;
  v_new_blocked_until timestamptz;
  v_service_ids uuid[];
  v_local_start timestamp;
  v_recent_reschedules integer;
begin
  select * into v_resolved
  from private.resolve_manage_token(p_token, true);
  if v_resolved.error_code is not null then
    return jsonb_build_object('ok', false, 'error', v_resolved.error_code);
  end if;
  select * into v_appt from public.appointments a
  where a.id = v_resolved.appointment_id;
  if v_appt.group_id is not null then
    return private.reschedule_managed_group(p_token, p_starts_at);
  end if;
  select * into v_salon from public.salons s where s.id = v_appt.salon_id;
  select coalesce(v_appt.reschedule_notice_hours_snapshot,
                  p.reschedule_notice_hours, 4) into v_notice
  from (select 1) one
  left join public.salon_client_policies p
    on p.salon_id = v_appt.salon_id;

  if not (v_salon.is_active and v_salon.is_published) then
    return jsonb_build_object(
      'ok', false, 'error', 'SALON_NOT_AVAILABLE',
      'appointment',
      private.managed_payload_with_group(v_appt.id));
  end if;

  if p_starts_at is null
     or p_starts_at <= now()
     or p_starts_at > now() + interval '90 days' then
    return jsonb_build_object(
      'ok', false, 'error', 'INVALID_APPOINTMENT_TIME');
  end if;
  if now() >= v_appt.starts_at
     or now() > v_appt.starts_at
          - pg_catalog.make_interval(hours => v_notice)
     or p_starts_at < now()
          + pg_catalog.make_interval(hours => v_notice) then
    return jsonb_build_object(
      'ok', false, 'error', 'RESCHEDULE_NOTICE_PERIOD_PASSED',
      'appointment',
      private.managed_payload_with_group(v_appt.id));
  end if;
  if p_starts_at = v_appt.starts_at then
    return jsonb_build_object(
      'ok', true,
      'appointment', private.managed_payload_with_group(v_appt.id));
  end if;

  -- Server-side 30-minute grid in salon-local time (the slot list is
  -- a convenience, not the boundary): off-grid starts are refused
  -- even from a hand-crafted RPC call.
  v_local_start := p_starts_at at time zone v_salon.timezone;
  if extract(second from v_local_start) <> 0
     or extract(minute from v_local_start)::integer % 30 <> 0 then
    return jsonb_build_object(
      'ok', false, 'error', 'INVALID_APPOINTMENT_TIME');
  end if;

  -- Per-appointment abuse cap: at most 5 client-link reschedules in
  -- any rolling 24h (counted from the audit events this RPC itself
  -- produces; staff moves do not consume the client's budget).
  select count(*) into v_recent_reschedules
  from public.appointment_events e
  where e.appointment_id = v_appt.id
    and e.event_kind = 'rescheduled'
    and e.actor_kind = 'client_link'
    and e.created_at > now() - interval '24 hours';
  if v_recent_reschedules >= 5 then
    return jsonb_build_object(
      'ok', false, 'error', 'RESCHEDULE_LIMIT_REACHED',
      'appointment',
      private.managed_payload_with_group(v_appt.id));
  end if;

  v_new_ends_at := p_starts_at + (v_appt.ends_at - v_appt.starts_at);
  v_new_blocked_until := v_appt.blocked_until
    + (p_starts_at - v_appt.starts_at);

  if v_appt.barber_id is not null then
    if not exists (
      select 1 from public.barbers b
      where b.id = v_appt.barber_id
        and b.salon_id = v_appt.salon_id and b.is_active
    ) then
      return jsonb_build_object(
        'ok', false, 'error', 'APPOINTMENT_CONFLICT');
    end if;
    select coalesce(array_agg(i.service_id order by i.sort_order),
                    array[v_appt.service_id])
      into v_service_ids
    from public.appointment_items i
    where i.appointment_id = v_appt.id;
    if not private.barber_offers_services(
         v_appt.salon_id, v_appt.barber_id, v_service_ids)
       or not private.barber_available(
            v_appt.salon_id, v_appt.barber_id, p_starts_at,
            v_new_blocked_until, v_appt.id, false) then
      return jsonb_build_object(
        'ok', false, 'error', 'APPOINTMENT_CONFLICT');
    end if;
  elsif not private.salon_open_for_span(
          v_appt.salon_id, p_starts_at, v_new_blocked_until) then
    return jsonb_build_object(
      'ok', false, 'error', 'APPOINTMENT_CONFLICT');
  end if;

  perform pg_catalog.set_config(
    'menuun.actor_kind', 'client_link', true);
  begin
    update public.appointments
    set starts_at = p_starts_at,
        ends_at = v_new_ends_at,
        status = case when status = 'reschedule_requested'
                      then 'confirmed' else status end,
        updated_at = now()
    where id = v_appt.id;
  exception
    when exclusion_violation then
      return jsonb_build_object(
        'ok', false, 'error', 'APPOINTMENT_CONFLICT');
  end;

  insert into public.notifications
    (salon_id, user_id, kind, title, body, appointment_id, payload)
  select distinct on (sm.user_id) v_appt.salon_id, sm.user_id,
         'appointment_client_rescheduled',
         'appointment_client_rescheduled',
         'appointment_client_rescheduled',
         v_appt.id,
         jsonb_build_object(
           'appointment_id', v_appt.id,
           'status', v_appt.status,
           'customer_name', v_appt.customer_name,
           'actor_kind', 'client_link',
           'old_starts_at', v_appt.starts_at,
           'new_starts_at', p_starts_at)
  from public.salon_members sm
  where sm.salon_id = v_appt.salon_id
    and sm.is_active
    and (sm.role in ('owner', 'manager', 'receptionist')
         or (sm.role = 'specialist'
             and v_appt.barber_id is not null
             and sm.barber_id = v_appt.barber_id))
  order by sm.user_id;

  return jsonb_build_object(
    'ok', true,
    'appointment', private.managed_payload_with_group(v_appt.id));
end;
$function$;


create or replace function private.get_managed_slots(
  p_token text,
  p_date date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_resolved record;
  v_appt public.appointments%rowtype;
  v_salon public.salons%rowtype;
  v_notice integer;
  v_blocked_minutes integer;
  v_local_today date;
  v_slots jsonb;
begin
  select * into v_resolved from private.resolve_manage_token(p_token);
  if v_resolved.error_code is not null then
    return jsonb_build_object('ok', false, 'error', v_resolved.error_code);
  end if;
  select * into v_appt from public.appointments a
  where a.id = v_resolved.appointment_id;
  if v_appt.group_id is not null then
    return private.get_managed_group_slots(p_token, p_date);
  end if;
  select * into v_salon from public.salons s where s.id = v_appt.salon_id;
  select coalesce(v_appt.reschedule_notice_hours_snapshot,
                  p.reschedule_notice_hours, 4) into v_notice
  from (select 1) one
  left join public.salon_client_policies p
    on p.salon_id = v_appt.salon_id;

  if p_date is null then
    return jsonb_build_object(
      'ok', false, 'error', 'INVALID_AVAILABILITY_DATE');
  end if;
  v_local_today := (now() at time zone v_salon.timezone)::date;
  if p_date < v_local_today or p_date > v_local_today + 90 then
    return jsonb_build_object(
      'ok', false, 'error', 'INVALID_AVAILABILITY_DATE');
  end if;

  if not (v_salon.is_active and v_salon.is_published)
     or now() >= v_appt.starts_at
     or now() > v_appt.starts_at
          - pg_catalog.make_interval(hours => v_notice) then
    return jsonb_build_object(
      'ok', true, 'date', p_date, 'timezone', v_salon.timezone::text,
      'can_reschedule', false, 'slots', '[]'::jsonb);
  end if;

  v_blocked_minutes := (extract(epoch from
    (v_appt.blocked_until - v_appt.starts_at)) / 60)::integer;

  select coalesce(jsonb_agg(slot order by slot ->> 'starts_at'),
                  '[]'::jsonb)
  into v_slots
  from (
    select jsonb_build_object(
      'starts_at', candidate.slot_start,
      'barber_id', v_appt.barber_id,
      'barber_name', (
        select b.display_name::text from public.barbers b
        where b.id = v_appt.barber_id)) as slot
    from public.business_hours h
    join lateral pg_catalog.generate_series(
      p_date::timestamp + h.opens_at,
      p_date::timestamp + h.closes_at
        - pg_catalog.make_interval(mins => v_blocked_minutes),
      interval '30 minutes'
    ) as candidate_local(local_start) on true
    cross join lateral (
      select (candidate_local.local_start
              at time zone v_salon.timezone) as slot_start
    ) candidate
    where h.salon_id = v_appt.salon_id
      and h.weekday = extract(dow from p_date)::smallint
      and not h.is_closed
      and h.opens_at is not null and h.closes_at is not null
      and h.closes_at > h.opens_at
      and candidate.slot_start
          >= now() + pg_catalog.make_interval(hours => v_notice)
      and candidate.slot_start <= now() + interval '90 days'
      and candidate.slot_start <> v_appt.starts_at
      and (
        (v_appt.barber_id is not null
         and exists (
           select 1 from public.barbers b
           where b.id = v_appt.barber_id
             and b.salon_id = v_appt.salon_id and b.is_active)
         and private.barber_available(
               v_appt.salon_id, v_appt.barber_id, candidate.slot_start,
               candidate.slot_start
                 + pg_catalog.make_interval(mins => v_blocked_minutes),
               v_appt.id, false))
        or (v_appt.barber_id is null
            and private.salon_open_for_span(
                  v_appt.salon_id, candidate.slot_start,
                  candidate.slot_start
                    + pg_catalog.make_interval(
                        mins => v_blocked_minutes)))
      )
  ) offered;

  return jsonb_build_object(
    'ok', true, 'date', p_date, 'timezone', v_salon.timezone::text,
    'can_reschedule', true, 'slots', v_slots);
end;
$function$;


drop function if exists public.list_appointments(
  uuid, timestamptz, timestamptz, text[], uuid, text, boolean, text,
  integer, timestamptz, uuid);
drop function if exists private.list_appointments(
  uuid, timestamptz, timestamptz, text[], uuid, text, boolean, text,
  integer, timestamptz, uuid);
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
  total_count bigint,
  group_id uuid,
  group_position integer,
  participant_label text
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
    c.total,
    c.group_id,
    c.group_position,
    c.participant_label::text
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
  total_count bigint,
  group_id uuid,
  group_position integer,
  participant_label text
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


-- [/pglite:group]

commit;
