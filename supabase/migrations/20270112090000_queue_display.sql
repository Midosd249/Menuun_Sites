-- Menuun Sites / Queue display — waiting-room TV board (2027-01-12)
--
-- Apply ONLY to the salons Supabase project ref kphypflbkbcvgcaupxxm.
-- Verify the project ref in the dashboard URL before running. NEVER apply
-- this to any other project (in particular not the restaurants project
-- Menu_V3, ref ublxptcqefujkbeepylc).
--
-- Contents:
--  1. Queue stamps on appointments (arrived_at / called_at /
--     serving_started_at). The appointment lifecycle is untouched:
--     queue state is DERIVED from the stamps (serving > called >
--     waiting > upcoming). Stamps clear automatically when an
--     appointment is rescheduled, and called/serving clear on a
--     terminal status. No direct API writes: column grants give
--     authenticated SELECT only; every change goes through the
--     role-checked RPCs below. Anon gets nothing on the table.
--  2. One display link per salon (private.salon_queue_displays, no API
--     grants at all): 32 random bytes, base64url (43 chars), returned
--     exactly once at creation/rotation; only its sha256 hash is
--     stored (same pattern as the batch-4 manage token). Rotation and
--     revocation take effect on the very next poll — the TV needs no
--     login, the token in /queue/<token> is the only credential.
--     Display settings live on the same row: display_mode
--     ('code' default | 'first_name' | 'code_first_name' — there is
--     deliberately NO full-name mode), show_service, show_specialist,
--     sound_default.
--  3. Privacy projection (the point of this migration):
--     get_queue_display(p_token) is the ONLY anonymous door and it
--     builds every entry field-by-field: short code (first 4 chars of
--     the booking code), first name ONLY when the salon opted into a
--     first-name mode, state, position, party size, service and
--     specialist names (each toggleable), start time and a wait
--     estimate. It never selects customer_phone, the full
--     customer_name, price or notes, so they cannot leak. Wrong /
--     revoked tokens and inactive salons are indistinguishable
--     ({ok:false,error:'QUEUE_DISPLAY_INVALID'}); guessing is
--     rate-limited per IP + token fingerprint like the manage link,
--     while a valid token polling every ~10s is never blocked.
--     Only confirmed / reschedule_requested appointments for the
--     salon-local today reach the TV (plus anyone already
--     arrived/called/serving from earlier today). Pending requests
--     never appear on the screen.
--  4. Groups are ONE turn: children collapse into a single entry with
--     party_size; parallel groups take the longest child duration,
--     sequential groups sum. Marking arrived / calling / serving any
--     child applies to the whole group. Walk-ins (source='walk_in')
--     and every manual source flow through the same board.
--  5. Wait estimates come from real booked durations (+buffer): the
--     serving remainder plus everyone physically ahead in the same
--     specialist lane; upcoming entries are never estimated earlier
--     than their appointment time. Estimates are labelled approximate
--     in the UI.
--  6. Studio RPCs (authenticated, role-checked):
--       get_queue_display_status / rotate_queue_display_token /
--       revoke_queue_display_token / update_queue_display_settings
--       (token management + settings: owner/manager; status also
--       receptionist), get_queue_board (front desk; specialist sees
--       only entries involving their own profile),
--       set_queue_state ('arrived'|'called'|'serving'|'waiting'|
--       'reset'), call_next_in_queue (per-lane re-announce/promote,
--       or earliest arrived overall).
--     Queue actions are audit-logged in appointment_events
--     (queue_arrived / queue_called / queue_serving / queue_waiting /
--     queue_reset), one event per turn on the root appointment.
--  7. Client turn tracking reuses the batch-4 manage token (no new
--     credential): get_managed_queue_position(p_token) returns only
--     the caller's own state / people ahead / wait estimate — nothing
--     about any other client.
--
-- DEPLOY ORDER: code first, then this migration. The code tolerates
-- the pre-migration schema: missing RPCs render an honest
-- «غير مفعّلة بعد» state in the studio, on the TV page and in the
-- client manage page, and nothing else changes. After the migration,
-- old code keeps working (new columns are additive, lifecycle and
-- existing RPCs untouched).
--
-- This migration is re-runnable (idempotent): tables/columns/indexes
-- use IF NOT EXISTS, constraints/triggers are dropped if they exist
-- and recreated, functions use CREATE OR REPLACE, grants converge.

begin;

-- ---------------------------------------------------------------------------
-- 1. Queue stamps + audit kinds
-- ---------------------------------------------------------------------------
alter table public.appointments
  add column if not exists arrived_at timestamptz,
  add column if not exists called_at timestamptz,
  add column if not exists serving_started_at timestamptz;

-- Staff may read the stamps (RLS still scopes rows by role); writes
-- stay RPC-only. Anon: nothing, as before.
grant select (arrived_at, called_at, serving_started_at)
  on public.appointments to authenticated;
revoke update (arrived_at, called_at, serving_started_at)
  on public.appointments from anon, authenticated;

create index if not exists appointments_queue_today_idx
  on public.appointments (salon_id, starts_at)
  where status in ('confirmed', 'reschedule_requested');

alter table public.appointment_events
  drop constraint if exists appointment_events_event_kind_check;
alter table public.appointment_events
  add constraint appointment_events_event_kind_check
  check (event_kind in ('created', 'status_changed', 'rescheduled',
                        'reassigned', 'note_updated', 'archived',
                        'unarchived', 'manage_token_rotated',
                        'reminder_sent', 'queue_arrived', 'queue_called',
                        'queue_serving', 'queue_waiting', 'queue_reset'));

-- A rescheduled appointment has not arrived for its new time; a
-- finished one is no longer being called or served. Whoever moves it
-- (studio, client link, lazy expiry) gets the same cleanup.
create or replace function private.sync_queue_state_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.starts_at is distinct from old.starts_at then
    new.arrived_at := null;
    new.called_at := null;
    new.serving_started_at := null;
  elsif new.status in ('completed', 'cancelled', 'no_show')
        and old.status is distinct from new.status then
    new.called_at := null;
    new.serving_started_at := null;
  end if;
  return new;
end;
$function$;
revoke all on function private.sync_queue_state_lifecycle()
  from public, anon, authenticated;

drop trigger if exists appointments_queue_lifecycle
  on public.appointments;
create trigger appointments_queue_lifecycle
  before update of starts_at, status on public.appointments
  for each row execute function private.sync_queue_state_lifecycle();

-- ---------------------------------------------------------------------------
-- 2. Display link + settings (hash-only, private schema, no API grants)
-- ---------------------------------------------------------------------------
create table if not exists private.salon_queue_displays (
  salon_id uuid primary key references public.salons (id) on delete cascade,
  token_hash bytea not null unique
    check (pg_catalog.octet_length(token_hash) = 32),
  display_mode text not null default 'code'
    check (display_mode in ('code', 'first_name', 'code_first_name')),
  show_service boolean not null default true,
  show_specialist boolean not null default true,
  sound_default boolean not null default false,
  revoked_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  rotated_at timestamptz,
  last_seen_at timestamptz
);
alter table private.salon_queue_displays enable row level security;
revoke all on table private.salon_queue_displays
  from public, anon, authenticated;

-- Failed display-token attempts, for rate limiting (same shape and
-- salted-IP-hash pattern as private.manage_link_rate_events).
create table if not exists private.queue_display_rate_events (
  id bigint generated always as identity primary key,
  ip_hash text,
  token_fingerprint bytea not null
    check (pg_catalog.octet_length(token_fingerprint) = 32),
  created_at timestamptz not null default now()
);
create index if not exists queue_display_rate_events_ip_time_idx
  on private.queue_display_rate_events (ip_hash, created_at desc)
  where ip_hash is not null;
create index if not exists queue_display_rate_events_token_time_idx
  on private.queue_display_rate_events (token_fingerprint, created_at desc);
create index if not exists queue_display_rate_events_time_idx
  on private.queue_display_rate_events (created_at);
alter table private.queue_display_rate_events enable row level security;
revoke all on table private.queue_display_rate_events
  from public, anon, authenticated;

create or replace function private.queue_settings_json(
  p_row private.salon_queue_displays
)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'display_mode', coalesce(p_row.display_mode, 'code'),
    'show_service', coalesce(p_row.show_service, true),
    'show_specialist', coalesce(p_row.show_specialist, true),
    'sound_default', coalesce(p_row.sound_default, false));
$function$;
revoke all on function private.queue_settings_json(private.salon_queue_displays)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The board computation (shared by studio, TV and client position)
--
-- Returns a jsonb ARRAY of entries for the salon-local today, ordered
-- lane by lane (unassigned last), each entry annotated with position,
-- position_ahead, estimated_wait_minutes and estimated_start_at.
-- Internal shape: includes customer_name for the STUDIO board; the
-- public TV projection below rebuilds entries field-by-field and
-- never copies it. customer_phone is not selected anywhere here.
-- ---------------------------------------------------------------------------
create or replace function private.queue_entries(
  p_salon_id uuid,
  p_include_pending boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_timezone text;
  v_today_start timestamptz;
  v_today_end timestamptz;
  v_entries jsonb;
begin
  select s.timezone into v_timezone
  from public.salons s where s.id = p_salon_id;
  if v_timezone is null then
    return '[]'::jsonb;
  end if;
  v_today_start := ((now() at time zone v_timezone)::date)::timestamp
    at time zone v_timezone;
  v_today_end := v_today_start + interval '1 day';

  with visible as (
    select a.*,
           g.responsible_name,
           g.mode_used,
           b.display_name as barber_name,
           b.display_name_en as barber_name_en
    from public.appointments a
    left join public.appointment_groups g
      on g.salon_id = a.salon_id and g.id = a.group_id
    left join public.barbers b
      on b.salon_id = a.salon_id and b.id = a.barber_id
    where a.salon_id = p_salon_id
      and a.archived_at is null
      and (
        a.status in ('confirmed', 'reschedule_requested')
        or (p_include_pending and a.status = 'pending')
      )
      and (
        (a.starts_at >= v_today_start and a.starts_at < v_today_end)
        -- Already here from earlier today (late finish past midnight
        -- of the salon day boundary still belongs on the board).
        or (
          (a.arrived_at is not null or a.called_at is not null
           or a.serving_started_at is not null)
          and a.starts_at >= v_today_start - interval '12 hours'
          and a.starts_at < v_today_end
        )
      )
  ),
  collapsed as (
    select
      coalesce(v.group_id, v.id) as entry_key,
      (pg_catalog.array_agg(v.id
         order by v.group_position nulls first, v.id))[1]
        as appointment_id,
      pg_catalog.array_agg(v.id
        order by v.group_position nulls first, v.id) as appointment_ids,
      v.group_id,
      count(*)::integer as party_size,
      coalesce(
        (pg_catalog.array_agg(v.responsible_name
           order by v.group_position nulls first, v.id))[1],
        (pg_catalog.array_agg(v.customer_name
           order by v.group_position nulls first, v.id))[1]
      ) as customer_name,
      (pg_catalog.array_agg(v.booking_code
         order by v.group_position nulls first, v.id))[1] as booking_code,
      (pg_catalog.array_agg(v.barber_id
         order by v.group_position nulls first, v.id))[1] as barber_id,
      (select pg_catalog.array_agg(distinct x)
         from pg_catalog.unnest(
           pg_catalog.array_agg(v.barber_id)) as x
         where x is not null) as barber_ids,
      (select pg_catalog.array_agg(distinct x)
         from pg_catalog.unnest(
           pg_catalog.array_agg(v.barber_name)) as x
         where x is not null) as barber_names,
      (select pg_catalog.array_agg(distinct x)
         from pg_catalog.unnest(
           pg_catalog.array_agg(v.barber_name_en)) as x
         where x is not null) as barber_names_en,
      (select pg_catalog.array_agg(distinct x)
         from pg_catalog.unnest(
           pg_catalog.array_agg(v.service_name_ar_snapshot)) as x
         where x is not null and x <> '') as service_names_ar,
      (select pg_catalog.array_agg(distinct x)
         from pg_catalog.unnest(
           pg_catalog.array_agg(v.service_name_en_snapshot)) as x
         where x is not null and x <> '') as service_names_en,
      min(v.starts_at) as starts_at,
      max(v.ends_at) as ends_at,
      case
        when (pg_catalog.array_agg(v.mode_used
                order by v.group_position nulls first, v.id))[1]
             = 'parallel'
          then max(v.duration_minutes_snapshot
                   + coalesce(v.buffer_minutes_snapshot, 0))
        else sum(v.duration_minutes_snapshot
                 + coalesce(v.buffer_minutes_snapshot, 0))
      end::integer as duration_minutes,
      (pg_catalog.array_agg(v.status
         order by v.group_position nulls first, v.id))[1] as status,
      (pg_catalog.array_agg(v.source
         order by v.group_position nulls first, v.id))[1] as source,
      min(v.arrived_at) as arrived_at,
      max(v.called_at) as called_at,
      min(v.serving_started_at) as serving_started_at
    from visible v
    group by coalesce(v.group_id, v.id), v.group_id
  ),
  stated as (
    select c.*,
      case
        when c.serving_started_at is not null then 'serving'
        when c.called_at is not null then 'called'
        when c.arrived_at is not null then 'waiting'
        else 'upcoming'
      end as state,
      case
        when c.serving_started_at is not null then 0
        when c.called_at is not null then 1
        when c.arrived_at is not null then 2
        else 3
      end as state_rank,
      coalesce(c.serving_started_at, c.called_at, c.arrived_at,
               c.starts_at) as sort_stamp,
      case
        when c.serving_started_at is not null then
          least(c.duration_minutes,
                greatest(0, ceil(
                  c.duration_minutes
                  - extract(epoch from (now() - c.serving_started_at))
                    / 60.0)))::integer
        else c.duration_minutes
      end as ahead_weight
    from collapsed c
  ),
  annotated as (
    select s.*,
      coalesce(sum(s.ahead_weight) over w_ahead, 0)::integer
        as ahead_minutes,
      (sum(case when s.state = 'serving' then 0 else 1 end) over w_upto)
        ::integer as queue_position
    from stated s
    window
      w_ahead as (
        partition by s.barber_id
        order by s.state_rank, s.sort_stamp, s.starts_at, s.entry_key
        rows between unbounded preceding and 1 preceding),
      w_upto as (
        partition by s.barber_id
        order by s.state_rank, s.sort_stamp, s.starts_at, s.entry_key
        rows between unbounded preceding and current row)
  )
  select coalesce(pg_catalog.jsonb_agg(entry order by
           (entry ->> 'barber_id') is null,
           entry -> 'barber_names' ->> 0,
           (entry ->> 'state_rank')::integer,
           entry ->> 'sort_stamp',
           entry ->> 'starts_at'), '[]'::jsonb)
  into v_entries
  from (
    select pg_catalog.jsonb_build_object(
      'entry_key', a.entry_key,
      'appointment_id', a.appointment_id,
      'appointment_ids', pg_catalog.to_jsonb(a.appointment_ids),
      'group_id', a.group_id,
      'party_size', a.party_size,
      'customer_name', a.customer_name,
      'first_name', case
        when pg_catalog.split_part(pg_catalog.regexp_replace(
               pg_catalog.btrim(a.customer_name), '\s+', ' ', 'g'), ' ', 1)
             ~ '[0-9]{5,}'
          or pg_catalog.char_length(pg_catalog.split_part(
               pg_catalog.regexp_replace(pg_catalog.btrim(a.customer_name),
                                         '\s+', ' ', 'g'), ' ', 1)) > 16
        then null
        else nullif(pg_catalog.split_part(
          pg_catalog.regexp_replace(pg_catalog.btrim(a.customer_name),
                                    '\s+', ' ', 'g'), ' ', 1), '') end,
      'booking_code', a.booking_code,
      'code', case
        when a.booking_code ~ '^M-[A-Z0-9]{4,8}$'
          then pg_catalog.substr(a.booking_code, 3, 4)
        when a.booking_code ~ '^[A-Z0-9]{4,8}$'
          then pg_catalog.substr(a.booking_code, 1, 4)
        else null end,
      'barber_id', a.barber_id,
      'barber_ids', pg_catalog.to_jsonb(coalesce(a.barber_ids, '{}'::uuid[])),
      'barber_names', pg_catalog.to_jsonb(coalesce(a.barber_names, '{}'::text[])),
      'barber_names_en', pg_catalog.to_jsonb(coalesce(a.barber_names_en, '{}'::text[])),
      'service_names_ar', pg_catalog.to_jsonb(coalesce(a.service_names_ar, '{}'::text[])),
      'service_names_en', pg_catalog.to_jsonb(coalesce(a.service_names_en, '{}'::text[])),
      'starts_at', a.starts_at,
      'ends_at', a.ends_at,
      'duration_minutes', a.duration_minutes,
      'status', a.status,
      'source', a.source,
      'state', a.state,
      'state_rank', a.state_rank,
      'sort_stamp', a.sort_stamp,
      'arrived_at', a.arrived_at,
      'called_at', a.called_at,
      'serving_started_at', a.serving_started_at,
      'position', case when a.state = 'serving' then 0
                       else a.queue_position end,
      'position_ahead', case when a.state = 'serving' then 0
                             else greatest(a.queue_position - 1, 0) end,
      'estimated_start_at', case
        when a.state = 'serving' then a.serving_started_at
        when a.state = 'upcoming' then greatest(
          a.starts_at, now() + a.ahead_minutes * interval '1 minute')
        else now() + a.ahead_minutes * interval '1 minute' end,
      'estimated_wait_minutes', case
        when a.state = 'serving' then 0
        when a.state = 'upcoming' then greatest(0, ceil(extract(epoch from (
          greatest(a.starts_at,
                   now() + a.ahead_minutes * interval '1 minute')
          - now())) / 60.0))::integer
        else a.ahead_minutes end
    ) as entry
    from annotated a
    order by a.state_rank, a.starts_at
    limit 80
  ) limited;

  return v_entries;
end;
$function$;
revoke all on function private.queue_entries(uuid, boolean)
  from public, anon, authenticated;

-- Find one entry (by entry_key) inside a computed board.
create or replace function private.queue_entry_by_key(
  p_entries jsonb,
  p_entry_key uuid
)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select e
  from pg_catalog.jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) e
  where e ->> 'entry_key' = p_entry_key::text
  limit 1;
$function$;
revoke all on function private.queue_entry_by_key(jsonb, uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Studio: display-link status / rotate / revoke / settings
-- ---------------------------------------------------------------------------
create or replace function private.get_queue_display_status(
  p_salon_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_row private.salon_queue_displays%rowtype;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist']);
  select * into v_row from private.salon_queue_displays d
  where d.salon_id = p_salon_id;
  if not found then
    return pg_catalog.jsonb_build_object(
      'ok', true, 'has_token', false, 'is_active', false,
      'created_at', null, 'rotated_at', null, 'revoked_at', null,
      'last_seen_at', null,
      'settings', private.queue_settings_json(null::private.salon_queue_displays));
  end if;
  return pg_catalog.jsonb_build_object(
    'ok', true, 'has_token', true,
    'is_active', v_row.revoked_at is null,
    'created_at', v_row.created_at,
    'rotated_at', v_row.rotated_at,
    'revoked_at', v_row.revoked_at,
    'last_seen_at', v_row.last_seen_at,
    'settings', private.queue_settings_json(v_row));
end;
$function$;
create or replace function public.get_queue_display_status(p_salon_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.get_queue_display_status(p_salon_id);
$wrapper$;
revoke all on function private.get_queue_display_status(uuid) from public, anon;
grant execute on function private.get_queue_display_status(uuid) to authenticated;
revoke all on function public.get_queue_display_status(uuid) from public, anon;
grant execute on function public.get_queue_display_status(uuid) to authenticated;

-- Mint (or replace) the salon's display token. Plaintext once; the
-- previous link stops working immediately, settings are preserved.
create or replace function private.rotate_queue_display_token(
  p_salon_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_token text := private.generate_manage_token();
  v_row private.salon_queue_displays%rowtype;
begin
  perform private.require_salon_role(p_salon_id, array['owner', 'manager']);
  insert into private.salon_queue_displays (
    salon_id, token_hash, revoked_at, created_by, rotated_at, last_seen_at
  ) values (
    p_salon_id, private.manage_token_hash(v_token), null,
    (select auth.uid()), null, null
  )
  on conflict (salon_id) do update
    set token_hash = excluded.token_hash,
        revoked_at = null,
        created_by = excluded.created_by,
        rotated_at = now(),
        last_seen_at = null
  returning * into v_row;
  return pg_catalog.jsonb_build_object(
    'ok', true,
    'display_token', v_token,
    'is_active', true,
    'rotated_at', v_row.rotated_at,
    'settings', private.queue_settings_json(v_row));
end;
$function$;
create or replace function public.rotate_queue_display_token(p_salon_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.rotate_queue_display_token(p_salon_id);
$wrapper$;
revoke all on function private.rotate_queue_display_token(uuid) from public, anon;
grant execute on function private.rotate_queue_display_token(uuid) to authenticated;
revoke all on function public.rotate_queue_display_token(uuid) from public, anon;
grant execute on function public.rotate_queue_display_token(uuid) to authenticated;

create or replace function private.revoke_queue_display_token(
  p_salon_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_revoked_at timestamptz;
begin
  perform private.require_salon_role(p_salon_id, array['owner', 'manager']);
  update private.salon_queue_displays d
  set revoked_at = coalesce(d.revoked_at, now())
  where d.salon_id = p_salon_id
  returning d.revoked_at into v_revoked_at;
  return pg_catalog.jsonb_build_object(
    'ok', true, 'is_active', false, 'revoked_at', v_revoked_at);
end;
$function$;
create or replace function public.revoke_queue_display_token(p_salon_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.revoke_queue_display_token(p_salon_id);
$wrapper$;
revoke all on function private.revoke_queue_display_token(uuid) from public, anon;
grant execute on function private.revoke_queue_display_token(uuid) to authenticated;
revoke all on function public.revoke_queue_display_token(uuid) from public, anon;
grant execute on function public.revoke_queue_display_token(uuid) to authenticated;

create or replace function private.update_queue_display_settings(
  p_salon_id uuid,
  p_display_mode text,
  p_show_service boolean,
  p_show_specialist boolean,
  p_sound_default boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row private.salon_queue_displays%rowtype;
begin
  perform private.require_salon_role(p_salon_id, array['owner', 'manager']);
  if coalesce(p_display_mode, '') not in
       ('code', 'first_name', 'code_first_name') then
    raise exception 'INVALID_QUEUE_DISPLAY_MODE' using errcode = '22023';
  end if;
  -- Settings may be chosen before the first link exists; the row is
  -- created with a placeholder hash that matches no token (random
  -- bytes, never returned) and revoked_at set, so no screen can open
  -- until rotate mints a real token.
  insert into private.salon_queue_displays (
    salon_id, token_hash, display_mode, show_service, show_specialist,
    sound_default, revoked_at, created_by
  ) values (
    p_salon_id,
    private.manage_token_hash(private.generate_manage_token()),
    p_display_mode, coalesce(p_show_service, true),
    coalesce(p_show_specialist, true), coalesce(p_sound_default, false),
    now(), (select auth.uid())
  )
  on conflict (salon_id) do update
    set display_mode = excluded.display_mode,
        show_service = excluded.show_service,
        show_specialist = excluded.show_specialist,
        sound_default = excluded.sound_default
  returning * into v_row;
  return pg_catalog.jsonb_build_object(
    'ok', true,
    'has_token', true,
    'is_active', v_row.revoked_at is null,
    'settings', private.queue_settings_json(v_row));
end;
$function$;
create or replace function public.update_queue_display_settings(
  p_salon_id uuid, p_display_mode text, p_show_service boolean,
  p_show_specialist boolean, p_sound_default boolean
)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.update_queue_display_settings(
    p_salon_id, p_display_mode, p_show_service, p_show_specialist,
    p_sound_default);
$wrapper$;
revoke all on function private.update_queue_display_settings(
  uuid, text, boolean, boolean, boolean) from public, anon;
grant execute on function private.update_queue_display_settings(
  uuid, text, boolean, boolean, boolean) to authenticated;
revoke all on function public.update_queue_display_settings(
  uuid, text, boolean, boolean, boolean) from public, anon;
grant execute on function public.update_queue_display_settings(
  uuid, text, boolean, boolean, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Studio: board + queue actions
-- ---------------------------------------------------------------------------
create or replace function private.get_queue_board(p_salon_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  v_entries jsonb := private.queue_entries(p_salon_id, true);
  v_own_barber uuid;
  v_timezone text;
begin
  if v_role = 'specialist' then
    v_own_barber := private.salon_member_barber_id(p_salon_id);
    select coalesce(pg_catalog.jsonb_agg(e), '[]'::jsonb)
    into v_entries
    from pg_catalog.jsonb_array_elements(v_entries) e
    where v_own_barber is not null
      and (e -> 'barber_ids') @> pg_catalog.to_jsonb(
            array[v_own_barber::text]);
  end if;
  select s.timezone into v_timezone
  from public.salons s where s.id = p_salon_id;
  return pg_catalog.jsonb_build_object(
    'ok', true,
    'generated_at', now(),
    'timezone', coalesce(v_timezone, 'Asia/Riyadh'),
    'entries', v_entries);
end;
$function$;
create or replace function public.get_queue_board(p_salon_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.get_queue_board(p_salon_id);
$wrapper$;
revoke all on function private.get_queue_board(uuid) from public, anon;
grant execute on function private.get_queue_board(uuid) to authenticated;
revoke all on function public.get_queue_board(uuid) from public, anon;
grant execute on function public.get_queue_board(uuid) to authenticated;

-- Apply one queue action to a whole turn (group children together).
-- Internal: callers have already role-checked. Returns the refreshed
-- entry, or null when the turn is outside today's board window.
create or replace function private.apply_queue_action(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_appt public.appointments%rowtype;
  v_ids uuid[];
  v_entry_key uuid;
begin
  select * into v_appt from public.appointments a
  where a.id = p_appointment_id and a.salon_id = p_salon_id
  for update;
  if not found then
    raise exception 'APPOINTMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_action in ('arrived', 'called', 'serving')
     and v_appt.status not in ('confirmed', 'reschedule_requested') then
    raise exception 'QUEUE_REQUIRES_CONFIRMED' using errcode = '22023';
  end if;
  if p_action = 'called' and v_appt.serving_started_at is not null then
    raise exception 'QUEUE_ALREADY_SERVING' using errcode = '22023';
  end if;

  if v_appt.group_id is not null then
    perform 1 from public.appointments a
    where a.salon_id = p_salon_id and a.group_id = v_appt.group_id
    order by a.group_position, a.id
    for update;
    select pg_catalog.array_agg(a.id order by a.group_position, a.id)
    into v_ids
    from public.appointments a
    where a.salon_id = p_salon_id and a.group_id = v_appt.group_id
      and a.status in ('pending', 'confirmed', 'reschedule_requested');
    v_entry_key := v_appt.group_id;
  else
    v_ids := array[v_appt.id];
    v_entry_key := v_appt.id;
  end if;

  update public.appointments a
  set arrived_at = case p_action
        when 'arrived' then coalesce(a.arrived_at, now())
        when 'called' then coalesce(a.arrived_at, now())
        when 'serving' then coalesce(a.arrived_at, now())
        when 'waiting' then coalesce(a.arrived_at, now())
        when 'reset' then null
        else a.arrived_at end,
      called_at = case p_action
        when 'called' then now()
        when 'serving' then coalesce(a.called_at, now())
        when 'waiting' then null
        when 'reset' then null
        else a.called_at end,
      serving_started_at = case p_action
        when 'serving' then coalesce(a.serving_started_at, now())
        when 'waiting' then null
        when 'reset' then null
        else a.serving_started_at end
  where a.id = any (v_ids);

  insert into public.appointment_events (
    salon_id, appointment_id, actor_user_id, from_status, to_status,
    reason, event_kind, metadata, actor_kind
  ) values (
    p_salon_id, v_appt.id, (select auth.uid()),
    v_appt.status, v_appt.status, null,
    'queue_' || p_action,
    pg_catalog.jsonb_build_object(
      'action', p_action,
      'party_size', coalesce(pg_catalog.array_length(v_ids, 1), 1),
      'group_id', v_appt.group_id),
    'staff'
  );

  return private.queue_entry_by_key(
    private.queue_entries(p_salon_id, true), v_entry_key);
end;
$function$;
revoke all on function private.apply_queue_action(uuid, uuid, text)
  from public, anon, authenticated;

create or replace function private.set_queue_state(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  v_entry jsonb;
begin
  if coalesce(p_action, '') not in
       ('arrived', 'called', 'serving', 'waiting', 'reset') then
    raise exception 'INVALID_QUEUE_ACTION' using errcode = '22023';
  end if;
  if v_role = 'specialist' and not exists (
    select 1 from public.appointments a
    where a.id = p_appointment_id and a.salon_id = p_salon_id
      and (
        a.barber_id = private.salon_member_barber_id(p_salon_id)
        or (a.group_id is not null and exists (
              select 1 from public.appointments sib
              where sib.salon_id = p_salon_id
                and sib.group_id = a.group_id
                and sib.barber_id
                    = private.salon_member_barber_id(p_salon_id)))
      )
  ) then
    raise exception 'SALON_ROLE_REQUIRED' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('menuun:queue:' || p_salon_id::text, 0));
  v_entry := private.apply_queue_action(
    p_salon_id, p_appointment_id, p_action);
  return pg_catalog.jsonb_build_object('ok', true, 'entry', v_entry);
end;
$function$;
create or replace function public.set_queue_state(
  p_salon_id uuid, p_appointment_id uuid, p_action text
)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.set_queue_state(p_salon_id, p_appointment_id, p_action);
$wrapper$;
revoke all on function private.set_queue_state(uuid, uuid, text)
  from public, anon;
grant execute on function private.set_queue_state(uuid, uuid, text)
  to authenticated;
revoke all on function public.set_queue_state(uuid, uuid, text)
  from public, anon;
grant execute on function public.set_queue_state(uuid, uuid, text)
  to authenticated;

-- «نادِ التالي»: per-lane (re-announce the called turn with a fresh
-- called_at so the TV flashes/chimes again, else promote the lane's
-- earliest arrived turn) or global (earliest arrived overall).
create or replace function private.call_next_in_queue(
  p_salon_id uuid,
  p_barber_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  v_barber_id uuid := p_barber_id;
  v_entries jsonb;
  v_target jsonb;
  v_entry jsonb;
begin
  if v_role = 'specialist' then
    v_barber_id := private.salon_member_barber_id(p_salon_id);
    if v_barber_id is null then
      raise exception 'SALON_ROLE_REQUIRED' using errcode = '42501';
    end if;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('menuun:queue:' || p_salon_id::text, 0));
  v_entries := private.queue_entries(p_salon_id, false);

  if v_barber_id is not null then
    select e into v_target
    from pg_catalog.jsonb_array_elements(v_entries) e
    where e ->> 'state' = 'called'
      and e ->> 'barber_id' = v_barber_id::text
    order by e ->> 'called_at'
    limit 1;
  end if;
  if v_target is null then
    select e into v_target
    from pg_catalog.jsonb_array_elements(v_entries) e
    where e ->> 'state' = 'waiting'
      and (v_barber_id is null
           or e ->> 'barber_id' = v_barber_id::text)
    order by e ->> 'arrived_at', e ->> 'starts_at'
    limit 1;
  end if;
  if v_target is null then
    return pg_catalog.jsonb_build_object(
      'ok', true, 'called', null, 'reason', 'QUEUE_EMPTY');
  end if;

  v_entry := private.apply_queue_action(
    p_salon_id, (v_target ->> 'appointment_id')::uuid, 'called');
  return pg_catalog.jsonb_build_object('ok', true, 'called', v_entry);
end;
$function$;
create or replace function public.call_next_in_queue(
  p_salon_id uuid, p_barber_id uuid default null
)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.call_next_in_queue(p_salon_id, p_barber_id);
$wrapper$;
revoke all on function private.call_next_in_queue(uuid, uuid)
  from public, anon;
grant execute on function private.call_next_in_queue(uuid, uuid)
  to authenticated;
revoke all on function public.call_next_in_queue(uuid, uuid)
  from public, anon;
grant execute on function public.call_next_in_queue(uuid, uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Public TV display (token is the only credential, privacy projection)
-- ---------------------------------------------------------------------------
create or replace function private.get_queue_display(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_well_shaped boolean :=
    p_token is not null and p_token ~ '^[A-Za-z0-9_-]{43}$';
  v_hash bytea := case
    when v_well_shaped then private.manage_token_hash(p_token)
    else pg_catalog.sha256(convert_to(
      'menuun:invalid-queue-token-shape:'
      || pg_catalog.left(coalesce(p_token, ''), 64), 'UTF8'))
    end;
  v_ip text := private.request_client_ip();
  v_ip_hash text;
  v_row private.salon_queue_displays%rowtype;
  v_salon public.salons%rowtype;
  v_entries jsonb;
  v_lanes jsonb;
  v_mode text;
begin
  if v_ip is not null then
    v_ip_hash := private.hash_client_ip('queue-display', v_ip);
  end if;

  if v_well_shaped then
    select * into v_row from private.salon_queue_displays d
    where d.token_hash = v_hash;
    if found then
      -- Known token: revoked or inactive-salon answers are immediate
      -- and never rate-recorded, so a TV left polling a revoked link
      -- sees the honest invalid state instead of a rate-limit error.
      if v_row.revoked_at is not null then
        return pg_catalog.jsonb_build_object(
          'ok', false, 'error', 'QUEUE_DISPLAY_INVALID');
      end if;
      select * into v_salon from public.salons s
      where s.id = v_row.salon_id;
      if not found or not v_salon.is_active then
        return pg_catalog.jsonb_build_object(
          'ok', false, 'error', 'QUEUE_DISPLAY_INVALID');
      end if;

      -- Valid screen: refresh last_seen at most once a minute.
      if v_row.last_seen_at is null
         or v_row.last_seen_at < now() - interval '1 minute' then
        update private.salon_queue_displays d
        set last_seen_at = now()
        where d.salon_id = v_row.salon_id;
      end if;

      v_mode := v_row.display_mode;
      v_entries := private.queue_entries(v_row.salon_id, false);

      -- Privacy projection: every field is named explicitly. No
      -- customer_name, no phone, no price, no note can appear here.
      select coalesce(pg_catalog.jsonb_agg(lane order by
               (lane ->> 'barber_id') is null,
               lane ->> 'barber_name'), '[]'::jsonb)
      into v_lanes
      from (
        select pg_catalog.jsonb_build_object(
          'barber_id', e -> 'barber_id',
          'barber_name', case when v_row.show_specialist
                              then (pg_catalog.array_agg(
                                e -> 'barber_names' -> 0))[1]
                              else null end,
          'barber_name_en', case when v_row.show_specialist
                                 then (pg_catalog.array_agg(
                                   e -> 'barber_names_en' -> 0))[1]
                                 else null end,
          'entries', pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'entry_key', e -> 'entry_key',
              'code', e -> 'code',
              'display_name', case when v_mode = 'code' then null
                                   else e -> 'first_name' end,
              'state', e -> 'state',
              'position', e -> 'position',
              'position_ahead', e -> 'position_ahead',
              'party_size', e -> 'party_size',
              'service_names_ar', case when v_row.show_service
                                       then e -> 'service_names_ar'
                                       else '[]'::jsonb end,
              'service_names_en', case when v_row.show_service
                                       then e -> 'service_names_en'
                                       else '[]'::jsonb end,
              'specialist_names', case when v_row.show_specialist
                                       then e -> 'barber_names'
                                       else '[]'::jsonb end,
              'specialist_names_en', case when v_row.show_specialist
                                          then e -> 'barber_names_en'
                                          else '[]'::jsonb end,
              'starts_at', e -> 'starts_at',
              'estimated_wait_minutes', e -> 'estimated_wait_minutes',
              'estimated_start_at', e -> 'estimated_start_at',
              'called_at', e -> 'called_at'
            )
            order by (e ->> 'state_rank')::integer,
                     e ->> 'sort_stamp', e ->> 'starts_at')
        ) as lane
        from pg_catalog.jsonb_array_elements(v_entries) e
        group by e -> 'barber_id'
      ) grouped;

      return pg_catalog.jsonb_build_object(
        'ok', true,
        'generated_at', now(),
        'settings', private.queue_settings_json(v_row),
        'salon', pg_catalog.jsonb_build_object(
          'name_ar', v_salon.name_ar,
          'name_en', v_salon.name_en,
          'slug', v_salon.slug,
          'logo_url', v_salon.logo_url,
          'primary_color', v_salon.primary_color,
          'accent_color', v_salon.accent_color,
          'template_key', v_salon.template_key,
          'timezone', v_salon.timezone),
        'lanes', v_lanes);
    end if;
  end if;

  -- Unknown / malformed token: unified error, failure budget like the
  -- manage link (valid tokens above are never blocked by it).
  if (v_ip_hash is not null and (
        select count(*) from private.queue_display_rate_events e
        where e.ip_hash = v_ip_hash
          and e.created_at > now() - interval '15 minutes') >= 20)
     or (select count(*) from private.queue_display_rate_events e
         where e.token_fingerprint = v_hash
           and e.created_at > now() - interval '15 minutes') >= 10 then
    return pg_catalog.jsonb_build_object(
      'ok', false, 'error', 'QUEUE_DISPLAY_RATE_LIMITED');
  end if;
  insert into private.queue_display_rate_events (ip_hash, token_fingerprint)
  values (v_ip_hash, v_hash);
  delete from private.queue_display_rate_events e
  where e.created_at < now() - interval '1 day'
     or e.id <= (select coalesce(max(e2.id), 0) - 10000
                 from private.queue_display_rate_events e2);
  return pg_catalog.jsonb_build_object(
    'ok', false, 'error', 'QUEUE_DISPLAY_INVALID');
end;
$function$;
create or replace function public.get_queue_display(p_token text)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.get_queue_display(p_token);
$wrapper$;
revoke all on function private.get_queue_display(text) from public;
grant execute on function private.get_queue_display(text)
  to anon, authenticated;
revoke all on function public.get_queue_display(text) from public;
grant execute on function public.get_queue_display(text)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Client turn position via the existing manage token
-- ---------------------------------------------------------------------------
create or replace function private.get_managed_queue_position(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_resolved record;
  v_appt public.appointments%rowtype;
  v_entry jsonb;
  v_party_size integer;
begin
  select * into v_resolved
  from private.resolve_manage_token(p_token, false, false);
  if v_resolved.error_code is not null then
    return pg_catalog.jsonb_build_object(
      'ok', false, 'error', v_resolved.error_code);
  end if;
  select * into v_appt from public.appointments a
  where a.id = v_resolved.appointment_id;
  if not found then
    return pg_catalog.jsonb_build_object(
      'ok', false, 'error', 'MANAGE_LINK_INVALID');
  end if;

  v_entry := private.queue_entry_by_key(
    private.queue_entries(v_appt.salon_id, false),
    coalesce(v_appt.group_id, v_appt.id));

  if v_entry is null then
    -- Not on today's board yet (pending, or a future day): honest
    -- upcoming state with no invented position or estimate.
    select count(*)::integer into v_party_size
    from public.appointments a
    where a.salon_id = v_appt.salon_id
      and a.status in ('pending', 'confirmed', 'reschedule_requested')
      and ((v_appt.group_id is not null and a.group_id = v_appt.group_id)
           or (v_appt.group_id is null and a.id = v_appt.id));
    return pg_catalog.jsonb_build_object(
      'ok', true,
      'state', case when v_appt.status = 'pending'
                    then 'pending' else 'upcoming' end,
      'position_ahead', null,
      'estimated_wait_minutes', null,
      'estimated_start_at', null,
      'starts_at', v_appt.starts_at,
      'code', case
        when v_appt.booking_code ~ '^M-[A-Z0-9]{4,8}$'
          then pg_catalog.substr(v_appt.booking_code, 3, 4)
        else null end,
      'party_size', greatest(coalesce(v_party_size, 1), 1),
      'specialist_names', '[]'::jsonb);
  end if;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'state', v_entry -> 'state',
    'position_ahead', v_entry -> 'position_ahead',
    'estimated_wait_minutes', v_entry -> 'estimated_wait_minutes',
    'estimated_start_at', v_entry -> 'estimated_start_at',
    'starts_at', v_entry -> 'starts_at',
    'code', v_entry -> 'code',
    'party_size', v_entry -> 'party_size',
    'specialist_names', v_entry -> 'barber_names');
end;
$function$;
create or replace function public.get_managed_queue_position(p_token text)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.get_managed_queue_position(p_token);
$wrapper$;
revoke all on function private.get_managed_queue_position(text) from public;
grant execute on function private.get_managed_queue_position(text)
  to anon, authenticated;
revoke all on function public.get_managed_queue_position(text) from public;
grant execute on function public.get_managed_queue_position(text)
  to anon, authenticated;

commit;
