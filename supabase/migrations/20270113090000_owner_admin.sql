-- Menuun Sites / Owner command center (2027-01-13)
-- Apply ONLY to salons project ref kphypflbkbcvgcaupxxm. NEVER Menu_V3.
-- Platform events (new account / new salon / support request), customer
-- stages + contact log, trial extension, freeze/unfreeze, typed-name
-- delete, and temporary client-requested support grants with audit.
-- Support enters as the admin's OWN identity (never the client's
-- credentials): edit grants map to manager-level content access through
-- private.salon_role(); owner-only powers (team, slug, delete, plan)
-- stay owner-only. View grants are read-only via guard triggers.

begin;

-- 1. Tables -------------------------------------------------------------
create table if not exists private.platform_events (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in
    ('account_created','salon_created','support_requested','support_revoked',
     'salon_frozen','salon_deleted','trial_extended')),
  user_id uuid references auth.users(id) on delete set null,
  salon_id uuid references public.salons(id) on delete set null,
  payload jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  push_sent_at timestamptz,
  email_sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists platform_events_created_idx
  on private.platform_events (created_at desc);
alter table private.platform_events enable row level security;
revoke all on table private.platform_events from public, anon, authenticated;

create table if not exists private.admin_customer_notes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  note text check (note is null or length(note) <= 2000),
  last_contacted_at timestamptz,
  last_contact_channel text check (last_contact_channel in ('whatsapp','email','phone','other')),
  contact_count integer not null default 0,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table private.admin_customer_notes enable row level security;
revoke all on table private.admin_customer_notes from public, anon, authenticated;

create table if not exists private.support_grants (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons(id) on delete cascade,
  requested_by uuid not null references auth.users(id) on delete cascade,
  level text not null check (level in ('view','edit')),
  topic text not null default 'other'
    check (topic in ('setup','fix','training','other')),
  message text check (message is null or length(message) <= 1000),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  entered_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists support_grants_salon_idx
  on private.support_grants (salon_id, expires_at desc);
alter table private.support_grants enable row level security;
revoke all on table private.support_grants from public, anon, authenticated;

create table if not exists private.support_audit (
  id uuid primary key default gen_random_uuid(),
  grant_id uuid references private.support_grants(id) on delete set null,
  salon_id uuid not null,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null check (length(action) <= 80),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists support_audit_salon_idx
  on private.support_audit (salon_id, created_at desc);
alter table private.support_audit enable row level security;
revoke all on table private.support_audit from public, anon, authenticated;

create table if not exists private.admin_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint like 'https://%' and length(endpoint) <= 1024),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]+$'),
  auth_secret text not null check (auth_secret ~ '^[A-Za-z0-9_-]+$'),
  locale text not null default 'ar' check (locale in ('ar','en')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.admin_push_subscriptions enable row level security;
revoke all on table private.admin_push_subscriptions from public, anon, authenticated;

alter table public.salon_subscriptions
  add column if not exists frozen_at timestamptz,
  add column if not exists frozen_reason text
    check (frozen_reason is null or length(frozen_reason) <= 500);

-- 2. Support-aware role resolution ---------------------------------------
create or replace function private.active_support_grant(p_salon_id uuid)
returns private.support_grants
language sql stable security definer set search_path = ''
as $f$
  select g.* from private.support_grants g
  where g.salon_id = p_salon_id
    and g.revoked_at is null and g.expires_at > now()
    and private.is_platform_admin()
  order by g.created_at desc limit 1;
$f$;
revoke all on function private.active_support_grant(uuid) from public, anon, authenticated;

create or replace function private.salon_role(p_salon_id uuid)
returns text language sql stable security definer set search_path = ''
as $f$
  select coalesce(
    (select sm.role from public.salon_members sm
      where sm.salon_id = p_salon_id
        and sm.user_id = (select auth.uid()) and sm.is_active),
    (select case when g.level = 'edit' then 'manager' else 'receptionist' end
       from private.support_grants g
      where g.salon_id = p_salon_id and g.revoked_at is null
        and g.expires_at > now() and private.is_platform_admin()
      order by g.created_at desc limit 1));
$f$;
revoke all on function private.salon_role(uuid) from public, anon;
grant execute on function private.salon_role(uuid) to authenticated;

create or replace function private.is_salon_member(p_salon_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $f$
  select (select auth.uid()) is not null and (
    exists (select 1 from public.salon_members sm
      where sm.salon_id = p_salon_id
        and sm.user_id = (select auth.uid()) and sm.is_active)
    or exists (select 1 from private.support_grants g
      where g.salon_id = p_salon_id and g.revoked_at is null
        and g.expires_at > now() and private.is_platform_admin()));
$f$;
revoke all on function private.is_salon_member(uuid) from public, anon;
grant execute on function private.is_salon_member(uuid) to authenticated;

-- View grants are read-only + every support write is audited before/after.
create or replace function private.support_write_guard()
returns trigger language plpgsql security definer set search_path = ''
as $f$
declare
  v_salon uuid := coalesce((to_jsonb(new)->>'salon_id')::uuid,
                           (to_jsonb(old)->>'salon_id')::uuid,
                           (to_jsonb(new)->>'id')::uuid,
                           (to_jsonb(old)->>'id')::uuid);
  v_grant private.support_grants;
  v_member boolean;
begin
  if (select auth.uid()) is null or v_salon is null then
    return coalesce(new, old);
  end if;
  select exists (select 1 from public.salon_members sm
    where sm.salon_id = v_salon and sm.user_id = (select auth.uid())
      and sm.is_active) into v_member;
  if v_member then return coalesce(new, old); end if;
  v_grant := private.active_support_grant(v_salon);
  if v_grant.id is null then return coalesce(new, old); end if;
  if v_grant.level = 'view' then
    raise exception 'SUPPORT_VIEW_ONLY' using errcode = '42501';
  end if;
  insert into private.support_audit (grant_id, salon_id, actor_id, action, detail)
  values (v_grant.id, v_salon, (select auth.uid()),
          tg_table_name || ':' || lower(tg_op),
          jsonb_build_object('before', to_jsonb(old), 'after', to_jsonb(new)));
  return coalesce(new, old);
end;
$f$;
revoke all on function private.support_write_guard() from public, anon, authenticated;

do $do$
declare t text;
begin
  foreach t in array array['salons','services','barbers','business_hours',
                           'site_settings','appointments','media_assets']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists support_write_guard on public.%I', t);
      execute format(
        'create trigger support_write_guard before insert or update or delete
           on public.%I for each row execute function private.support_write_guard()', t);
    end if;
  end loop;
end $do$;

-- 3. Platform event triggers ---------------------------------------------
create or replace function private.platform_event_account()
returns trigger language plpgsql security definer set search_path = ''
as $f$
begin
  insert into private.platform_events (kind, user_id, payload)
  values ('account_created', new.id, jsonb_build_object(
    'email', new.email,
    'name', coalesce(new.raw_user_meta_data->>'full_name',
                     new.raw_user_meta_data->>'name'),
    'phone', new.raw_user_meta_data->>'phone'));
  return new;
exception when others then return new; -- never block signup
end;
$f$;
revoke all on function private.platform_event_account() from public, anon, authenticated;
drop trigger if exists platform_event_account on auth.users;
create trigger platform_event_account after insert on auth.users
  for each row execute function private.platform_event_account();

create or replace function private.platform_event_salon()
returns trigger language plpgsql security definer set search_path = ''
as $f$
begin
  insert into private.platform_events (kind, user_id, salon_id, payload)
  values ('salon_created', new.created_by, new.id, jsonb_build_object(
    'salon_name', new.name_ar, 'slug', new.slug, 'city', new.city));
  return new;
exception when others then return new;
end;
$f$;
revoke all on function private.platform_event_salon() from public, anon, authenticated;
drop trigger if exists platform_event_salon on public.salons;
create trigger platform_event_salon after insert on public.salons
  for each row execute function private.platform_event_salon();

-- 4. Admin RPCs ------------------------------------------------------------
create or replace function private.admin_customers(p_search text default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
declare v jsonb;
begin
  perform private.require_platform_admin();
  select coalesce(jsonb_agg(row order by row->>'created_at' desc), '[]'::jsonb)
  into v from (
    select jsonb_build_object(
      'user_id', u.id, 'email', u.email,
      'name', coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name'),
      'phone', coalesce(u.raw_user_meta_data->>'phone', s.whatsapp, s.phone),
      'created_at', u.created_at, 'email_confirmed_at', u.email_confirmed_at,
      'last_sign_in_at', u.last_sign_in_at,
      'salon_id', s.id, 'salon_name', s.name_ar, 'slug', s.slug,
      'city', s.city, 'is_published', coalesce(s.is_published, false),
      'services_count', (select count(*) from public.services sv
        where sv.salon_id = s.id and sv.is_active),
      'specialists_count', (select count(*) from public.barbers b
        where b.salon_id = s.id and b.is_active),
      'bookings_count', (select count(*) from public.appointments a
        where a.salon_id = s.id),
      'bookings_7d', (select count(*) from public.appointments a
        where a.salon_id = s.id and a.created_at > now() - interval '7 days'),
      'plan_key', sub.plan_key,
      'subscription_status', case when sub.id is null then null
        else private.subscription_effective_status(
          sub.status, sub.trial_ends_at, sub.current_period_end) end,
      'trial_ends_at', sub.trial_ends_at,
      'current_period_end', sub.current_period_end,
      'frozen', sub.frozen_at is not null,
      'frozen_reason', sub.frozen_reason,
      'last_activity_at', greatest(u.last_sign_in_at, s.updated_at,
        (select max(a.created_at) from public.appointments a where a.salon_id = s.id)),
      'note', n.note, 'last_contacted_at', n.last_contacted_at,
      'contact_count', coalesce(n.contact_count, 0),
      'support_active', exists (select 1 from private.support_grants g
        where g.salon_id = s.id and g.revoked_at is null and g.expires_at > now())
    ) as row
    from auth.users u
    left join lateral (
      select s2.* from public.salon_members sm
      join public.salons s2 on s2.id = sm.salon_id
      where sm.user_id = u.id and sm.role = 'owner' and sm.is_active
      order by s2.created_at limit 1) s on true
    left join public.salon_subscriptions sub on sub.salon_id = s.id
    left join private.admin_customer_notes n on n.user_id = u.id
    where p_search is null or trim(p_search) = ''
       or u.email ilike '%' || trim(p_search) || '%'
       or s.name_ar ilike '%' || trim(p_search) || '%'
       or s.slug ilike '%' || trim(p_search) || '%'
    limit 500
  ) rows;
  return v;
end;
$f$;

create or replace function private.admin_overview()
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
begin
  perform private.require_platform_admin();
  return jsonb_build_object(
    'new_accounts_today', (select count(*) from auth.users
      where created_at >= date_trunc('day', now())),
    'new_accounts_week', (select count(*) from auth.users
      where created_at > now() - interval '7 days'),
    'salons_total', (select count(*) from public.salons),
    'salons_published', (select count(*) from public.salons where is_published),
    'trials_ending_3d', (select count(*) from public.salon_subscriptions
      where status = 'trial' and trial_ends_at between now() and now() + interval '3 days'),
    'paid_active', (select count(*) from public.salon_subscriptions
      where private.subscription_effective_status(status, trial_ends_at, current_period_end) = 'active'),
    'bookings_today', (select count(*) from public.appointments
      where created_at >= date_trunc('day', now())),
    'revenue_month_sar', (select coalesce(sum(amount_sar), 0)
      from public.subscription_payments
      where voided_at is null
        and created_at >= date_trunc('month', now())),
    'support_open', (select count(*) from private.support_grants
      where revoked_at is null and expires_at > now()),
    'unread_events', (select count(*) from private.platform_events where read_at is null),
    'events', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id, 'kind', e.kind, 'payload', e.payload,
        'salon_id', e.salon_id, 'user_id', e.user_id,
        'read_at', e.read_at, 'created_at', e.created_at)
        order by e.created_at desc), '[]'::jsonb)
      from (select * from private.platform_events
            order by created_at desc limit 30) e));
end;
$f$;

create or replace function private.admin_extend_trial(
  p_salon_id uuid, p_days integer, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
declare v_end timestamptz;
begin
  perform private.require_platform_admin();
  if p_days not between 1 and 60 then
    raise exception 'INVALID_DAYS' using errcode = '22023';
  end if;
  update public.salon_subscriptions
  set trial_ends_at = greatest(now(), coalesce(trial_ends_at, now()))
        + make_interval(days => p_days),
      status = case when status = 'active' then status else 'trial' end,
      frozen_at = null, frozen_reason = null, updated_at = now()
  where salon_id = p_salon_id
  returning trial_ends_at into v_end;
  if v_end is null then raise exception 'SALON_NOT_FOUND' using errcode = '22023'; end if;
  insert into private.platform_events (kind, salon_id, payload)
  values ('trial_extended', p_salon_id,
          jsonb_build_object('days', p_days, 'reason', p_reason, 'trial_ends_at', v_end));
  return jsonb_build_object('trial_ends_at', v_end);
end;
$f$;

create or replace function private.admin_freeze_salon(
  p_salon_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
begin
  perform private.require_platform_admin();
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'REASON_REQUIRED' using errcode = '22023';
  end if;
  update public.salon_subscriptions
  set status = 'suspended', frozen_at = now(), frozen_reason = trim(p_reason),
      suspended_at = now(), suspended_by = (select auth.uid()),
      suspension_reason = trim(p_reason), updated_at = now()
  where salon_id = p_salon_id;
  if not found then raise exception 'SALON_NOT_FOUND' using errcode = '22023'; end if;
  insert into private.platform_events (kind, salon_id, payload)
  values ('salon_frozen', p_salon_id, jsonb_build_object('reason', trim(p_reason)));
  return jsonb_build_object('frozen', true);
end;
$f$;

create or replace function private.admin_unfreeze_salon(p_salon_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
begin
  perform private.require_platform_admin();
  update public.salon_subscriptions
  set frozen_at = null, frozen_reason = null, suspended_at = null,
      suspended_by = null, suspension_reason = null,
      status = case when current_period_end > now() then 'active' else 'trial' end,
      updated_at = now()
  where salon_id = p_salon_id;
  if not found then raise exception 'SALON_NOT_FOUND' using errcode = '22023'; end if;
  return jsonb_build_object('frozen', false);
end;
$f$;

create or replace function private.admin_delete_salon(
  p_salon_id uuid, p_confirm_name text)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
declare v_name text; v_slug text;
begin
  perform private.require_platform_admin();
  select name_ar, slug into v_name, v_slug
  from public.salons where id = p_salon_id;
  if v_name is null then raise exception 'SALON_NOT_FOUND' using errcode = '22023'; end if;
  if trim(coalesce(p_confirm_name, '')) <> v_name then
    raise exception 'DELETE_CONFIRM_MISMATCH' using errcode = '22023';
  end if;
  insert into private.platform_events (kind, payload)
  values ('salon_deleted', jsonb_build_object(
    'salon_name', v_name, 'slug', v_slug, 'salon_id', p_salon_id));
  delete from public.salons where id = p_salon_id;
  return jsonb_build_object('deleted', true, 'salon_name', v_name);
end;
$f$;

create or replace function private.admin_mark_contacted(
  p_user_id uuid, p_channel text default 'whatsapp', p_note text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
begin
  perform private.require_platform_admin();
  insert into private.admin_customer_notes as n
    (user_id, note, last_contacted_at, last_contact_channel, contact_count, updated_by)
  values (p_user_id, p_note, now(), coalesce(p_channel, 'whatsapp'), 1, (select auth.uid()))
  on conflict (user_id) do update set
    note = coalesce(excluded.note, n.note),
    last_contacted_at = now(),
    last_contact_channel = excluded.last_contact_channel,
    contact_count = n.contact_count + 1,
    updated_by = (select auth.uid()), updated_at = now();
  return jsonb_build_object('contacted', true);
end;
$f$;

create or replace function private.admin_set_customer_note(
  p_user_id uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
begin
  perform private.require_platform_admin();
  insert into private.admin_customer_notes (user_id, note, updated_by)
  values (p_user_id, nullif(trim(coalesce(p_note, '')), ''), (select auth.uid()))
  on conflict (user_id) do update set
    note = excluded.note, updated_by = (select auth.uid()), updated_at = now();
  return jsonb_build_object('saved', true);
end;
$f$;

create or replace function private.admin_mark_events_read()
returns jsonb language plpgsql security definer set search_path = ''
as $f$
begin
  perform private.require_platform_admin();
  update private.platform_events set read_at = now() where read_at is null;
  return jsonb_build_object('read', true);
end;
$f$;

create or replace function private.register_admin_push(
  p_endpoint text, p_p256dh text, p_auth text, p_locale text default 'ar')
returns jsonb language plpgsql security definer set search_path = ''
as $f$
begin
  perform private.require_platform_admin();
  insert into private.admin_push_subscriptions as s
    (user_id, endpoint, p256dh, auth_secret, locale)
  values ((select auth.uid()), p_endpoint, p_p256dh, p_auth,
          case when p_locale = 'en' then 'en' else 'ar' end)
  on conflict (endpoint) do update set
    user_id = (select auth.uid()), p256dh = excluded.p256dh,
    auth_secret = excluded.auth_secret, locale = excluded.locale,
    is_active = true, updated_at = now();
  return jsonb_build_object('registered', true);
end;
$f$;

-- Server-only alert claim for the dispatch route (push + email).
create or replace function private.claim_admin_alerts(p_server_secret text)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
begin
  perform private.require_server_secret(p_server_secret);
  return jsonb_build_object(
    'admin_email', (select u.email from private.platform_admins pa
      join auth.users u on u.id = pa.user_id order by pa.created_at limit 1),
    'subscriptions', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh,
        'auth', s.auth_secret, 'locale', s.locale)), '[]'::jsonb)
      from private.admin_push_subscriptions s where s.is_active),
    'events', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id, 'kind', e.kind, 'payload', e.payload,
        'created_at', e.created_at) order by e.created_at), '[]'::jsonb)
      from (select * from private.platform_events
            where kind in ('account_created','salon_created','support_requested')
              and (push_sent_at is null or email_sent_at is null)
              and created_at > now() - interval '2 days'
            order by created_at limit 20) e));
end;
$f$;

create or replace function private.complete_admin_alerts(
  p_server_secret text, p_event_ids uuid[], p_channel text)
returns integer language plpgsql security definer set search_path = ''
as $f$
declare v integer;
begin
  perform private.require_server_secret(p_server_secret);
  if p_channel = 'push' then
    update private.platform_events set push_sent_at = now()
    where id = any (p_event_ids);
  elsif p_channel = 'email' then
    update private.platform_events set email_sent_at = now()
    where id = any (p_event_ids);
  else
    raise exception 'INVALID_CHANNEL' using errcode = '22023';
  end if;
  get diagnostics v = row_count;
  return v;
end;
$f$;

-- 5. Support request flow ---------------------------------------------------
create or replace function private.request_support(
  p_salon_id uuid, p_level text default 'edit',
  p_hours integer default 24, p_topic text default 'other',
  p_message text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
declare v_id uuid; v_exp timestamptz;
begin
  if (select auth.uid()) is null then
    raise exception 'AUTH_REQUIRED' using errcode = '28000';
  end if;
  if not exists (select 1 from public.salon_members sm
      where sm.salon_id = p_salon_id and sm.user_id = (select auth.uid())
        and sm.role = 'owner' and sm.is_active) then
    raise exception 'OWNER_ONLY' using errcode = '42501';
  end if;
  if p_level not in ('view','edit') or p_hours not in (24, 168) then
    raise exception 'INVALID_SUPPORT_REQUEST' using errcode = '22023';
  end if;
  -- One live grant per salon: a new request replaces the old one.
  update private.support_grants set revoked_at = now(),
    revoked_by = (select auth.uid())
  where salon_id = p_salon_id and revoked_at is null and expires_at > now();
  v_exp := now() + make_interval(hours => p_hours);
  insert into private.support_grants
    (salon_id, requested_by, level, topic, message, expires_at)
  values (p_salon_id, (select auth.uid()), p_level,
          coalesce(nullif(p_topic, ''), 'other'),
          nullif(trim(coalesce(p_message, '')), ''), v_exp)
  returning id into v_id;
  insert into private.platform_events (kind, user_id, salon_id, payload)
  values ('support_requested', (select auth.uid()), p_salon_id,
    jsonb_build_object('grant_id', v_id, 'level', p_level,
      'topic', p_topic, 'expires_at', v_exp,
      'salon_name', (select name_ar from public.salons where id = p_salon_id)));
  insert into private.support_audit (grant_id, salon_id, actor_id, action, detail)
  values (v_id, p_salon_id, (select auth.uid()), 'requested',
          jsonb_build_object('level', p_level, 'expires_at', v_exp));
  return jsonb_build_object('grant_id', v_id, 'expires_at', v_exp, 'level', p_level);
end;
$f$;

create or replace function private.revoke_support(p_grant_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
declare v_salon uuid;
begin
  update private.support_grants set revoked_at = now(),
    revoked_by = (select auth.uid())
  where id = p_grant_id and revoked_at is null
    and (requested_by = (select auth.uid()) or private.is_platform_admin())
  returning salon_id into v_salon;
  if v_salon is null then
    raise exception 'GRANT_NOT_FOUND' using errcode = '22023';
  end if;
  insert into private.support_audit (grant_id, salon_id, actor_id, action)
  values (p_grant_id, v_salon, (select auth.uid()), 'revoked');
  insert into private.platform_events (kind, salon_id, payload)
  values ('support_revoked', v_salon, jsonb_build_object('grant_id', p_grant_id));
  return jsonb_build_object('revoked', true);
end;
$f$;

create or replace function private.my_support_status(p_salon_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
declare v_role text;
begin
  v_role := private.salon_role(p_salon_id);
  if v_role is null then raise exception 'NOT_A_MEMBER' using errcode = '42501'; end if;
  return jsonb_build_object(
    'grant', (select jsonb_build_object(
        'id', g.id, 'level', g.level, 'topic', g.topic,
        'expires_at', g.expires_at, 'entered_at', g.entered_at,
        'created_at', g.created_at)
      from private.support_grants g
      where g.salon_id = p_salon_id and g.revoked_at is null
        and g.expires_at > now()
      order by g.created_at desc limit 1),
    'audit', (select coalesce(jsonb_agg(jsonb_build_object(
        'action', a.action, 'created_at', a.created_at,
        'detail_keys', (select coalesce(jsonb_agg(k), '[]'::jsonb)
          from jsonb_object_keys(coalesce(a.detail->'after', '{}'::jsonb)) k))
        order by a.created_at desc), '[]'::jsonb)
      from (select * from private.support_audit
            where salon_id = p_salon_id
            order by created_at desc limit 30) a));
end;
$f$;

create or replace function private.admin_support_inbox()
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
begin
  perform private.require_platform_admin();
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', g.id, 'salon_id', g.salon_id, 'salon_name', s.name_ar,
      'slug', s.slug, 'level', g.level, 'topic', g.topic,
      'message', g.message, 'expires_at', g.expires_at,
      'entered_at', g.entered_at, 'created_at', g.created_at,
      'owner_email', u.email)
      order by g.created_at desc), '[]'::jsonb)
    from private.support_grants g
    join public.salons s on s.id = g.salon_id
    left join auth.users u on u.id = g.requested_by
    where g.revoked_at is null and g.expires_at > now());
end;
$f$;

create or replace function private.my_support_salons()
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
begin
  perform private.require_platform_admin();
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'grant_id', g.id, 'salon_id', g.salon_id, 'level', g.level,
      'expires_at', g.expires_at, 'slug', s.slug, 'name_ar', s.name_ar)
      order by g.created_at desc), '[]'::jsonb)
    from private.support_grants g
    join public.salons s on s.id = g.salon_id
    where g.revoked_at is null and g.expires_at > now());
end;
$f$;

create or replace function private.support_enter(p_grant_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
declare v_salon uuid; v_owner uuid;
begin
  perform private.require_platform_admin();
  update private.support_grants set entered_at = coalesce(entered_at, now())
  where id = p_grant_id and revoked_at is null and expires_at > now()
  returning salon_id, requested_by into v_salon, v_owner;
  if v_salon is null then raise exception 'GRANT_NOT_ACTIVE' using errcode = '22023'; end if;
  insert into private.support_audit (grant_id, salon_id, actor_id, action)
  values (p_grant_id, v_salon, (select auth.uid()), 'entered');
  insert into public.notifications (salon_id, user_id, kind, title, body, payload)
  values (v_salon, v_owner, 'system', 'دعم Menuun',
    'دخل فريق Menuun صالونك بتصريح الدعم الذي منحته.',
    jsonb_build_object('support_grant_id', p_grant_id));
  return jsonb_build_object('salon_id', v_salon);
end;
$f$;

-- Public wrappers ------------------------------------------------------------
do $do$
declare spec text[];
begin
  foreach spec slice 1 in array array[
    array['admin_customers','text'], array['admin_overview',''],
    array['admin_extend_trial','uuid,integer,text'],
    array['admin_freeze_salon','uuid,text'],
    array['admin_unfreeze_salon','uuid'],
    array['admin_delete_salon','uuid,text'],
    array['admin_mark_contacted','uuid,text,text'],
    array['admin_set_customer_note','uuid,text'],
    array['admin_mark_events_read',''],
    array['register_admin_push','text,text,text,text'],
    array['request_support','uuid,text,integer,text,text'],
    array['revoke_support','uuid'],
    array['my_support_status','uuid'],
    array['admin_support_inbox',''],
    array['my_support_salons',''],
    array['support_enter','uuid']
  ] loop
    execute format(
      'create or replace function public.%I(%s) returns jsonb
       language sql security invoker set search_path = ''''
       as $w$ select private.%I(%s) $w$',
      spec[1], spec[2], spec[1],
      case when spec[2] = '' then ''
        else (select string_agg('$' || i, ',')
              from generate_series(1, array_length(string_to_array(spec[2], ','), 1)) i)
        end);
    execute format('revoke all on function public.%I(%s) from public, anon', spec[1], spec[2]);
    execute format('grant execute on function public.%I(%s) to authenticated', spec[1], spec[2]);
    execute format('revoke all on function private.%I(%s) from public, anon', spec[1], spec[2]);
    execute format('grant execute on function private.%I(%s) to authenticated', spec[1], spec[2]);
  end loop;
end $do$;

-- Server-secret alert RPCs: anon may call, secret is the gate.
create or replace function public.claim_admin_alerts(p_server_secret text)
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.claim_admin_alerts($1) $w$;
revoke all on function public.claim_admin_alerts(text) from public;
grant execute on function public.claim_admin_alerts(text) to anon, authenticated;
create or replace function public.complete_admin_alerts(
  p_server_secret text, p_event_ids uuid[], p_channel text)
returns integer language sql security invoker set search_path = ''
as $w$ select private.complete_admin_alerts($1, $2, $3) $w$;
revoke all on function public.complete_admin_alerts(text, uuid[], text) from public;
grant execute on function public.complete_admin_alerts(text, uuid[], text) to anon, authenticated;

commit;
