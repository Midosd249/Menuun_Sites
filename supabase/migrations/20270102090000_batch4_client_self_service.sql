-- Menuun Sites / Batch 4 — client self-service manage link, salon
-- notice/reminder policies, manual WhatsApp reminders (2027-01-02)
--
-- Apply ONLY to the salons Supabase project ref kphypflbkbcvgcaupxxm.
-- Verify the project ref in the dashboard URL before running. NEVER apply
-- this to any other project (in particular not the restaurants project
-- Menu_V3, ref ublxptcqefujkbeepylc). The coordinator prepares the
-- copy-paste version with its ref-verification header; this file is the
-- canonical migration.
--
-- Contents:
--  1. Manage token per appointment: 32 random bytes, base64url (43
--     chars), returned exactly once at creation/rotation; only its
--     sha256 hash is stored (private.appointment_manage_tokens, no API
--     grants at all). Expires at appointment end + 48h (extended when
--     the appointment moves), revoked by trigger on
--     cancelled/completed/no_show and on client anonymization.
--     Appointments created BEFORE this migration have no token until
--     the studio calls rotate_appointment_manage_token once — there is
--     deliberately no backfill, because a backfilled plaintext could
--     never be delivered to the client safely.
--  2. Public no-account RPCs (token is the only credential), all
--     returning jsonb and never raising for a bad token: wrong /
--     expired / revoked / terminal tokens are indistinguishable
--     ({ok:false,error:'MANAGE_LINK_INVALID'}), so the endpoints
--     cannot enumerate appointments. Failed attempts are rate-limited
--     per client IP and per token fingerprint (private rate-events
--     table, same salted-IP-hash pattern as booking flood limits);
--     failures return instead of raising precisely so the rate-event
--     insert commits instead of rolling back with an exception.
--       get_managed_appointment(p_token)
--       get_managed_slots(p_token, p_date)
--       cancel_managed_appointment(p_token, p_reason?)
--       reschedule_managed_appointment(p_token, p_starts_at)
--     Reschedule reuses private.barber_available (business hours +
--     specialist weekly hours + time off + overlap/buffer, excluding
--     self) and the exclusion constraint remains the final arbiter.
--  3. Creation returns the token once, without breaking existing
--     clients: legacy request_salon_appointment / _multi keep their
--     exact uuid return; new *_with_manage_link RPCs return
--     {appointment_id, booking_code, status, starts_at, ends_at,
--     manage_token, manage_token_expires_at}. create_manual_appointment
--     keeps its summary shape and gains manage_token +
--     manage_token_expires_at fields (additive).
--  4. Salon client policy (public.salon_client_policies, RPC-only):
--     cancel_notice_hours / reschedule_notice_hours (default 4, bounds
--     0..168), reminders_enabled (default true),
--     reminder_offsets_hours (default {24,2}, 1..5 distinct values
--     1..168), reminder_template with {client_name} {salon_name}
--     {service} {date} {time} {manage_link} placeholders (must contain
--     {manage_link}, unknown placeholders rejected).
--     get_salon_client_policy: owner/manager/receptionist.
--     update_salon_client_policy: owner/manager only.
--     Notice rule: the client may act while now < starts_at and
--     now <= starts_at - notice_hours. Reschedule additionally
--     requires the NEW start to be at least notice_hours ahead, so
--     the link cannot be used to dodge the cancellation deadline.
--  5. Manual reminders (NO automatic sending, NO WhatsApp API, no
--     email channel exists in this project — verified: no mail
--     provider dependency or sending code, only Supabase Auth mail):
--     public.appointment_reminders unique per (appointment, offset),
--     list_due_reminders + mark_reminder_sent for front-desk roles.
--     Only the smallest due offset per appointment is listed (a missed
--     24h reminder never resurfaces beside the 2h one; once the
--     smallest due offset is sent, nothing more is due). Rows cannot
--     contain a ready manage_link — only the hash is stored — so the
--     studio rotates the token, builds the WhatsApp message with the
--     fresh link (lib/manage-link.mjs), sends it manually, then marks
--     it sent. Rotation invalidates the client's previous link; the
--     reminder carries the new one.
--  6. Audit + notifications: appointment_events gains actor_kind
--     (staff/client_link/system) + actor_label; client actions record
--     'العميل عبر الرابط' (via a transaction-local GUC the managed
--     RPCs set, read by the event/notification triggers).
--     list_appointment_events surfaces it. New notification kinds
--     appointment_client_cancelled / appointment_client_rescheduled
--     fan out through the existing notifications table/triggers to
--     owner/manager/receptionist + the linked specialist.
--
-- DEPLOY ORDER: code first, then this migration immediately after
-- (minutes). The batch-4 code must tolerate the pre-migration schema
-- briefly: new RPCs missing => visible "not activated yet", and public
-- booking falls back to the legacy uuid RPC. After the migration, old
-- code keeps working too (legacy booking RPCs unchanged, manual
-- summary only gains fields), so the window is safe in both
-- directions — but manage links only exist once both halves are live.
--
-- Security-review hardening (same batch, before first apply):
--  * Rate limiting trusts only the LAST x-forwarded-for hop (the one
--    our own proxy appended), validated as inet; a VALID token is
--    never blocked by an IP's failure budget (shared NATs stay
--    usable), oversized tokens are rejected before hashing, and
--    rate-event rows are capped/cleaned on every failure.
--  * Client reschedule: max 5 per appointment per 24h, new start on
--    the salon-local 30-minute grid (enforced server-side, not just
--    by the slot list).
--  * Salon state decision: inactive/unpublished salon => client can
--    still view + cancel via the link; reschedule, token rotation
--    and reminders are blocked until the salon is back.
--  * Notice hours are snapshot onto the appointment at creation;
--    managed RPCs enforce the snapshot (grandfathering). The
--    pre-booking announcement reads get_public_salon_policy(slug),
--    which returns only the two notice hours.
--  * Anonymization also cancels + revokes appointments that carry
--    the client's old phone without a client link.
--  * mark_reminder_sent only accepts the currently-due offset
--    (in-policy, due, before the appointment starts).
--
-- This migration is re-runnable (idempotent): tables/columns/indexes
-- use IF NOT EXISTS, constraints/policies/triggers are dropped if they
-- exist and recreated, functions use CREATE OR REPLACE, backfills only
-- touch unfilled rows, grants/revokes converge.

begin;

-- pgcrypto provides gen_random_bytes for token minting. Supabase ships
-- it in the extensions schema; create it there if absent. (If a project
-- already has pgcrypto in another schema this is a no-op and the
-- fallback in private.generate_manage_token covers minting.)
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- 1. Tables: policy, reminders, tokens, rate events
-- ---------------------------------------------------------------------------
create table if not exists public.salon_client_policies (
  salon_id uuid primary key references public.salons (id) on delete cascade,
  cancel_notice_hours integer not null default 4
    check (cancel_notice_hours between 0 and 168),
  reschedule_notice_hours integer not null default 4
    check (reschedule_notice_hours between 0 and 168),
  reminders_enabled boolean not null default true,
  reminder_offsets_hours integer[] not null default array[24, 2]
    check (
      pg_catalog.array_length(reminder_offsets_hours, 1) between 1 and 5
    ),
  reminder_template text not null default
    'مرحباً {client_name}، تذكير بموعدك في {salon_name} لخدمة {service} يوم {date} الساعة {time}. لإدارة موعدك (إلغاء أو إعادة جدولة): {manage_link}'
    check (length(reminder_template) between 10 and 1000),
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.salon_client_policies enable row level security;
-- RPC-only: no policies, no grants. Reads/writes go through the
-- role-checked RPCs in section 5.
revoke all on table public.salon_client_policies
  from public, anon, authenticated;

drop trigger if exists salon_client_policies_set_updated_at
  on public.salon_client_policies;
create trigger salon_client_policies_set_updated_at
  before update on public.salon_client_policies
  for each row execute function public.set_updated_at();

-- One row per salon, defaults; new salons get theirs lazily from the
-- policy RPCs (private.ensure_salon_client_policy).
insert into public.salon_client_policies (salon_id)
select s.id from public.salons s
on conflict (salon_id) do nothing;

-- Notice-hours snapshot per appointment (grandfathering): the terms
-- announced at booking govern that appointment even if the salon
-- later tightens/loosens its policy. Existing rows snapshot the
-- policy as of this migration (defaults 4/4 when no row exists).
alter table public.appointments
  add column if not exists cancel_notice_hours_snapshot integer
    check (cancel_notice_hours_snapshot between 0 and 168),
  add column if not exists reschedule_notice_hours_snapshot integer
    check (reschedule_notice_hours_snapshot between 0 and 168);

update public.appointments a
set cancel_notice_hours_snapshot = coalesce(
      a.cancel_notice_hours_snapshot,
      (select p.cancel_notice_hours
       from public.salon_client_policies p where p.salon_id = a.salon_id),
      4),
    reschedule_notice_hours_snapshot = coalesce(
      a.reschedule_notice_hours_snapshot,
      (select p.reschedule_notice_hours
       from public.salon_client_policies p where p.salon_id = a.salon_id),
      4)
where a.cancel_notice_hours_snapshot is null
   or a.reschedule_notice_hours_snapshot is null;

-- Every creation path (public, manual, legacy, future) snapshots the
-- salon's current policy at insert; a caller-supplied snapshot is
-- overwritten so the terms always come from the policy row.
create or replace function private.snapshot_appointment_policy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  select coalesce(p.cancel_notice_hours, 4),
         coalesce(p.reschedule_notice_hours, 4)
    into new.cancel_notice_hours_snapshot,
         new.reschedule_notice_hours_snapshot
  from (select 1) one
  left join public.salon_client_policies p
    on p.salon_id = new.salon_id;
  return new;
end;
$function$;
revoke all on function private.snapshot_appointment_policy()
  from public, anon, authenticated;

drop trigger if exists appointments_snapshot_policy
  on public.appointments;
create trigger appointments_snapshot_policy
  before insert on public.appointments
  for each row execute function private.snapshot_appointment_policy();

create table if not exists public.appointment_reminders (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons (id) on delete cascade,
  appointment_id uuid not null,
  offset_hours integer not null check (offset_hours between 1 and 168),
  channel text not null default 'whatsapp_manual'
    check (channel = 'whatsapp_manual'),
  sent_at timestamptz not null default now(),
  sent_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (appointment_id, offset_hours),
  foreign key (salon_id, appointment_id)
    references public.appointments (salon_id, id) on delete cascade
);
create index if not exists appointment_reminders_salon_sent_idx
  on public.appointment_reminders (salon_id, sent_at desc);
alter table public.appointment_reminders enable row level security;
revoke all on table public.appointment_reminders
  from public, anon, authenticated;

-- The token hash table lives in the private schema with no API grants
-- whatsoever (same posture as salon_invitations). One row per
-- appointment: rotation replaces the hash in place, so at most one
-- link is ever live.
create table if not exists private.appointment_manage_tokens (
  appointment_id uuid primary key,
  salon_id uuid not null references public.salons (id) on delete cascade,
  token_hash bytea not null unique
    check (pg_catalog.octet_length(token_hash) = 32),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  rotated_at timestamptz,
  foreign key (salon_id, appointment_id)
    references public.appointments (salon_id, id) on delete cascade
);
create index if not exists appointment_manage_tokens_salon_idx
  on private.appointment_manage_tokens (salon_id, expires_at);
alter table private.appointment_manage_tokens enable row level security;
revoke all on table private.appointment_manage_tokens
  from public, anon, authenticated;

-- Failed manage-link attempts, for rate limiting. ip_hash uses the
-- existing salted hash (private.hash_client_ip); token_fingerprint is
-- sha256 of the PRESENTED token (a guess), never of a stored secret
-- beyond what the caller already sent us.
create table if not exists private.manage_link_rate_events (
  id bigint generated always as identity primary key,
  ip_hash text,
  token_fingerprint bytea not null
    check (pg_catalog.octet_length(token_fingerprint) = 32),
  created_at timestamptz not null default now()
);
create index if not exists manage_link_rate_events_ip_time_idx
  on private.manage_link_rate_events (ip_hash, created_at desc)
  where ip_hash is not null;
create index if not exists manage_link_rate_events_token_time_idx
  on private.manage_link_rate_events (token_fingerprint, created_at desc);
create index if not exists manage_link_rate_events_time_idx
  on private.manage_link_rate_events (created_at);
alter table private.manage_link_rate_events enable row level security;
revoke all on table private.manage_link_rate_events
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Audit actor + notification kinds
-- ---------------------------------------------------------------------------
alter table public.appointment_events
  add column if not exists actor_kind text not null default 'staff',
  add column if not exists actor_label text;

alter table public.appointment_events
  drop constraint if exists appointment_events_actor_kind_check;
alter table public.appointment_events
  add constraint appointment_events_actor_kind_check
  check (actor_kind in ('staff', 'client_link', 'system'));

-- Historical rows: a signed-in actor was staff; no actor means public
-- creation or lazy expiry (system). Client-link actions only exist
-- from this migration on.
update public.appointment_events
set actor_kind = 'system'
where actor_user_id is null and actor_kind = 'staff';

alter table public.appointment_events
  drop constraint if exists appointment_events_event_kind_check;
alter table public.appointment_events
  add constraint appointment_events_event_kind_check
  check (event_kind in ('created', 'status_changed', 'rescheduled',
                        'reassigned', 'note_updated', 'archived',
                        'unarchived', 'manage_token_rotated',
                        'reminder_sent'));

grant select (actor_kind, actor_label)
  on public.appointment_events to authenticated;

alter table public.notifications
  drop constraint if exists notifications_kind_check;
alter table public.notifications
  add constraint notifications_kind_check
  check (kind in (
    'appointment_created', 'appointment_updated', 'site_published',
    'system', 'team_invitation_accepted', 'team_role_changed',
    'slug_changed', 'appointment_client_cancelled',
    'appointment_client_rescheduled'
  ));

-- Who is acting in this transaction? The managed RPCs set the
-- transaction-local GUC before writing; everyone else is staff (or
-- system when there is no signed-in user: public booking, lazy
-- expiry). The GUC cannot be set by API callers directly — PostgREST
-- exposes no set_config door — and even a forged value would only
-- mislabel an event the caller was already authorized to cause.
create or replace function private.current_actor_kind()
returns text
language sql
stable
set search_path = ''
as $function$
  select case
    when nullif(current_setting('menuun.actor_kind', true), '')
         = 'client_link' then 'client_link'
    when (select auth.uid()) is null then 'system'
    else 'staff'
  end;
$function$;
revoke all on function private.current_actor_kind()
  from public, anon, authenticated;

-- Audit trigger: batch-3 body + actor_kind/actor_label on every event.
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

-- Events list: batch-3 contract, actor label now distinguishes the
-- client acting through their manage link. Same return columns.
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
    case
      when e.actor_kind = 'client_link' then 'العميل عبر الرابط'
      else coalesce(e.actor_label, b.display_name, sm.role, 'system')
    end::text,
    case
      when e.actor_kind = 'client_link' then 'client_link'
      when e.actor_kind = 'system' then 'system'
      else sm.role
    end::text,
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

-- Notification payload normalization: batch-2 body + client kinds keep
-- title/body as the kind code so the UI localizes from kind + payload.
create or replace function private.normalize_notification_payload()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_customer_name text;
  v_status text;
begin
  new.payload := coalesce(new.payload, '{}'::jsonb)
    || jsonb_build_object('salon_id', new.salon_id);

  if new.appointment_id is not null then
    select a.customer_name, a.status into v_customer_name, v_status
    from public.appointments a
    where a.id = new.appointment_id and a.salon_id = new.salon_id;
    if found then
      new.payload := new.payload || jsonb_build_object(
        'appointment_id', new.appointment_id,
        'customer_name', v_customer_name,
        'status', v_status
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

-- Front-desk lifecycle fan-out: a client-link cancellation gets its
-- own kind so the studio sees WHO cancelled, not just that it changed.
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
  if new.status is distinct from old.status then
    -- A client reschedule flips reschedule_requested -> confirmed in
    -- the same update that moves the time; that RPC sends its own
    -- appointment_client_rescheduled, so do not double-notify here.
    if private.current_actor_kind() = 'client_link'
       and new.status = 'confirmed' then
      return new;
    end if;
    v_kind := case
      when private.current_actor_kind() = 'client_link'
           and new.status = 'cancelled'
      then 'appointment_client_cancelled'
      else 'appointment_updated' end;
    -- distinct on user: one notification per person even if a member
    -- somehow holds two front-desk role rows.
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

-- Specialist fan-out: batch-2 body + client-cancellation kind.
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
  if tg_op = 'INSERT' then
    v_kind := 'appointment_created';
  elsif new.status is distinct from old.status
     or new.barber_id is distinct from old.barber_id then
    if private.current_actor_kind() = 'client_link'
       and new.status = 'confirmed'
       and new.barber_id is not distinct from old.barber_id then
      return new; -- reschedule RPC sends appointment_client_rescheduled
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

-- ---------------------------------------------------------------------------
-- 3. Token helpers: mint, issue, resolve (rate-limited, unified errors)
-- ---------------------------------------------------------------------------

-- 32 random bytes as base64url (43 chars, no padding). Primary source
-- is pgcrypto gen_random_bytes; the fallback hashes three v4 UUIDs
-- (366 bits of entropy, capped by the 256-bit output) for projects
-- where pgcrypto lives outside the extensions schema.
create or replace function private.generate_manage_token()
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_bytes bytea;
begin
  begin
    v_bytes := extensions.gen_random_bytes(32);
  exception when undefined_function or invalid_schema_name then
    v_bytes := pg_catalog.sha256(convert_to(
      gen_random_uuid()::text || gen_random_uuid()::text
      || gen_random_uuid()::text, 'UTF8'));
  end;
  return rtrim(
    translate(encode(v_bytes, 'base64'), '+/', '-_'), '=');
end;
$function$;
revoke all on function private.generate_manage_token()
  from public, anon, authenticated;

create or replace function private.manage_token_hash(p_token text)
returns bytea
language sql
immutable
set search_path = ''
as $function$
  select pg_catalog.sha256(convert_to(coalesce(p_token, ''), 'UTF8'));
$function$;
revoke all on function private.manage_token_hash(text)
  from public, anon, authenticated;

-- Mint (or replace) the appointment's token. Returns the plaintext
-- ONCE as {manage_token, manage_token_expires_at}; only the hash is
-- stored. Expiry is appointment end + 48 hours. Internal only: no API
-- role may call this directly (that would mint credentials for other
-- people's appointments); creation/rotation RPCs wrap it.
create or replace function private.issue_manage_token(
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
  v_expires_at timestamptz;
begin
  select * into v_appt from public.appointments a
  where a.id = p_appointment_id;
  if not found then
    raise exception 'APPOINTMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  v_expires_at := v_appt.ends_at + interval '48 hours';

  insert into private.appointment_manage_tokens (
    appointment_id, salon_id, token_hash, expires_at, revoked_at,
    created_by, rotated_at
  ) values (
    v_appt.id, v_appt.salon_id, private.manage_token_hash(v_token),
    v_expires_at, null, (select auth.uid()), null
  )
  on conflict (appointment_id) do update
    set token_hash = excluded.token_hash,
        expires_at = excluded.expires_at,
        revoked_at = null,
        created_by = excluded.created_by,
        rotated_at = now();

  return jsonb_build_object(
    'manage_token', v_token,
    'manage_token_expires_at', v_expires_at);
end;
$function$;
revoke all on function private.issue_manage_token(uuid)
  from public, anon, authenticated;

-- Token lifecycle follows the appointment, whoever moves it (studio,
-- client link, lazy expiry): terminal status revokes immediately; a
-- time move re-anchors expiry to the new end + 48h (only while the
-- token is still live — a revoked token never resurrects).
create or replace function private.sync_manage_token_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.status in ('cancelled', 'completed', 'no_show')
     and old.status is distinct from new.status then
    update private.appointment_manage_tokens t
    set revoked_at = coalesce(t.revoked_at, now())
    where t.appointment_id = new.id and t.revoked_at is null;
  elsif new.ends_at is distinct from old.ends_at then
    update private.appointment_manage_tokens t
    set expires_at = new.ends_at + interval '48 hours'
    where t.appointment_id = new.id and t.revoked_at is null;
  end if;
  return new;
end;
$function$;
revoke all on function private.sync_manage_token_lifecycle()
  from public, anon, authenticated;

drop trigger if exists appointments_manage_token_lifecycle
  on public.appointments;
create trigger appointments_manage_token_lifecycle
  after update of status, ends_at on public.appointments
  for each row execute function private.sync_manage_token_lifecycle();

-- Anonymizing a client (batch 3) scrubs name/phone; their manage
-- links must die with the identity, or the old link could still view
-- and cancel the scrubbed appointment.
create or replace function private.revoke_tokens_on_anonymize()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.anonymized_at is not null and old.anonymized_at is null then
    update private.appointment_manage_tokens t
    set revoked_at = coalesce(t.revoked_at, now())
    where t.salon_id = new.salon_id
      and t.revoked_at is null
      and exists (
        select 1 from public.appointments a
        where a.id = t.appointment_id and a.client_id = new.id);
  end if;
  return new;
end;
$function$;
revoke all on function private.revoke_tokens_on_anonymize()
  from public, anon, authenticated;

drop trigger if exists salon_clients_revoke_manage_tokens
  on public.salon_clients;
create trigger salon_clients_revoke_manage_tokens
  after update of anonymized_at on public.salon_clients
  for each row execute function private.revoke_tokens_on_anonymize();


-- Anonymize, batch-4 edition: identical to batch 3 except active
-- appointments carrying the client's old phone WITHOUT a client
-- link are also cancelled, and every manage token for the captured
-- appointments is revoked before the identity is scrubbed. (The
-- salon_clients trigger above only sees linked rows and fires after
-- the phone is already scrubbed, so it cannot do this alone.)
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

  -- Every appointment carrying this identity, linked or not (captured
  -- before the phone is scrubbed below).
  select coalesce(array_agg(a.id), '{}'::uuid[]) into v_appt_ids
  from public.appointments a
  where a.salon_id = p_salon_id
    and (a.client_id = p_client_id
         or (v_phone is not null
             and private.normalize_phone(a.customer_phone) = v_phone));

  -- Cancel ALL active appointments carrying the identity — including
  -- unlinked rows that only share the old phone (legacy/invalid
  -- rows). Batch 3 cancelled linked rows only, which would have
  -- left an unlinked active appointment (and its manage link) alive
  -- under a scrubbed identity.
  update public.appointments
  set status = 'cancelled',
      cancellation_reason = 'client_deletion_request',
      cancelled_at = now(),
      cancelled_by = (select auth.uid()),
      updated_at = now()
  where salon_id = p_salon_id
    and id = any (v_appt_ids)
    and status in ('pending', 'confirmed', 'reschedule_requested');
  get diagnostics v_cancelled = row_count;

  -- Revoke every manage link for those appointments explicitly
  -- (the terminal-status trigger covers the ones just cancelled;
  -- this also kills links on already-terminal rows, whose token
  -- could otherwise still be inside its 48h window).
  update private.appointment_manage_tokens t
  set revoked_at = coalesce(t.revoked_at, now())
  where t.salon_id = p_salon_id
    and t.appointment_id = any (v_appt_ids)
    and t.revoked_at is null;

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


-- Policy row for a salon, creating the default row on first use.
-- Studio paths only; the public payload coalesces defaults without
-- writing (a public read must not write).
create or replace function private.ensure_salon_client_policy(
  p_salon_id uuid
)
returns public.salon_client_policies
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_policy public.salon_client_policies%rowtype;
begin
  insert into public.salon_client_policies (salon_id)
  values (p_salon_id)
  on conflict (salon_id) do nothing;
  select * into v_policy from public.salon_client_policies p
  where p.salon_id = p_salon_id;
  return v_policy;
end;
$function$;
revoke all on function private.ensure_salon_client_policy(uuid)
  from public, anon, authenticated;

create or replace function private.client_policy_json(
  p_policy public.salon_client_policies
)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select jsonb_build_object(
    'salon_id', p_policy.salon_id,
    'cancel_notice_hours', p_policy.cancel_notice_hours,
    'reschedule_notice_hours', p_policy.reschedule_notice_hours,
    'reminders_enabled', p_policy.reminders_enabled,
    'reminder_offsets_hours', to_jsonb(p_policy.reminder_offsets_hours),
    'reminder_template', p_policy.reminder_template,
    'updated_at', p_policy.updated_at);
$function$;
revoke all on function private.client_policy_json(public.salon_client_policies)
  from public, anon, authenticated;

-- Trusted client IP (replaces the batch-1 first-hop version for every
-- caller: booking flood limits, AI guard, manage links). The FIRST
-- x-forwarded-for entry is attacker-controlled — anyone can prepend a
-- fake hop and rotate identities at will. The LAST entry is the one
-- our own edge proxy appended from the real TCP peer, so only it is
-- trusted. The value must parse as a bare inet address (no CIDR, no
-- port games beyond the usual host:port / [v6]:port shapes); anything
-- else yields null and the caller falls back to fingerprint-only
-- limits instead of trusting garbage.
create or replace function private.parse_client_ip(p_value text)
returns text
language plpgsql
immutable
set search_path = ''
as $function$
declare
  v text := trim(coalesce(p_value, ''));
begin
  if v = '' or position('/' in v) > 0 or length(v) > 64 then
    return null;
  end if;
  if v like '[%]%' then
    v := split_part(split_part(v, ']', 1), '[', 2);
  elsif v ~ '^[0-9.]+:[0-9]+$' then
    v := split_part(v, ':', 1);
  end if;
  begin
    return pg_catalog.host(v::inet);
  exception when others then
    return null;
  end;
end;
$function$;
revoke all on function private.parse_client_ip(text)
  from public, anon, authenticated;

create or replace function private.request_client_ip()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_headers jsonb;
  v_forwarded text;
  v_hops text[];
begin
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := null;
  end;
  v_forwarded := v_headers ->> 'x-forwarded-for';
  if v_forwarded is not null and trim(v_forwarded) <> '' then
    v_hops := string_to_array(v_forwarded, ',');
    return private.parse_client_ip(v_hops[array_length(v_hops, 1)]);
  end if;
  return private.parse_client_ip(v_headers ->> 'cf-connecting-ip');
end;
$function$;
revoke all on function private.request_client_ip()
  from public, anon, authenticated;

-- Resolve a presented token to its appointment, or to a unified error.
-- Returns (appointment_id, error_code); exactly one is non-null.
--   * Validity first, rate limit on failures only: a correct token
--     always works; >= 20 failed attempts / 15 min from one IP or
--     >= 10 / 15 min against one token fingerprint =>
--     MANAGE_LINK_RATE_LIMITED for further FAILED attempts.
--   * Wrong shape, unknown hash, revoked, expired, terminal
--     appointment, stale-pending auto-cancelled: all
--     MANAGE_LINK_INVALID, and the failure is recorded (the caller
--     returns the error as jsonb instead of raising, so the
--     rate-event insert commits).
-- Lookup is by sha256 hash through the unique index — there is no
-- prefix oracle to time. The byte loop below compares the full hash
-- without early exit as defence in depth; honest limit: index lookup
-- timing itself is not constant-time, which is acceptable for a
-- 256-bit random credential (guessing is infeasible; the rate limit
-- bounds probing).
-- p_for_update locks appointment then token (the lock order every
-- writer uses) and re-validates under the locks, so a concurrent
-- studio cancel/rotation cannot slip between check and write.
create or replace function private.resolve_manage_token(
  p_token text,
  p_for_update boolean default false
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
        and v_appt.status in ('pending', 'confirmed',
                              'reschedule_requested');
      -- A stale pending request auto-cancels exactly as in the public
      -- booking paths (24h unconfirmed or start passed); its token is
      -- revoked by the lifecycle trigger and the link dies uniformly.
      if v_valid and v_appt.status = 'pending'
         and (v_appt.created_at < now() - interval '24 hours'
              or v_appt.starts_at <= now()) then
        perform private.expire_stale_pending(v_appt.salon_id);
        select * into v_token_row
        from private.appointment_manage_tokens t
        where t.appointment_id = v_appt.id;
        v_valid := v_token_row.revoked_at is null;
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
    if v_token_row.token_hash is distinct from v_hash
       or v_token_row.revoked_at is not null
       or v_token_row.expires_at <= now()
       or v_appt.status not in ('pending', 'confirmed',
                                'reschedule_requested') then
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
revoke all on function private.resolve_manage_token(text, boolean)
  from public, anon, authenticated;

-- The managed-appointment payload: only what the client needs to see
-- and act. No phone, no internal note, no client record, no payment,
-- no other appointments. Policy coalesces defaults without writing.
create or replace function private.managed_appointment_payload(
  p_appointment_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_appt public.appointments%rowtype;
  v_salon public.salons%rowtype;
  v_cancel_notice integer;
  v_reschedule_notice integer;
  v_reminders_enabled boolean;
  v_offsets integer[];
  v_expires_at timestamptz;
begin
  select * into v_appt from public.appointments a
  where a.id = p_appointment_id;
  if not found then
    return null;
  end if;
  select * into v_salon from public.salons s where s.id = v_appt.salon_id;
  -- Snapshot terms govern this appointment (grandfathering); the
  -- live policy only fills reminder display fields. The coalesce to
  -- policy/4 covers rows predating the snapshot backfill.
  select
    coalesce(v_appt.cancel_notice_hours_snapshot,
             p.cancel_notice_hours, 4),
    coalesce(v_appt.reschedule_notice_hours_snapshot,
             p.reschedule_notice_hours, 4),
    coalesce(p.reminders_enabled, true),
    coalesce(p.reminder_offsets_hours, array[24, 2])
  into v_cancel_notice, v_reschedule_notice,
       v_reminders_enabled, v_offsets
  from (select 1) one
  left join public.salon_client_policies p
    on p.salon_id = v_appt.salon_id;
  select t.expires_at into v_expires_at
  from private.appointment_manage_tokens t
  where t.appointment_id = v_appt.id and t.revoked_at is null;

  return jsonb_build_object(
    'booking_code', v_appt.booking_code,
    'status', v_appt.status,
    'starts_at', v_appt.starts_at,
    'ends_at', v_appt.ends_at,
    'customer_name', v_appt.customer_name,
    'price_sar_snapshot', v_appt.price_sar_snapshot,
    'duration_minutes_snapshot', v_appt.duration_minutes_snapshot,
    'services', coalesce((
      select jsonb_agg(jsonb_build_object(
        'service_name_ar_snapshot', i.service_name_ar_snapshot,
        'service_name_en_snapshot', i.service_name_en_snapshot,
        'starts_at', i.starts_at,
        'ends_at', i.ends_at,
        'price_sar_snapshot', i.price_sar_snapshot,
        'duration_minutes_snapshot', i.duration_minutes_snapshot
      ) order by i.sort_order)
      from public.appointment_items i
      where i.appointment_id = v_appt.id
    ), jsonb_build_array(jsonb_build_object(
      'service_name_ar_snapshot', v_appt.service_name_ar_snapshot,
      'service_name_en_snapshot', v_appt.service_name_en_snapshot,
      'starts_at', v_appt.starts_at,
      'ends_at', v_appt.ends_at,
      'price_sar_snapshot', v_appt.price_sar_snapshot,
      'duration_minutes_snapshot', v_appt.duration_minutes_snapshot))),
    'barber', (
      select jsonb_build_object(
        'display_name', b.display_name::text,
        'display_name_en', b.display_name_en::text)
      from public.barbers b
      where b.id = v_appt.barber_id and b.salon_id = v_appt.salon_id),
    'salon', jsonb_build_object(
      'name_ar', v_salon.name_ar::text,
      'name_en', v_salon.name_en::text,
      'slug', v_salon.slug::text,
      'timezone', v_salon.timezone::text,
      'phone', v_salon.phone::text,
      'whatsapp', v_salon.whatsapp::text,
      'address_ar', v_salon.address_ar::text,
      'address_en', v_salon.address_en::text,
      'city', v_salon.city::text),
    'policy', jsonb_build_object(
      'cancel_notice_hours', v_cancel_notice,
      'reschedule_notice_hours', v_reschedule_notice,
      'reminders_enabled', v_reminders_enabled,
      'reminder_offsets_hours', to_jsonb(v_offsets)),
    'can_cancel',
      v_appt.status in ('pending', 'confirmed', 'reschedule_requested')
      and now() < v_appt.starts_at
      and now() <= v_appt.starts_at
        - pg_catalog.make_interval(hours => v_cancel_notice),
    -- Salon inactive/unpublished: view + cancel stay available,
    -- reschedule closes (documented decision, batch-4 header).
    'salon_available', v_salon.is_active and v_salon.is_published,
    'can_reschedule',
      v_salon.is_active and v_salon.is_published
      and v_appt.status in ('pending', 'confirmed', 'reschedule_requested')
      and now() < v_appt.starts_at
      and now() <= v_appt.starts_at
        - pg_catalog.make_interval(hours => v_reschedule_notice),
    'cancel_deadline', v_appt.starts_at
      - pg_catalog.make_interval(hours => v_cancel_notice),
    'reschedule_deadline', v_appt.starts_at
      - pg_catalog.make_interval(hours => v_reschedule_notice),
    'manage_token_expires_at', v_expires_at);
end;
$function$;
revoke all on function private.managed_appointment_payload(uuid)
  from public, anon, authenticated;

-- Is the salon itself open for the whole blocked span? Used for
-- unassigned appointments, where barber_available has nobody to check
-- (it returns true). Same business-hours rule as barber_available.
create or replace function private.salon_open_for_span(
  p_salon_id uuid,
  p_starts_at timestamptz,
  p_blocked_until timestamptz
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
begin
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
  return exists (
    select 1 from public.business_hours h
    where h.salon_id = p_salon_id
      and h.weekday = extract(dow from v_start_local)::smallint
      and not h.is_closed
      and h.opens_at is not null and h.closes_at is not null
      and v_start_local::time >= h.opens_at
      and v_end_local::time <= h.closes_at);
end;
$function$;
revoke all on function private.salon_open_for_span(uuid, timestamptz, timestamptz)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Public managed RPCs (no account; token is the credential)
-- ---------------------------------------------------------------------------
create or replace function private.get_managed_appointment(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_resolved record;
begin
  select * into v_resolved from private.resolve_manage_token(p_token);
  if v_resolved.error_code is not null then
    return jsonb_build_object('ok', false, 'error', v_resolved.error_code);
  end if;
  return jsonb_build_object(
    'ok', true,
    'appointment',
    private.managed_appointment_payload(v_resolved.appointment_id));
end;
$function$;

create or replace function public.get_managed_appointment(p_token text)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.get_managed_appointment(p_token);
$wrapper$;

revoke all on function private.get_managed_appointment(text) from public;
grant execute on function private.get_managed_appointment(text)
  to anon, authenticated;
revoke all on function public.get_managed_appointment(text) from public;
grant execute on function public.get_managed_appointment(text)
  to anon, authenticated;

-- Real reschedule slots for THIS appointment: same specialist (or
-- unassigned), same total blocked span, 30-minute grid from opening
-- like public slots, excluding the appointment itself, and only
-- starts at least reschedule_notice_hours ahead. When the notice
-- deadline has passed the answer is ok:true with can_reschedule:false
-- and no slots (the token is valid; the policy is what closed).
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

create or replace function public.get_managed_slots(
  p_token text,
  p_date date
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.get_managed_slots(p_token, p_date);
$wrapper$;

revoke all on function private.get_managed_slots(text, date) from public;
grant execute on function private.get_managed_slots(text, date)
  to anon, authenticated;
revoke all on function public.get_managed_slots(text, date) from public;
grant execute on function public.get_managed_slots(text, date)
  to anon, authenticated;

-- Client cancellation. The status update fires the guard, the audit
-- event (actor 'العميل عبر الرابط'), the front-desk + specialist
-- notifications (appointment_client_cancelled) and token revocation.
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
      private.managed_appointment_payload(v_appt.id));
  end if;

  perform pg_catalog.set_config(
    'menuun.actor_kind', 'client_link', true);
  update public.appointments
  set status = 'cancelled',
      cancellation_reason = coalesce(
        nullif(trim(coalesce(p_reason, '')), ''),
        'ألغى العميل عبر رابط الإدارة'),
      cancelled_at = now(),
      cancelled_by = null,
      updated_at = now()
  where id = v_appt.id;

  -- Payload after cancellation: can_* are false and the token is
  -- already revoked, so manage_token_expires_at is null here. This is
  -- the last view the link ever returns.
  return jsonb_build_object(
    'ok', true,
    'appointment', private.managed_appointment_payload(v_appt.id));
end;
$function$;

create or replace function public.cancel_managed_appointment(
  p_token text,
  p_reason text default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.cancel_managed_appointment(p_token, p_reason);
$wrapper$;

revoke all on function private.cancel_managed_appointment(text, text)
  from public;
grant execute on function private.cancel_managed_appointment(text, text)
  to anon, authenticated;
revoke all on function public.cancel_managed_appointment(text, text)
  from public;
grant execute on function public.cancel_managed_appointment(text, text)
  to anon, authenticated;

-- Client reschedule: same specialist, same duration/buffer span,
-- atomic. Availability pre-check via private.barber_available
-- (excluding self); the exclusion constraint arbitrates concurrency
-- and is translated to APPOINTMENT_CONFLICT. Items shift via the
-- batch-3 sync trigger; token expiry re-anchors via the lifecycle
-- trigger; the audit event records the client as actor; front desk +
-- linked specialist are notified (appointment_client_rescheduled —
-- inserted here because the lifecycle trigger only fires on status).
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
      private.managed_appointment_payload(v_appt.id));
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
      private.managed_appointment_payload(v_appt.id));
  end if;
  if p_starts_at = v_appt.starts_at then
    return jsonb_build_object(
      'ok', true,
      'appointment', private.managed_appointment_payload(v_appt.id));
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
      private.managed_appointment_payload(v_appt.id));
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
    'appointment', private.managed_appointment_payload(v_appt.id));
end;
$function$;

create or replace function public.reschedule_managed_appointment(
  p_token text,
  p_starts_at timestamptz
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.reschedule_managed_appointment(p_token, p_starts_at);
$wrapper$;

revoke all on function private.reschedule_managed_appointment(text, timestamptz)
  from public;
grant execute on function private.reschedule_managed_appointment(text, timestamptz)
  to anon, authenticated;
revoke all on function public.reschedule_managed_appointment(text, timestamptz)
  from public;
grant execute on function public.reschedule_managed_appointment(text, timestamptz)
  to anon, authenticated;

-- Pre-booking policy announcement. Returns ONLY the two notice
-- hours (coalesced 4/4 when the salon has no policy row yet) and
-- only for an active, published salon; unknown slug, inactive and
-- unpublished are one indistinguishable SALON_NOT_AVAILABLE. No
-- template, no offsets, no ids ever leave through here.
create or replace function private.get_public_salon_policy(
  p_salon_slug text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_salon public.salons%rowtype;
  v_cancel integer;
  v_reschedule integer;
begin
  select * into v_salon from public.salons s
  where s.slug = p_salon_slug
    and s.is_active and s.is_published;
  if not found then
    raise exception 'SALON_NOT_AVAILABLE' using errcode = 'P0002';
  end if;
  select coalesce(p.cancel_notice_hours, 4),
         coalesce(p.reschedule_notice_hours, 4)
    into v_cancel, v_reschedule
  from (select 1) one
  left join public.salon_client_policies p
    on p.salon_id = v_salon.id;
  return jsonb_build_object(
    'cancel_notice_hours', v_cancel,
    'reschedule_notice_hours', v_reschedule);
end;
$function$;

create or replace function public.get_public_salon_policy(
  p_salon_slug text
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select private.get_public_salon_policy(p_salon_slug);
$wrapper$;

revoke all on function private.get_public_salon_policy(text) from public;
grant execute on function private.get_public_salon_policy(text)
  to anon, authenticated;
revoke all on function public.get_public_salon_policy(text) from public;
grant execute on function public.get_public_salon_policy(text)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Studio RPCs: policy, token rotation/status, reminders
-- ---------------------------------------------------------------------------
create or replace function private.get_salon_client_policy(
  p_salon_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist']);
  return private.client_policy_json(
    private.ensure_salon_client_policy(p_salon_id));
end;
$function$;

create or replace function public.get_salon_client_policy(
  p_salon_id uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.get_salon_client_policy(p_salon_id);
$wrapper$;

revoke all on function private.get_salon_client_policy(uuid)
  from public, anon;
grant execute on function private.get_salon_client_policy(uuid)
  to authenticated;
revoke all on function public.get_salon_client_policy(uuid)
  from public, anon;
grant execute on function public.get_salon_client_policy(uuid)
  to authenticated;

-- Owner/manager only. Full-object update (the settings UI sends every
-- field); bounds mirror lib/manage-link.mjs validateClientPolicy.
create or replace function private.update_salon_client_policy(
  p_salon_id uuid,
  p_cancel_notice_hours integer,
  p_reschedule_notice_hours integer,
  p_reminders_enabled boolean,
  p_reminder_offsets_hours integer[],
  p_reminder_template text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_offsets integer[];
  v_template text := trim(coalesce(p_reminder_template, ''));
  v_policy public.salon_client_policies%rowtype;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);

  if p_cancel_notice_hours is null
     or p_cancel_notice_hours not between 0 and 168 then
    raise exception 'INVALID_CANCEL_NOTICE_HOURS' using errcode = '22023';
  end if;
  if p_reschedule_notice_hours is null
     or p_reschedule_notice_hours not between 0 and 168 then
    raise exception 'INVALID_RESCHEDULE_NOTICE_HOURS'
      using errcode = '22023';
  end if;
  if p_reminder_offsets_hours is null
     or pg_catalog.array_length(p_reminder_offsets_hours, 1) is null
     or pg_catalog.array_length(p_reminder_offsets_hours, 1)
        not between 1 and 5
     or exists (
       select 1 from pg_catalog.unnest(p_reminder_offsets_hours) o
       where o is null or o not between 1 and 168)
     or (select count(distinct o)
         from pg_catalog.unnest(p_reminder_offsets_hours) o)
        <> pg_catalog.array_length(p_reminder_offsets_hours, 1) then
    raise exception 'INVALID_REMINDER_OFFSETS' using errcode = '22023';
  end if;
  if length(v_template) not between 10 and 1000 then
    raise exception 'INVALID_REMINDER_TEMPLATE' using errcode = '22023';
  end if;
  if position('{manage_link}' in v_template) = 0 then
    raise exception 'REMINDER_TEMPLATE_REQUIRES_MANAGE_LINK'
      using errcode = '22023';
  end if;
  if exists (
    select 1
    from pg_catalog.regexp_matches(v_template, '\{([^{}]*)\}', 'g') m
    where m[1] not in ('client_name', 'salon_name', 'service', 'date',
                       'time', 'manage_link')
  ) then
    raise exception 'UNKNOWN_TEMPLATE_PLACEHOLDER' using errcode = '22023';
  end if;

  -- Stored largest-first, the order the studio thinks in (24h, then 2h).
  select array_agg(o order by o desc) into v_offsets
  from pg_catalog.unnest(p_reminder_offsets_hours) o;

  perform private.ensure_salon_client_policy(p_salon_id);
  update public.salon_client_policies
  set cancel_notice_hours = p_cancel_notice_hours,
      reschedule_notice_hours = p_reschedule_notice_hours,
      reminders_enabled = coalesce(p_reminders_enabled, true),
      reminder_offsets_hours = v_offsets,
      reminder_template = v_template,
      updated_by = (select auth.uid()),
      updated_at = now()
  where salon_id = p_salon_id
  returning * into v_policy;

  return private.client_policy_json(v_policy);
end;
$function$;

create or replace function public.update_salon_client_policy(
  p_salon_id uuid,
  p_cancel_notice_hours integer,
  p_reschedule_notice_hours integer,
  p_reminders_enabled boolean,
  p_reminder_offsets_hours integer[],
  p_reminder_template text
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.update_salon_client_policy(
    p_salon_id, p_cancel_notice_hours, p_reschedule_notice_hours,
    p_reminders_enabled, p_reminder_offsets_hours, p_reminder_template);
$wrapper$;

revoke all on function private.update_salon_client_policy(uuid, integer, integer, boolean, integer[], text)
  from public, anon;
grant execute on function private.update_salon_client_policy(uuid, integer, integer, boolean, integer[], text)
  to authenticated;
revoke all on function public.update_salon_client_policy(uuid, integer, integer, boolean, integer[], text)
  from public, anon;
grant execute on function public.update_salon_client_policy(uuid, integer, integer, boolean, integer[], text)
  to authenticated;

-- Rotate (or first-issue, for pre-batch-4 appointments) the manage
-- token. Front-desk roles; a specialist never holds the client's
-- credential. The previous link dies in the same transaction.
create or replace function private.rotate_appointment_manage_token(
  p_salon_id uuid,
  p_appointment_id uuid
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
  v_issued jsonb;
begin
  v_appt := private.load_scoped_appointment(
    p_salon_id, p_appointment_id, v_role);
  if not exists (
    select 1 from public.salons s
    where s.id = p_salon_id and s.is_active and s.is_published
  ) then
    raise exception 'SALON_NOT_AVAILABLE' using errcode = '22023';
  end if;
  if v_appt.status in ('completed', 'cancelled', 'no_show')
     or v_appt.ends_at + interval '48 hours' <= now() then
    raise exception 'APPOINTMENT_MANAGE_WINDOW_CLOSED'
      using errcode = '22023';
  end if;

  v_issued := private.issue_manage_token(p_appointment_id);

  insert into public.appointment_events
    (salon_id, appointment_id, actor_user_id, from_status, to_status,
     reason, event_kind, metadata, actor_kind, actor_label)
  values
    (p_salon_id, p_appointment_id, (select auth.uid()),
     v_appt.status, v_appt.status, null, 'manage_token_rotated',
     jsonb_build_object(
       'manage_token_expires_at',
       v_issued -> 'manage_token_expires_at'),
     'staff', null);

  return jsonb_build_object(
    'appointment_id', p_appointment_id) || v_issued;
end;
$function$;

create or replace function public.rotate_appointment_manage_token(
  p_salon_id uuid,
  p_appointment_id uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.rotate_appointment_manage_token(
    p_salon_id, p_appointment_id);
$wrapper$;

revoke all on function private.rotate_appointment_manage_token(uuid, uuid)
  from public, anon;
grant execute on function private.rotate_appointment_manage_token(uuid, uuid)
  to authenticated;
revoke all on function public.rotate_appointment_manage_token(uuid, uuid)
  from public, anon;
grant execute on function public.rotate_appointment_manage_token(uuid, uuid)
  to authenticated;

-- Does a live link exist? Never returns the token or its hash. This
-- is how the studio knows a pre-batch-4 appointment needs its first
-- rotation before a reminder/link can be sent.
create or replace function private.get_appointment_manage_link_status(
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
    p_salon_id, array['owner', 'manager', 'receptionist']);
  v_token_row private.appointment_manage_tokens%rowtype;
begin
  perform private.load_scoped_appointment(
    p_salon_id, p_appointment_id, v_role, false);
  select * into v_token_row
  from private.appointment_manage_tokens t
  where t.appointment_id = p_appointment_id;
  return jsonb_build_object(
    'appointment_id', p_appointment_id,
    'has_token', found,
    'is_active', found and v_token_row.revoked_at is null
      and v_token_row.expires_at > now(),
    'expires_at', v_token_row.expires_at,
    'revoked_at', v_token_row.revoked_at);
end;
$function$;

create or replace function public.get_appointment_manage_link_status(
  p_salon_id uuid,
  p_appointment_id uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.get_appointment_manage_link_status(
    p_salon_id, p_appointment_id);
$wrapper$;

revoke all on function private.get_appointment_manage_link_status(uuid, uuid)
  from public, anon;
grant execute on function private.get_appointment_manage_link_status(uuid, uuid)
  to authenticated;
revoke all on function public.get_appointment_manage_link_status(uuid, uuid)
  from public, anon;
grant execute on function public.get_appointment_manage_link_status(uuid, uuid)
  to authenticated;

-- Due manual reminders. One row per appointment: the smallest offset
-- whose threshold has passed and which has not been sent. If that
-- offset was already sent, the appointment is done (larger offsets
-- never resurface). Includes everything the studio needs to compose
-- the WhatsApp message EXCEPT a ready link (hash-only storage):
-- manage_link_requires_rotation is always true — rotate, build the
-- message with the fresh link, send manually, mark sent.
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
    and not exists (
      select 1 from public.appointment_reminders r
      where r.appointment_id = a.id
        and r.offset_hours = candidate.offset_hours)
  order by a.starts_at asc, a.id asc
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$function$;

create or replace function public.list_due_reminders(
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
language sql
security invoker
set search_path = ''
as $wrapper$
  select * from private.list_due_reminders(p_salon_id, p_limit);
$wrapper$;

revoke all on function private.list_due_reminders(uuid, integer)
  from public, anon;
grant execute on function private.list_due_reminders(uuid, integer)
  to authenticated;
revoke all on function public.list_due_reminders(uuid, integer)
  from public, anon;
grant execute on function public.list_due_reminders(uuid, integer)
  to authenticated;

-- Mark one reminder as manually sent. Idempotent: a second call for
-- the same (appointment, offset) returns the original sent_at with
-- already_sent=true and writes no second event.
create or replace function private.mark_reminder_sent(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_offset_hours integer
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
  v_reminder public.appointment_reminders%rowtype;
  v_policy public.salon_client_policies%rowtype;
  v_due_offset integer;
  v_inserted boolean := false;
begin
  if p_offset_hours is null or p_offset_hours not between 1 and 168 then
    raise exception 'INVALID_REMINDER_OFFSET' using errcode = '22023';
  end if;
  v_appt := private.load_scoped_appointment(
    p_salon_id, p_appointment_id, v_role);

  -- Idempotent replay: an already-recorded send returns as-is even
  -- if the window has since closed; only NEW marks are validated.
  select * into v_reminder from public.appointment_reminders r
  where r.appointment_id = p_appointment_id
    and r.offset_hours = p_offset_hours;
  if found then
    return jsonb_build_object(
      'appointment_id', p_appointment_id,
      'offset_hours', p_offset_hours,
      'channel', 'whatsapp_manual',
      'sent_at', v_reminder.sent_at,
      'already_sent', true);
  end if;

  if v_appt.status in ('completed', 'cancelled', 'no_show') then
    raise exception 'APPOINTMENT_TERMINAL' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.salons s
    where s.id = p_salon_id and s.is_active and s.is_published
  ) then
    raise exception 'SALON_NOT_AVAILABLE' using errcode = '22023';
  end if;
  v_policy := private.ensure_salon_client_policy(p_salon_id);
  if not v_policy.reminders_enabled then
    raise exception 'REMINDERS_DISABLED' using errcode = '22023';
  end if;
  -- The offset must be in the salon's policy, due right now, the
  -- smallest due offset (the one list_due_reminders offers), and
  -- the appointment must not have started.
  select min(o) into v_due_offset
  from pg_catalog.unnest(v_policy.reminder_offsets_hours) o
  where now() >= v_appt.starts_at - pg_catalog.make_interval(hours => o);
  if v_appt.starts_at <= now()
     or p_offset_hours <> all (v_policy.reminder_offsets_hours)
     or v_due_offset is null
     or p_offset_hours <> v_due_offset then
    raise exception 'REMINDER_NOT_DUE' using errcode = '22023';
  end if;

  insert into public.appointment_reminders (
    salon_id, appointment_id, offset_hours, channel, sent_by
  ) values (
    p_salon_id, p_appointment_id, p_offset_hours, 'whatsapp_manual',
    (select auth.uid())
  )
  on conflict (appointment_id, offset_hours) do nothing
  returning * into v_reminder;
  v_inserted := found;

  if not v_inserted then
    select * into v_reminder from public.appointment_reminders r
    where r.appointment_id = p_appointment_id
      and r.offset_hours = p_offset_hours;
  else
    insert into public.appointment_events
      (salon_id, appointment_id, actor_user_id, from_status, to_status,
       reason, event_kind, metadata, actor_kind, actor_label)
    values
      (p_salon_id, p_appointment_id, (select auth.uid()),
       v_appt.status, v_appt.status, null, 'reminder_sent',
       jsonb_build_object(
         'offset_hours', p_offset_hours,
         'channel', 'whatsapp_manual'),
       'staff', null);
  end if;

  return jsonb_build_object(
    'appointment_id', p_appointment_id,
    'offset_hours', p_offset_hours,
    'channel', 'whatsapp_manual',
    'sent_at', v_reminder.sent_at,
    'already_sent', not v_inserted);
end;
$function$;

create or replace function public.mark_reminder_sent(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_offset_hours integer
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.mark_reminder_sent(
    p_salon_id, p_appointment_id, p_offset_hours);
$wrapper$;

revoke all on function private.mark_reminder_sent(uuid, uuid, integer)
  from public, anon;
grant execute on function private.mark_reminder_sent(uuid, uuid, integer)
  to authenticated;
revoke all on function public.mark_reminder_sent(uuid, uuid, integer)
  from public, anon;
grant execute on function public.mark_reminder_sent(uuid, uuid, integer)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Creation returns the token once (existing clients unbroken)
-- ---------------------------------------------------------------------------
-- Public booking: the batch-3 internal function still does all the
-- work (flood limits, availability, items, client link, notifications)
-- in the same transaction; these wrappers mint the token before
-- returning, so a booking and its credential commit or roll back
-- together. Legacy RPCs keep returning uuid exactly as before.
create or replace function private.request_salon_appointment_multi_with_manage_link(
  p_salon_slug text,
  p_service_ids uuid[],
  p_barber_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_starts_at timestamptz,
  p_customer_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_appointment_id uuid;
  v_appt public.appointments%rowtype;
  v_issued jsonb;
begin
  v_appointment_id := private.request_salon_appointment_multi_internal(
    p_salon_slug, p_service_ids, p_barber_id, p_customer_name,
    p_customer_phone, p_starts_at, p_customer_note);
  v_issued := private.issue_manage_token(v_appointment_id);
  select * into v_appt from public.appointments a
  where a.id = v_appointment_id;
  return jsonb_build_object(
    'appointment_id', v_appt.id,
    'booking_code', v_appt.booking_code,
    'status', v_appt.status,
    'starts_at', v_appt.starts_at,
    'ends_at', v_appt.ends_at) || v_issued;
end;
$function$;

create or replace function public.request_salon_appointment_multi_with_manage_link(
  p_salon_slug text,
  p_service_ids uuid[],
  p_barber_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_starts_at timestamptz,
  p_customer_note text default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.request_salon_appointment_multi_with_manage_link(
    p_salon_slug, p_service_ids, p_barber_id, p_customer_name,
    p_customer_phone, p_starts_at, p_customer_note);
$wrapper$;

revoke all on function private.request_salon_appointment_multi_with_manage_link(text, uuid[], uuid, text, text, timestamptz, text)
  from public;
grant execute on function private.request_salon_appointment_multi_with_manage_link(text, uuid[], uuid, text, text, timestamptz, text)
  to anon, authenticated;
revoke all on function public.request_salon_appointment_multi_with_manage_link(text, uuid[], uuid, text, text, timestamptz, text)
  from public;
grant execute on function public.request_salon_appointment_multi_with_manage_link(text, uuid[], uuid, text, text, timestamptz, text)
  to anon, authenticated;

create or replace function private.request_salon_appointment_with_manage_link(
  p_salon_slug text,
  p_service_id uuid,
  p_barber_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_starts_at timestamptz,
  p_customer_note text default null
)
returns jsonb
language sql
security definer
set search_path = ''
as $function$
  select private.request_salon_appointment_multi_with_manage_link(
    p_salon_slug, array[p_service_id], p_barber_id, p_customer_name,
    p_customer_phone, p_starts_at, p_customer_note);
$function$;

create or replace function public.request_salon_appointment_with_manage_link(
  p_salon_slug text,
  p_service_id uuid,
  p_barber_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_starts_at timestamptz,
  p_customer_note text default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.request_salon_appointment_with_manage_link(
    p_salon_slug, p_service_id, p_barber_id, p_customer_name,
    p_customer_phone, p_starts_at, p_customer_note);
$wrapper$;

revoke all on function private.request_salon_appointment_with_manage_link(text, uuid, uuid, text, text, timestamptz, text)
  from public;
grant execute on function private.request_salon_appointment_with_manage_link(text, uuid, uuid, text, text, timestamptz, text)
  to anon, authenticated;
revoke all on function public.request_salon_appointment_with_manage_link(text, uuid, uuid, text, text, timestamptz, text)
  from public;
grant execute on function public.request_salon_appointment_with_manage_link(text, uuid, uuid, text, text, timestamptz, text)
  to anon, authenticated;

-- Manual booking: same summary, plus the one-time token fields. The
-- batch-3 private function keeps doing the work; the public wrapper
-- now points at this layer, so the old private entry point no longer
-- needs a direct authenticated grant (calling it directly would
-- create a booking whose token nobody receives).
create or replace function private.create_manual_appointment_with_manage_link(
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
  v_summary jsonb;
  v_issued jsonb;
begin
  v_summary := private.create_manual_appointment(
    p_salon_id, p_service_ids, p_barber_id, p_customer_name,
    p_customer_phone, p_starts_at, p_customer_note, p_internal_note,
    p_source, p_status, p_allow_outside_hours);
  v_issued := private.issue_manage_token((v_summary ->> 'id')::uuid);
  return v_summary || v_issued;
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
  select private.create_manual_appointment_with_manage_link(
    p_salon_id, p_service_ids, p_barber_id, p_customer_name,
    p_customer_phone, p_starts_at, p_customer_note, p_internal_note,
    p_source, p_status, p_allow_outside_hours);
$wrapper$;

revoke all on function private.create_manual_appointment_with_manage_link(uuid, uuid[], uuid, text, text, timestamptz, text, text, text, text, boolean)
  from public, anon;
grant execute on function private.create_manual_appointment_with_manage_link(uuid, uuid[], uuid, text, text, timestamptz, text, text, text, text, boolean)
  to authenticated;
revoke all on function private.create_manual_appointment(uuid, uuid[], uuid, text, text, timestamptz, text, text, text, text, boolean)
  from public, anon, authenticated;
revoke all on function public.create_manual_appointment(uuid, uuid[], uuid, text, text, timestamptz, text, text, text, text, boolean)
  from public, anon;
grant execute on function public.create_manual_appointment(uuid, uuid[], uuid, text, text, timestamptz, text, text, text, text, boolean)
  to authenticated;

commit;
