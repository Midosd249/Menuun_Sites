-- Batch 7 (2026-12-30): booking root-cause fix + Web Push + guarded AI caps.
--
-- ROOT CAUSE of the 2026-12-30 09:16 booking failure (verified live,
-- read-only + rolled-back anon transaction): private.hash_client_ip(text,
-- text) and private.rate_limit_config do NOT exist in the live salon
-- database, although batch 1 defines them. Every public booking from a
-- real browser carries an IP, so private.check_booking_flood raised
-- 42883 before any appointment/rate row could commit; the client fell
-- back to the legacy RPC, hit the same missing function, and showed a
-- generic message. The same missing function also silently disabled
-- AI usage claiming (permanent deterministic fallback) and manage-link
-- failure rate limiting. This migration recreates both objects
-- idempotently and makes every later object self-contained.
--
-- DEPLOY ORDER: apply this migration FIRST (it is backward compatible
-- with batch-5 code: booking simply starts working), then deploy the
-- batch-7 code (Push UI/dispatch, specific error copy, AI availability).
-- VAPID env vars must be set in Vercel before/with the code deploy;
-- without them Push stays honestly disabled and nothing else breaks.
--
-- Push design (zero budget): subscriptions + an outbox live in the
-- private schema, RPC-only. Triggers enqueue booking_created (public
-- web) and client_cancelled (manage link). Reminder-due rows are
-- enqueued lazily by the dispatch claim. The Next.js dispatch route
-- claims queued rows through a lease RPC, sends with VAPID, and reports
-- outcomes back; 404/410 subscriptions are deleted. Payloads are built
-- in app code and never contain client name/phone/service.

begin;

-- ---------------------------------------------------------------------------
-- 1. Root-cause repair: rate-limit salt + IP hashing (batch-1 objects)
-- ---------------------------------------------------------------------------
create table if not exists private.rate_limit_config (
  id boolean primary key default true check (id),
  ip_hash_salt text not null
);
insert into private.rate_limit_config (id, ip_hash_salt)
values (true, gen_random_uuid()::text || gen_random_uuid()::text)
on conflict (id) do nothing;
alter table private.rate_limit_config enable row level security;
revoke all on table private.rate_limit_config from public, anon, authenticated;

create or replace function private.hash_client_ip(p_scope text, p_ip text)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select encode(
    pg_catalog.sha256(convert_to(
      (select c.ip_hash_salt from private.rate_limit_config c where c.id)
      || ':' || p_scope || ':' || p_ip, 'UTF8')),
    'hex');
$function$;
revoke all on function private.hash_client_ip(text, text)
  from public, anon, authenticated;

-- normalize_phone was also missing live once (recreated by hand during
-- batch 3); keep it defined here so a fresh apply is self-contained.
create or replace function private.normalize_phone(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case
    when d ~ '^00966[0-9]{9}$' then substr(d, 3)
    when d ~ '^966[0-9]{9}$' then d
    when d ~ '^0[0-9]{9}$' then '966' || substr(d, 2)
    when d ~ '^5[0-9]{8}$' then '966' || d
    else d
  end
  from (select regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g') as d) normalized;
$function$;
revoke all on function private.normalize_phone(text)
  from public, anon, authenticated;


-- ---------------------------------------------------------------------------
-- 1b. Self-containment (live drift is the root problem): recreate every
-- object this migration depends on, idempotently, exactly as defined by
-- batches 1/4/5. Plus the server-only dispatch secret store.
-- ---------------------------------------------------------------------------
create table if not exists private.booking_rate_events (
  id bigint generated always as identity primary key,
  salon_id uuid not null references public.salons(id) on delete cascade,
  ip_hash text not null,
  created_at timestamptz not null default now()
);
create index if not exists booking_rate_events_salon_ip_time_idx
  on private.booking_rate_events (salon_id, ip_hash, created_at desc);
alter table private.booking_rate_events enable row level security;
revoke all on table private.booking_rate_events from public, anon, authenticated;

create table if not exists private.ai_usage_events (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons(id) on delete cascade,
  provider text,
  outcome text not null default 'claimed'
    check (outcome in ('claimed', 'answered', 'rejected', 'fallback', 'capped')),
  created_at timestamptz not null default now()
);
alter table private.ai_usage_events
  add column if not exists ip_hash text,
  add column if not exists record_token_hash text,
  add column if not exists attempts integer,
  add column if not exists recorded_at timestamptz;
create index if not exists ai_usage_events_salon_time_idx
  on private.ai_usage_events (salon_id, created_at desc);
create index if not exists ai_usage_events_salon_ip_time_idx
  on private.ai_usage_events (salon_id, ip_hash, created_at desc);
alter table private.ai_usage_events enable row level security;
revoke all on table private.ai_usage_events from public, anon, authenticated;

create table if not exists public.salon_client_policies (
  salon_id uuid primary key references public.salons (id) on delete cascade,
  cancel_notice_hours integer not null default 4
    check (cancel_notice_hours between 0 and 168),
  reschedule_notice_hours integer not null default 4
    check (reschedule_notice_hours between 0 and 168),
  reminders_enabled boolean not null default true,
  reminder_offsets_hours integer[] not null default array[24, 2]
    check (pg_catalog.array_length(reminder_offsets_hours, 1) between 1 and 5),
  reminder_template text not null default
    'مرحباً {client_name}، تذكير بموعدك في {salon_name} لخدمة {service} يوم {date} الساعة {time}. لإدارة موعدك (إلغاء أو إعادة جدولة): {manage_link}'
    check (length(reminder_template) between 10 and 1000),
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.salon_client_policies enable row level security;
revoke all on table public.salon_client_policies from public, anon, authenticated;

create or replace function private.current_actor_kind()
returns text language sql stable set search_path = ''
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

create or replace function private.ensure_salon_client_policy(p_salon_id uuid)
returns public.salon_client_policies
language plpgsql security definer set search_path = ''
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

create or replace function private.parse_client_ip(p_value text)
returns text language plpgsql immutable set search_path = ''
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
returns text language plpgsql stable security definer set search_path = ''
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

-- Plan-key helpers (batch 5) so claim_ai_usage never depends on drift.
-- salon_subscriptions itself is batch-5's table; guard for its absence.
do $guard$
begin
  if to_regclass('public.salon_subscriptions') is not null then
    execute $ddl$
      create or replace function private.subscription_effective_plan_key(
        p_subscription public.salon_subscriptions
      )
      returns text language sql stable set search_path = ''
      as $fn$
        select case
          when p_subscription.pending_plan_key is not null
               and p_subscription.pending_from <= now()
            then p_subscription.pending_plan_key
          else p_subscription.plan_key
        end;
      $fn$;
      revoke all on function private.subscription_effective_plan_key(
        public.salon_subscriptions) from public, anon, authenticated;
      create or replace function private.salon_plan_key(p_salon_id uuid)
      returns text language sql stable security definer set search_path = ''
      as $fn$
        select coalesce(
          (select private.subscription_effective_plan_key(ss)
           from public.salon_subscriptions ss
           where ss.salon_id = p_salon_id),
          'small');
      $fn$;
      revoke all on function private.salon_plan_key(uuid)
        from public, anon, authenticated;
    $ddl$;
  else
    execute $ddl$
      create or replace function private.salon_plan_key(p_salon_id uuid)
      returns text language sql stable security definer set search_path = ''
      as $fn$ select 'small'::text; $fn$;
      revoke all on function private.salon_plan_key(uuid)
        from public, anon, authenticated;
    $ddl$;
  end if;
end;
$guard$;

-- Server-only secret store. The coordinator inserts the SHA-256 hash of
-- MENUUN_SERVER_SECRET after applying this migration (SQL snippet kept
-- outside the repo); until then every server-gated RPC refuses, which
-- fails closed. The secret itself never enters the database or repo.
create table if not exists private.server_secrets (
  key text primary key,
  secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
alter table private.server_secrets enable row level security;
revoke all on table private.server_secrets from public, anon, authenticated;

create or replace function private.require_server_secret(p_secret text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_secret is null or length(p_secret) < 32
     or not exists (
       select 1 from private.server_secrets ss
       where ss.key = 'dispatch'
         and ss.secret_hash = encode(
               pg_catalog.sha256(convert_to(p_secret, 'UTF8')), 'hex')
     ) then
    raise exception 'SERVER_SECRET_REQUIRED' using errcode = '42501';
  end if;
end;
$function$;
revoke all on function private.require_server_secret(text)
  from public, anon, authenticated;

-- Push endpoint allowlist (SSRF guard): only known push-service hosts,
-- never IP literals or private/loopback names.
create or replace function private.push_endpoint_allowed(p_endpoint text)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select p_endpoint ~ '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.microsoft\.com)(:[0-9]+)?/'
      or p_endpoint ~ '^https://(fcm\.googleapis\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com)(:[0-9]+)?/';
$function$;
revoke all on function private.push_endpoint_allowed(text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Booking flood limit with an honest retry wait in the error DETAIL
-- ---------------------------------------------------------------------------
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

  -- Same limits as batch 3; the wait is derived from the oldest row in
  -- whichever hourly window is full (pending-count limits have no
  -- clock, so they report a conservative hour).
  select case when count(*) = 0 then null
              else greatest(60, ceil(extract(epoch from (
                     min(window_start) + interval '1 hour' - now())))::integer)
         end
    into v_retry_after
  from (
    select min(a.created_at) as window_start
    from public.appointments a
    where a.salon_id = p_salon_id and a.customer_phone = p_phone
      and a.created_at > now() - interval '1 hour'
    having count(*) >= 5
    union all
    select min(a.created_at)
    from public.appointments a
    where a.salon_id = p_salon_id
      and a.created_at > now() - interval '1 hour'
    having count(*) >= 30
    union all
    select min(e.created_at)
    from private.booking_rate_events e
    where v_ip_hash is not null
      and e.salon_id = p_salon_id and e.ip_hash = v_ip_hash
      and e.created_at > now() - interval '1 hour'
    having count(*) >= 10
  ) windows;

  if v_retry_after is not null
     or (select count(*) from public.appointments a
         where a.salon_id = p_salon_id and a.customer_phone = p_phone
           and a.status = 'pending' and a.starts_at > now()) >= 3
     or (select count(*) from public.appointments a
         where a.salon_id = p_salon_id and a.status = 'pending') >= 60 then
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
revoke all on function private.check_booking_flood(uuid, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Push subscriptions + outbox (private, RPC-only)
-- ---------------------------------------------------------------------------
create table if not exists private.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons(id) on delete cascade,
  user_id uuid not null,
  role text not null check (role in ('owner', 'manager', 'receptionist', 'specialist')),
  endpoint text not null unique check (endpoint like 'https://%' and length(endpoint) <= 1024),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]+$'),
  auth_secret text not null check (auth_secret ~ '^[A-Za-z0-9_-]+$'),
  device_label text check (device_label is null or length(device_label) <= 120),
  locale text not null default 'ar' check (locale in ('ar', 'en')),
  is_active boolean not null default true,
  failure_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists push_subscriptions_salon_active_idx
  on private.push_subscriptions (salon_id, is_active);
alter table private.push_subscriptions enable row level security;
revoke all on table private.push_subscriptions from public, anon, authenticated;

create table if not exists private.push_outbox (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons(id) on delete cascade,
  kind text not null check (kind in
    ('booking_created', 'client_cancelled', 'reminder_due', 'test')),
  appointment_id uuid references public.appointments(id) on delete cascade,
  target_user_id uuid,
  dedupe_key text not null unique,
  status text not null default 'queued'
    check (status in ('queued', 'claimed', 'sent', 'failed', 'expired')),
  attempts integer not null default 0,
  claimed_at timestamptz,
  claim_token uuid,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists push_outbox_claim_idx
  on private.push_outbox (status, created_at);
alter table private.push_outbox enable row level security;
revoke all on table private.push_outbox from public, anon, authenticated;
alter table private.push_outbox
  add column if not exists target_user_id uuid;

-- Which subscriptions a claim actually handed out, and which already
-- received the row. complete_push_outbox may only touch these, and a
-- re-claim never resends to a device that already got the notification.
create table if not exists private.push_claim_subscriptions (
  claim_token uuid not null,
  outbox_id uuid not null references private.push_outbox(id) on delete cascade,
  subscription_id uuid not null,
  delivered boolean not null default false,
  primary key (claim_token, outbox_id, subscription_id)
);
alter table private.push_claim_subscriptions enable row level security;
revoke all on table private.push_claim_subscriptions
  from public, anon, authenticated;

-- Enqueue on the two client-driven events. Manual studio bookings do
-- not push (the person creating them is already looking at the studio).
create or replace function private.enqueue_push_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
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

-- Register/refresh this device for the caller's salon membership.
-- Re-registering the same endpoint moves it to the current member and
-- reactivates it; a device holds at most one row.
create or replace function private.register_push_subscription(
  p_salon_id uuid,
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_device_label text default null,
  p_locale text default 'ar'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_id uuid;
begin
  v_role := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  -- SSRF/poison guard: known push hosts only; p256dh must be a 65-byte
  -- uncompressed P-256 point (87 base64url chars starting 'B'), auth a
  -- 16..64-byte secret (22..86 chars).
  if p_endpoint is null or length(p_endpoint) > 1024
     or not private.push_endpoint_allowed(p_endpoint)
     or p_p256dh is null or p_p256dh !~ '^B[A-Za-z0-9_-]{86}$'
     or p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{22,86}$' then
    raise exception 'INVALID_PUSH_SUBSCRIPTION' using errcode = '22023';
  end if;
  -- An endpoint belongs to its device owner: another member cannot
  -- hijack/transfer it by re-registering it with their own keys.
  if exists (
    select 1 from private.push_subscriptions ps
    where ps.endpoint = p_endpoint
      and ps.user_id <> (select auth.uid())
  ) then
    raise exception 'PUSH_ENDPOINT_IN_USE' using errcode = '22023';
  end if;
  if (select count(*) from private.push_subscriptions ps
      where ps.user_id = (select auth.uid())
        and ps.endpoint <> p_endpoint) >= 10 then
    raise exception 'PUSH_DEVICE_LIMIT_REACHED' using errcode = '22023';
  end if;
  insert into private.push_subscriptions
    (salon_id, user_id, role, endpoint, p256dh, auth_secret,
     device_label, locale, is_active, failure_count, last_seen_at, updated_at)
  values
    (p_salon_id, (select auth.uid()), v_role, p_endpoint, p_p256dh, p_auth,
     nullif(left(trim(coalesce(p_device_label, '')), 120), ''),
     case when p_locale = 'en' then 'en' else 'ar' end,
     true, 0, now(), now())
  on conflict (endpoint) do update set
    salon_id = excluded.salon_id,
    user_id = excluded.user_id,
    role = excluded.role,
    p256dh = excluded.p256dh,
    auth_secret = excluded.auth_secret,
    device_label = excluded.device_label,
    locale = excluded.locale,
    is_active = true,
    failure_count = 0,
    last_seen_at = now(),
    updated_at = now()
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'is_active', true);
end;
$function$;

create or replace function public.register_push_subscription(
  p_salon_id uuid, p_endpoint text, p_p256dh text, p_auth text,
  p_device_label text default null, p_locale text default 'ar'
)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.register_push_subscription(
    p_salon_id, p_endpoint, p_p256dh, p_auth, p_device_label, p_locale);
$wrapper$;
revoke all on function private.register_push_subscription(uuid, text, text, text, text, text)
  from public, anon;
grant execute on function private.register_push_subscription(uuid, text, text, text, text, text)
  to authenticated;
revoke all on function public.register_push_subscription(uuid, text, text, text, text, text)
  from public, anon;
grant execute on function public.register_push_subscription(uuid, text, text, text, text, text)
  to authenticated;

-- The caller's own devices for one salon (endpoint host only, never keys).
create or replace function private.list_my_push_subscriptions(
  p_salon_id uuid, p_endpoint text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', ps.id,
      'device_label', ps.device_label,
      'locale', ps.locale,
      'is_active', ps.is_active,
      'created_at', ps.created_at,
      'last_seen_at', ps.last_seen_at,
      'endpoint_host', split_part(split_part(ps.endpoint, '/', 3), ':', 1),
      'is_this_device', p_endpoint is not null and ps.endpoint = p_endpoint
    ) order by ps.created_at)
    from private.push_subscriptions ps
    where ps.salon_id = p_salon_id
      and ps.user_id = (select auth.uid())
  ), '[]'::jsonb);
end;
$function$;
create or replace function public.list_my_push_subscriptions(
  p_salon_id uuid, p_endpoint text default null)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.list_my_push_subscriptions(p_salon_id, p_endpoint);
$wrapper$;
revoke all on function private.list_my_push_subscriptions(uuid, text) from public, anon;
grant execute on function private.list_my_push_subscriptions(uuid, text) to authenticated;
revoke all on function public.list_my_push_subscriptions(uuid, text) from public, anon;
grant execute on function public.list_my_push_subscriptions(uuid, text) to authenticated;

create or replace function private.set_push_subscription_active(
  p_subscription_id uuid,
  p_is_active boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_updated integer;
begin
  update private.push_subscriptions ps
  set is_active = coalesce(p_is_active, false), updated_at = now()
  where ps.id = p_subscription_id
    and ps.user_id = (select auth.uid());
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$function$;
create or replace function public.set_push_subscription_active(
  p_subscription_id uuid, p_is_active boolean
)
returns boolean language sql security invoker set search_path = ''
as $wrapper$
  select private.set_push_subscription_active(p_subscription_id, p_is_active);
$wrapper$;
revoke all on function private.set_push_subscription_active(uuid, boolean) from public, anon;
grant execute on function private.set_push_subscription_active(uuid, boolean) to authenticated;
revoke all on function public.set_push_subscription_active(uuid, boolean) from public, anon;
grant execute on function public.set_push_subscription_active(uuid, boolean) to authenticated;

create or replace function private.delete_push_subscription(p_subscription_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_deleted integer;
begin
  delete from private.push_subscriptions ps
  where ps.id = p_subscription_id
    and ps.user_id = (select auth.uid());
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$function$;
create or replace function public.delete_push_subscription(p_subscription_id uuid)
returns boolean language sql security invoker set search_path = ''
as $wrapper$
  select private.delete_push_subscription(p_subscription_id);
$wrapper$;
revoke all on function private.delete_push_subscription(uuid) from public, anon;
grant execute on function private.delete_push_subscription(uuid) to authenticated;
revoke all on function public.delete_push_subscription(uuid) from public, anon;
grant execute on function public.delete_push_subscription(uuid) to authenticated;

-- Test push to the caller's own active devices in one salon.
create or replace function private.enqueue_test_push(p_salon_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_id uuid;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  if not exists (
    select 1 from private.push_subscriptions ps
    where ps.salon_id = p_salon_id
      and ps.user_id = (select auth.uid()) and ps.is_active
  ) then
    raise exception 'PUSH_NOT_SUBSCRIBED' using errcode = '22023';
  end if;
  if (select count(*) from private.push_outbox o
      where o.kind = 'test'
        and o.target_user_id = (select auth.uid())
        and o.created_at > now() - interval '1 hour') >= 5 then
    raise exception 'PUSH_TEST_RATE_LIMITED' using errcode = '54000';
  end if;
  insert into private.push_outbox (salon_id, kind, target_user_id, dedupe_key)
  values (p_salon_id, 'test', (select auth.uid()),
          'test:' || (select auth.uid())::text || ':' ||
          gen_random_uuid()::text)
  returning id into v_id;
  return jsonb_build_object('outbox_id', v_id);
end;
$function$;
create or replace function public.enqueue_test_push(p_salon_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.enqueue_test_push(p_salon_id);
$wrapper$;
revoke all on function private.enqueue_test_push(uuid) from public, anon;
grant execute on function private.enqueue_test_push(uuid) to authenticated;
revoke all on function public.enqueue_test_push(uuid) from public, anon;
grant execute on function public.enqueue_test_push(uuid) to authenticated;

-- Reminder-due enqueue (internal): one row per salon per hour at most,
-- only when a due unsent reminder actually exists under salon policy.
create or replace function private.enqueue_due_reminder_push(p_salon_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_policy public.salon_client_policies%rowtype;
begin
  v_policy := private.ensure_salon_client_policy(p_salon_id);
  if not v_policy.reminders_enabled then
    return;
  end if;
  -- One row per (appointment, offset): a second due reminder is never
  -- swallowed by an hourly dedupe key.
  insert into private.push_outbox (salon_id, kind, appointment_id, dedupe_key)
  select p_salon_id, 'reminder_due', a.id,
         'reminder_due:' || a.id::text || ':' || candidate.offset_hours::text
  from public.appointments a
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
  on conflict (dedupe_key) do nothing;
end;
$function$;
revoke all on function private.enqueue_due_reminder_push(uuid)
  from public, anon, authenticated;

-- Claim queued rows for dispatch. SERVER-ONLY: the caller must present
-- MENUUN_SERVER_SECRET (verified against its stored hash). Anon/authenticated
-- PostgREST callers without the secret get 42501 and learn nothing — no
-- endpoints, no keys, no burning attempts. The booker's/canceller's
-- browser only pings our Next.js route; the route holds the secret.
create or replace function private.claim_push_outbox(
  p_salon_slug text,
  p_server_secret text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_salon public.salons%rowtype;
  v_token uuid := gen_random_uuid();
  v_rows jsonb;
begin
  perform private.require_server_secret(p_server_secret);
  select * into v_salon from public.salons s
  where s.slug = lower(trim(coalesce(p_salon_slug, '')))
    and s.is_active;
  if not found then
    return jsonb_build_object('claim_token', null, 'rows', '[]'::jsonb);
  end if;

  perform private.enqueue_due_reminder_push(v_salon.id);

  update private.push_outbox o
  set status = 'expired'
  where o.salon_id = v_salon.id
    and o.status in ('queued', 'claimed')
    and o.created_at < now() - interval '2 days';

  with claimed as (
    update private.push_outbox o
    set status = 'claimed', claimed_at = now(), claim_token = v_token,
        attempts = o.attempts + 1
    where o.id in (
      select q.id from private.push_outbox q
      where q.salon_id = v_salon.id
        and (q.status = 'queued'
             or (q.status = 'claimed'
                 and q.claimed_at < now() - interval '2 minutes'))
        and q.attempts < 5
      order by q.created_at
      limit 20
      for update skip locked
    )
    returning o.id, o.kind, o.appointment_id, o.target_user_id
  ),
  recipients as (
    select c.id as outbox_id, ps.id as subscription_id,
           ps.endpoint, ps.p256dh, ps.auth_secret, ps.locale
    from claimed c
    join private.push_subscriptions ps
      on ps.salon_id = v_salon.id and ps.is_active
     and private.push_endpoint_allowed(ps.endpoint)
    join public.salon_members sm
      on sm.salon_id = ps.salon_id and sm.user_id = ps.user_id
     and sm.is_active
    where case
      when c.kind = 'test' then ps.user_id = c.target_user_id
      when sm.role in ('owner', 'manager', 'receptionist') then true
      when sm.role = 'specialist' and c.appointment_id is not null then exists (
        select 1 from public.appointments a
        where a.id = c.appointment_id and a.barber_id = sm.barber_id)
      else false
    end
    -- Never resend to a device that already received this row.
    and not exists (
      select 1 from private.push_claim_subscriptions delivered
      where delivered.outbox_id = c.id
        and delivered.subscription_id = ps.id
        and delivered.delivered)
  ),
  recorded as (
    insert into private.push_claim_subscriptions
      (claim_token, outbox_id, subscription_id)
    select v_token, r.outbox_id, r.subscription_id from recipients r
    on conflict do nothing
    returning outbox_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'outbox_id', c.id,
    'kind', c.kind,
    'salon_name_ar', v_salon.name_ar,
    'salon_name_en', v_salon.name_en,
    'subscriptions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.subscription_id, 'endpoint', r.endpoint,
        'p256dh', r.p256dh, 'auth', r.auth_secret, 'locale', r.locale))
      from recipients r where r.outbox_id = c.id
    ), '[]'::jsonb)
  )), '[]'::jsonb)
  into v_rows
  from claimed c;

  return jsonb_build_object('claim_token', v_token, 'rows', v_rows);
end;
$function$;
drop function if exists public.claim_push_outbox(text);
drop function if exists private.claim_push_outbox(text);
create or replace function public.claim_push_outbox(
  p_salon_slug text, p_server_secret text)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.claim_push_outbox(p_salon_slug, p_server_secret);
$wrapper$;
revoke all on function private.claim_push_outbox(text, text) from public;
grant execute on function private.claim_push_outbox(text, text)
  to anon, authenticated;
revoke all on function public.claim_push_outbox(text, text) from public;
grant execute on function public.claim_push_outbox(text, text)
  to anon, authenticated;

-- Report dispatch outcomes. SERVER-ONLY (secret), scoped strictly to
-- subscriptions this claim handed out, bounded result sizes, and safe
-- uuid parsing (malformed ids are skipped, never cast-crash). A row
-- completes only when every recipient is delivered or gone; partial
-- progress requeues without burning an attempt and without resending
-- to delivered devices.
create or replace function private.complete_push_outbox(
  p_claim_token uuid,
  p_results jsonb,
  p_server_secret text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_done integer := 0;
  v_row jsonb;
  v_sub jsonb;
  v_outbox_id uuid;
  v_sub_id uuid;
  v_uuid_re constant text :=
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  perform private.require_server_secret(p_server_secret);
  if p_claim_token is null or p_results is null
     or jsonb_typeof(p_results) <> 'array'
     or jsonb_array_length(p_results) > 20 then
    return 0;
  end if;
  for v_row in select * from jsonb_array_elements(p_results) loop
    if (v_row ->> 'outbox_id') is null
       or (v_row ->> 'outbox_id') !~ v_uuid_re then
      continue;
    end if;
    v_outbox_id := (v_row ->> 'outbox_id')::uuid;
    if jsonb_typeof(coalesce(v_row -> 'subscriptions', '[]'::jsonb)) <> 'array'
       or jsonb_array_length(coalesce(v_row -> 'subscriptions', '[]'::jsonb)) > 50 then
      continue;
    end if;
    for v_sub in
      select * from jsonb_array_elements(
        coalesce(v_row -> 'subscriptions', '[]'::jsonb))
    loop
      if (v_sub ->> 'id') is null or (v_sub ->> 'id') !~ v_uuid_re then
        continue;
      end if;
      v_sub_id := (v_sub ->> 'id')::uuid;
      -- Only subscriptions this claim handed out may be touched.
      if not exists (
        select 1 from private.push_claim_subscriptions pcs
        where pcs.claim_token = p_claim_token
          and pcs.outbox_id = v_outbox_id
          and pcs.subscription_id = v_sub_id
      ) then
        continue;
      end if;
      if (v_sub ->> 'gone')::boolean then
        update private.push_claim_subscriptions pcs set delivered = true
        where pcs.claim_token = p_claim_token
          and pcs.outbox_id = v_outbox_id
          and pcs.subscription_id = v_sub_id;
        delete from private.push_subscriptions ps where ps.id = v_sub_id;
      elsif (v_sub ->> 'ok')::boolean then
        update private.push_claim_subscriptions pcs set delivered = true
        where pcs.claim_token = p_claim_token
          and pcs.outbox_id = v_outbox_id
          and pcs.subscription_id = v_sub_id;
        update private.push_subscriptions ps
        set failure_count = 0, last_seen_at = now(), updated_at = now()
        where ps.id = v_sub_id;
      else
        update private.push_subscriptions ps
        set failure_count = ps.failure_count + 1,
            is_active = ps.failure_count + 1 < 5,
            updated_at = now()
        where ps.id = v_sub_id;
      end if;
    end loop;
    -- Complete only when no claimed recipient remains undelivered;
    -- otherwise requeue, refunding the attempt when progress was made.
    update private.push_outbox o
    set status = case
          when not exists (
            select 1 from private.push_claim_subscriptions pcs
            where pcs.outbox_id = o.id and not pcs.delivered
              and exists (select 1 from private.push_subscriptions ps
                          where ps.id = pcs.subscription_id and ps.is_active)
          ) then 'sent' else 'queued' end,
        sent_at = case
          when not exists (
            select 1 from private.push_claim_subscriptions pcs
            where pcs.outbox_id = o.id and not pcs.delivered
              and exists (select 1 from private.push_subscriptions ps
                          where ps.id = pcs.subscription_id and ps.is_active)
          ) then now() end,
        attempts = case
          when exists (
            select 1 from private.push_claim_subscriptions pcs
            where pcs.claim_token = p_claim_token
              and pcs.outbox_id = o.id and pcs.delivered)
          then greatest(0, o.attempts - 1) else o.attempts end,
        claim_token = null, claimed_at = null
    where o.id = v_outbox_id
      and o.claim_token = p_claim_token
      and o.status = 'claimed';
    if found then
      v_done := v_done + 1;
    end if;
  end loop;
  update private.push_outbox o
  set status = 'failed', claim_token = null, claimed_at = null
  where o.claim_token = p_claim_token
    and o.status = 'claimed' and o.attempts >= 5;
  return v_done;
end;
$function$;
drop function if exists public.complete_push_outbox(uuid, jsonb);
drop function if exists private.complete_push_outbox(uuid, jsonb);
create or replace function public.complete_push_outbox(
  p_claim_token uuid, p_results jsonb, p_server_secret text)
returns integer language sql security invoker set search_path = ''
as $wrapper$
  select private.complete_push_outbox(p_claim_token, p_results, p_server_secret);
$wrapper$;
revoke all on function private.complete_push_outbox(uuid, jsonb, text) from public;
grant execute on function private.complete_push_outbox(uuid, jsonb, text)
  to anon, authenticated;
revoke all on function public.complete_push_outbox(uuid, jsonb, text) from public;
grant execute on function public.complete_push_outbox(uuid, jsonb, text)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. AI usage caps per plan (claim replaces batch-1 fixed caps)
--    solo 20/h 100/day · small 60/h 300/day · growth 120/h 900/day
--    Per-IP cap stays 20/h. Usage rows never store message content.
-- ---------------------------------------------------------------------------
drop function if exists public.claim_ai_usage(text);
drop function if exists private.claim_ai_usage(text);
create or replace function private.claim_ai_usage(
  p_salon_slug text, p_server_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_salon_id uuid;
  v_id uuid;
  v_token uuid := gen_random_uuid();
  v_ip text := private.request_client_ip();
  v_ip_hash text;
  v_plan text;
  v_hour_cap integer;
  v_day_cap integer;
begin
  perform private.require_server_secret(p_server_secret);
  select s.id into v_salon_id
  from public.salons s
  where s.slug = lower(trim(coalesce(p_salon_slug, '')))
    and s.is_active and s.is_published;
  if v_salon_id is null then
    return null;
  end if;

  if v_ip is not null then
    v_ip_hash := private.hash_client_ip('ai:' || v_salon_id::text, v_ip);
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'menuun:ai:salon:' || v_salon_id::text, 0));
  if v_ip_hash is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('menuun:ai:ip:' || v_ip_hash, 0));
  end if;

  delete from private.ai_usage_events e
  where e.salon_id = v_salon_id and e.created_at < now() - interval '31 days';

  v_plan := private.salon_plan_key(v_salon_id);
  select case v_plan when 'solo' then 20 when 'growth' then 120 else 60 end,
         case v_plan when 'solo' then 100 when 'growth' then 900 else 300 end
    into v_hour_cap, v_day_cap;

  if (select count(*) from private.ai_usage_events e
      where e.salon_id = v_salon_id and e.outcome <> 'capped'
        and e.created_at > now() - interval '1 hour') >= v_hour_cap
     or (select count(*) from private.ai_usage_events e
         where e.salon_id = v_salon_id and e.outcome <> 'capped'
           and e.created_at > now() - interval '1 day') >= v_day_cap
     or (v_ip_hash is not null and (select count(*) from private.ai_usage_events e
         where e.salon_id = v_salon_id and e.ip_hash = v_ip_hash
           and e.outcome <> 'capped'
           and e.created_at > now() - interval '1 hour') >= 20) then
    return null;
  end if;

  insert into private.ai_usage_events (salon_id, ip_hash, record_token_hash)
  values (
    v_salon_id, v_ip_hash,
    encode(pg_catalog.sha256(convert_to(v_token::text, 'UTF8')), 'hex'))
  returning id into v_id;
  return jsonb_build_object(
    'usage_id', v_id, 'record_token', v_token, 'plan_key', v_plan);
end;
$function$;
create or replace function public.claim_ai_usage(
  p_salon_slug text, p_server_secret text)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.claim_ai_usage(p_salon_slug, p_server_secret);
$wrapper$;
revoke all on function private.claim_ai_usage(text, text) from public;
grant execute on function private.claim_ai_usage(text, text)
  to anon, authenticated;
revoke all on function public.claim_ai_usage(text, text) from public;
grant execute on function public.claim_ai_usage(text, text)
  to anon, authenticated;

-- record_ai_usage recreated (batch-1 body) behind the same server
-- secret, so usage outcomes cannot be forged or probed by anon callers.
drop function if exists public.record_ai_usage(uuid, uuid, text, text, integer);
drop function if exists private.record_ai_usage(uuid, uuid, text, text, integer);
create or replace function private.record_ai_usage(
  p_usage_id uuid,
  p_record_token uuid,
  p_provider text,
  p_outcome text,
  p_attempts integer default 1,
  p_server_secret text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_updated integer;
begin
  perform private.require_server_secret(p_server_secret);
  if p_outcome not in ('answered', 'rejected', 'fallback') then
    raise exception 'INVALID_AI_OUTCOME' using errcode = '22023';
  end if;
  if p_usage_id is null or p_record_token is null then
    return false;
  end if;
  update private.ai_usage_events e
  set provider = left(coalesce(p_provider, 'none'), 40),
      outcome = p_outcome,
      attempts = least(greatest(coalesce(p_attempts, 1), 1), 20),
      recorded_at = now()
  where e.id = p_usage_id
    and e.outcome = 'claimed'
    and e.record_token_hash = encode(
          pg_catalog.sha256(convert_to(p_record_token::text, 'UTF8')), 'hex')
    and e.created_at > now() - interval '1 hour';
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$function$;
create or replace function public.record_ai_usage(
  p_usage_id uuid, p_record_token uuid, p_provider text,
  p_outcome text, p_attempts integer default 1,
  p_server_secret text default null)
returns boolean language sql security invoker set search_path = ''
as $wrapper$
  select private.record_ai_usage(
    p_usage_id, p_record_token, p_provider, p_outcome, p_attempts,
    p_server_secret);
$wrapper$;
revoke all on function private.record_ai_usage(uuid, uuid, text, text, integer, text)
  from public;
grant execute on function private.record_ai_usage(uuid, uuid, text, text, integer, text)
  to anon, authenticated;
revoke all on function public.record_ai_usage(uuid, uuid, text, text, integer, text)
  from public;
grant execute on function public.record_ai_usage(uuid, uuid, text, text, integer, text)
  to anon, authenticated;

commit;
