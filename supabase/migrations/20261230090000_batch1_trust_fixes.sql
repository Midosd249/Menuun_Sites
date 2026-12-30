-- Menuun Sites / Batch 1 — trust fixes (2026-12-30)
-- Apply ONLY to the salons Supabase project ref kphypflbkbcvgcaupxxm.
-- Verify the project ref in the dashboard URL before running. Never apply
-- this to any other project (in particular not the restaurants project).
--
-- Contents:
--  1. Self-service publish with readiness + media-consent gate, and unpublish.
--  2. Owner protection in salon_members (a manager can no longer promote
--     themselves to owner, demote or delete the owner via the API).
--  3. Reserved slugs + per-account salon limit in create_salon_with_owner.
--  4. Public booking flood limits (IP / phone / salon) and automatic expiry
--     of stale pending requests (lazy, serverless-friendly: expiry runs
--     inside the slots and booking RPCs, no cron required).
--  5. Media consent record + private media buckets: signed URLs only while
--     the salon is published, so unpublishing revokes media access.
--  6. AI assistant per-salon usage cap + usage measurement (no content).
--
-- Deploy order (do not reorder): 1) apply this migration, 2) attach
-- salon.menuun.com in Vercel + DNS, 3) deploy the batch-1 code. The code
-- fails closed if it runs before the migration (publish refuses with an
-- honest message, AI serves the deterministic fallback, media signing is
-- denied), and canonical/OG/QR URLs point at salon.menuun.com, so they are
-- dead links until the domain is attached. Do not deploy the code before
-- the domain is attached.
-- This migration is re-runnable: policies/triggers are dropped if they exist
-- and functions use create-or-replace (with explicit drops where a return
-- type changed).

begin;

-- ---------------------------------------------------------------------------
-- 1. Media consent columns + unpublish revision kind
-- ---------------------------------------------------------------------------
alter table public.salons
  add column if not exists media_consent_at timestamptz,
  add column if not exists media_consent_by uuid references auth.users(id) on delete set null;

-- Consent columns must not leak through the table-wide select grant:
-- anon sees neither consent column, authenticated sees only the timestamp
-- (never who consented). Column list = every salons column except
-- media_consent_at/media_consent_by (anon) and media_consent_by
-- (authenticated). Keep in sync when adding salons columns.
revoke select on public.salons from anon, authenticated;
grant select (
  id, slug, name_ar, name_en, tagline_ar, tagline_en, description_ar,
  description_en, logo_url, phone, whatsapp, address_ar, address_en, city,
  country_code, timezone, currency_code, primary_color, accent_color,
  is_active, is_published, created_by, created_at, updated_at, template_key,
  hero_mode, instagram_url, tiktok_url, snapchat_url, facebook_url,
  google_maps_url, website_url
) on public.salons to anon;
grant select (
  id, slug, name_ar, name_en, tagline_ar, tagline_en, description_ar,
  description_en, logo_url, phone, whatsapp, address_ar, address_en, city,
  country_code, timezone, currency_code, primary_color, accent_color,
  is_active, is_published, created_by, created_at, updated_at, template_key,
  hero_mode, instagram_url, tiktok_url, snapchat_url, facebook_url,
  google_maps_url, website_url, media_consent_at
) on public.salons to authenticated;

alter table public.site_revisions
  drop constraint if exists site_revisions_revision_kind_check;
alter table public.site_revisions
  add constraint site_revisions_revision_kind_check
  check (revision_kind in ('publish', 'restore', 'unpublish'));

-- ---------------------------------------------------------------------------
-- 2. Owner helper + salon_members protection
-- ---------------------------------------------------------------------------
create or replace function private.is_salon_owner(p_salon_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select (select auth.uid()) is not null and exists (
    select 1 from public.salon_members sm
    where sm.salon_id = p_salon_id
      and sm.user_id = (select auth.uid())
      and sm.is_active
      and sm.role = 'owner'
  );
$function$;

revoke all on function private.is_salon_owner(uuid) from public, anon;
grant execute on function private.is_salon_owner(uuid) to authenticated;

-- Only the owner manages membership, and never the owner row itself.
-- Ownership transfer, if ever needed, must be a dedicated audited RPC.
drop policy if exists salon_members_insert_manager on public.salon_members;
drop policy if exists salon_members_insert_owner on public.salon_members;
create policy salon_members_insert_owner on public.salon_members
  for insert to authenticated
  with check (private.is_salon_owner(salon_id) and role <> 'owner');

drop policy if exists salon_members_update_manager on public.salon_members;
drop policy if exists salon_members_update_owner on public.salon_members;
create policy salon_members_update_owner on public.salon_members
  for update to authenticated
  using (private.is_salon_owner(salon_id) and role <> 'owner')
  with check (private.is_salon_owner(salon_id) and role <> 'owner');

drop policy if exists salon_members_delete_manager on public.salon_members;
drop policy if exists salon_members_delete_owner on public.salon_members;
create policy salon_members_delete_owner on public.salon_members
  for delete to authenticated
  using (private.is_salon_owner(salon_id) and role <> 'owner');

-- Defence in depth below RLS: identity fields are immutable and an owner row
-- can never be changed or joined by a second owner through any API path.
-- create_salon_with_owner (security definer) inserts the first owner, which
-- this trigger explicitly allows because no owner exists yet.
create or replace function private.guard_salon_member_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    if old.role = 'owner' then
      raise exception 'OWNER_PROTECTED' using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if new.role = 'owner' and exists (
      select 1 from public.salon_members sm
      where sm.salon_id = new.salon_id and sm.role = 'owner'
    ) then
      raise exception 'OWNER_PROTECTED' using errcode = '42501';
    end if;
    return new;
  end if;

  if old.role = 'owner' or new.role = 'owner'
     or new.salon_id is distinct from old.salon_id
     or new.user_id is distinct from old.user_id then
    raise exception 'OWNER_PROTECTED' using errcode = '42501';
  end if;
  return new;
end;
$function$;

revoke all on function private.guard_salon_member_write() from public, anon, authenticated;

drop trigger if exists salon_members_guard_write on public.salon_members;
create trigger salon_members_guard_write
  before insert or update or delete on public.salon_members
  for each row execute function private.guard_salon_member_write();

-- ---------------------------------------------------------------------------
-- 3. Reserved slugs + salon limit at creation
-- ---------------------------------------------------------------------------
create or replace function private.create_salon_with_owner(
  p_slug text,
  p_name_ar text,
  p_name_en text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_salon_id uuid;
  v_slug text := lower(trim(p_slug));
begin
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED' using errcode = '28000';
  end if;
  if v_slug is null or v_slug !~ '^[a-z0-9][a-z0-9-]{0,62}$' then
    raise exception 'INVALID_SALON_SLUG' using errcode = '22023';
  end if;
  -- Keep in sync with lib/reserved-slugs.mjs (a test checks every entry).
  if v_slug in (
    'admin', 'api', 'app', 'assets', 'atelier', 'auth', 'billing', 'blog',
    'book', 'booking', 'contact', 'dashboard', 'forgot-password', 'help',
    'login', 'menuun', 'oasis', 'owner', 'platform-admin', 'pricing',
    'privacy', 'public', 'register', 'reset-password', 'rose', 's', 'salon',
    'salons', 'settings', 'signup', 'site', 'static', 'support', 'templates',
    'terms', 'www'
  ) then
    raise exception 'RESERVED_SALON_SLUG' using errcode = '22023';
  end if;
  if p_name_ar is null or length(trim(p_name_ar)) not between 2 and 120 then
    raise exception 'INVALID_SALON_NAME' using errcode = '22023';
  end if;
  -- Serialize per account so concurrent creations cannot both pass the
  -- count-then-insert limit check.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('menuun:salon-limit:' || v_user_id::text, 0));
  -- MAX_SALONS_PER_ACCOUNT = 3 (lib/reserved-slugs.mjs).
  if (select count(*) from public.salon_members sm
      where sm.user_id = v_user_id and sm.role = 'owner' and sm.is_active) >= 3 then
    raise exception 'SALON_LIMIT_REACHED' using errcode = '22023';
  end if;

  insert into public.salons (slug, name_ar, name_en, created_by)
  values (v_slug, trim(p_name_ar), coalesce(trim(p_name_en), ''), v_user_id)
  returning id into v_salon_id;

  insert into public.salon_members (salon_id, user_id, role)
  values (v_salon_id, v_user_id, 'owner');

  insert into public.site_settings (salon_id)
  values (v_salon_id);

  return v_salon_id;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 4. Publish (readiness + consent) and unpublish
-- ---------------------------------------------------------------------------
drop function if exists public.publish_salon_site(uuid);
drop function if exists private.publish_salon_site(uuid);

create or replace function private.publish_salon_site(
  p_salon_id uuid,
  p_media_consent boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_revision_id uuid;
  v_draft jsonb;
  v_salon public.salons%rowtype;
  v_blockers text[] := '{}';
  v_has_media boolean;
begin
  if (select auth.uid()) is null or not private.is_salon_manager(p_salon_id) then
    raise exception 'SALON_MANAGER_REQUIRED' using errcode = '42501';
  end if;

  select * into v_salon from public.salons s where s.id = p_salon_id for update;
  if not found then
    raise exception 'SALON_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Readiness mirrors lib/publish-readiness.mjs exactly: active salon,
  -- valid non-reserved slug, name, active service/team, a day whose
  -- closes_at is after opens_at.
  if not v_salon.is_active then
    v_blockers := array_append(v_blockers, 'inactive');
  end if;
  if v_salon.slug !~ '^[a-z0-9][a-z0-9-]{0,62}$' or v_salon.slug in (
    'admin', 'api', 'app', 'assets', 'atelier', 'auth', 'billing', 'blog',
    'book', 'booking', 'contact', 'dashboard', 'forgot-password', 'help',
    'login', 'menuun', 'oasis', 'owner', 'platform-admin', 'pricing',
    'privacy', 'public', 'register', 'reset-password', 'rose', 's', 'salon',
    'salons', 'settings', 'signup', 'site', 'static', 'support', 'templates',
    'terms', 'www'
  ) then
    v_blockers := array_append(v_blockers, 'slug');
  end if;
  if length(trim(coalesce(v_salon.name_ar, ''))) < 2 then
    v_blockers := array_append(v_blockers, 'name');
  end if;
  if not exists (select 1 from public.services s where s.salon_id = p_salon_id and s.is_active) then
    v_blockers := array_append(v_blockers, 'service');
  end if;
  if not exists (select 1 from public.barbers b where b.salon_id = p_salon_id and b.is_active) then
    v_blockers := array_append(v_blockers, 'team');
  end if;
  if not exists (
    select 1 from public.business_hours h
    where h.salon_id = p_salon_id and not h.is_closed
      and h.opens_at is not null and h.closes_at is not null
      and h.closes_at > h.opens_at
  ) then
    v_blockers := array_append(v_blockers, 'hours');
  end if;
  if array_length(v_blockers, 1) is not null then
    raise exception 'PUBLISH_NOT_READY:%', array_to_string(v_blockers, ',')
      using errcode = '22023';
  end if;

  -- Explicit consent before any photo/video becomes public.
  select exists (
    select 1 from public.media_assets m
    where m.salon_id = p_salon_id and m.is_active and m.is_public
  ) or v_salon.logo_url is not null
    or exists (select 1 from public.services s where s.salon_id = p_salon_id and s.image_url is not null)
    or exists (select 1 from public.barbers b where b.salon_id = p_salon_id and b.image_url is not null)
  into v_has_media;

  -- Only the owner may grant media consent; a manager may publish only
  -- when the owner's consent is already on record.
  if coalesce(p_media_consent, false) and not private.is_salon_owner(p_salon_id) then
    raise exception 'MEDIA_CONSENT_OWNER_REQUIRED' using errcode = '42501';
  end if;
  if v_has_media and not coalesce(p_media_consent, false)
     and v_salon.media_consent_at is null then
    raise exception 'MEDIA_CONSENT_REQUIRED' using errcode = '22023';
  end if;

  select ss.draft_content into v_draft
  from public.site_settings ss
  where ss.salon_id = p_salon_id
  for update;

  if v_draft is null then
    raise exception 'SITE_SETTINGS_NOT_FOUND' using errcode = 'P0002';
  end if;

  insert into public.site_revisions (salon_id, created_by, revision_kind, content_snapshot)
  select p_salon_id, (select auth.uid()), 'publish', ss.published_content
  from public.site_settings ss
  where ss.salon_id = p_salon_id
  returning id into v_revision_id;

  update public.site_settings
  set published_content = v_draft, updated_at = now()
  where salon_id = p_salon_id;

  update public.salons
  set is_published = true,
      media_consent_at = case when coalesce(p_media_consent, false)
                              then now() else media_consent_at end,
      media_consent_by = case when coalesce(p_media_consent, false)
                              then (select auth.uid()) else media_consent_by end,
      updated_at = now()
  where id = p_salon_id;

  return v_revision_id;
end;
$function$;

create or replace function public.publish_salon_site(
  p_salon_id uuid,
  p_media_consent boolean default false
)
returns uuid
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.publish_salon_site(p_salon_id, p_media_consent);
$wrapper$;

create or replace function private.unpublish_salon_site(p_salon_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_revision_id uuid;
begin
  if (select auth.uid()) is null or not private.is_salon_manager(p_salon_id) then
    raise exception 'SALON_MANAGER_REQUIRED' using errcode = '42501';
  end if;

  perform 1 from public.salons s where s.id = p_salon_id for update;
  if not found then
    raise exception 'SALON_NOT_FOUND' using errcode = 'P0002';
  end if;

  insert into public.site_revisions (salon_id, created_by, revision_kind, content_snapshot)
  select p_salon_id, (select auth.uid()), 'unpublish', ss.published_content
  from public.site_settings ss
  where ss.salon_id = p_salon_id
  returning id into v_revision_id;

  -- Media access is revoked by storage RLS below: signed URLs are only
  -- issued while the salon is published, and issued ones expire in <= 1h.
  -- Clearing consent forces a fresh owner consent on the next publish, so
  -- media added while unpublished is never covered by a stale consent.
  update public.salons
  set is_published = false,
      media_consent_at = null,
      media_consent_by = null,
      updated_at = now()
  where id = p_salon_id;

  return v_revision_id;
end;
$function$;

create or replace function public.unpublish_salon_site(p_salon_id uuid)
returns uuid
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.unpublish_salon_site(p_salon_id);
$wrapper$;

revoke all on function private.publish_salon_site(uuid, boolean) from public, anon;
revoke all on function private.unpublish_salon_site(uuid) from public, anon;
grant execute on function private.publish_salon_site(uuid, boolean) to authenticated;
grant execute on function private.unpublish_salon_site(uuid) to authenticated;
revoke all on function public.publish_salon_site(uuid, boolean) from public, anon;
revoke all on function public.unpublish_salon_site(uuid) from public, anon;
grant execute on function public.publish_salon_site(uuid, boolean) to authenticated;
grant execute on function public.unpublish_salon_site(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Booking flood limits + pending expiry
-- ---------------------------------------------------------------------------
-- Server-side salt for IP hashing, generated once inside the database and
-- never exposed to any API role, so stored IP hashes cannot be reversed by
-- enumerating the IPv4 space. (No external secret to configure.)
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

revoke all on function private.hash_client_ip(text, text) from public, anon, authenticated;

-- Client IP as PostgREST saw it (first x-forwarded-for hop). Direct anon
-- RPC callers cannot omit it: it comes from the HTTP request, not arguments.
create or replace function private.request_client_ip()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_headers jsonb;
begin
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := null;
  end;
  return nullif(trim(split_part(coalesce(
    v_headers ->> 'x-forwarded-for', v_headers ->> 'cf-connecting-ip', ''), ',', 1)), '');
end;
$function$;

revoke all on function private.request_client_ip() from public, anon, authenticated;

-- One canonical form for Saudi numbers so +9665…, 9665…, 05… and 005…
-- (009665…) all count as the same phone for flood limits. Non-Saudi numbers
-- keep their digits unchanged.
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

revoke all on function private.normalize_phone(text) from public, anon, authenticated;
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

-- A pending request holds its slot for at most 24 hours (or until its start
-- time passes). Expiry is lazy: it runs inside the public RPCs, which fits
-- serverless hosting and needs no cron. Expired requests become 'cancelled'
-- so the existing status guard, events and notifications stay consistent.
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
  set status = 'cancelled', updated_at = now()
  where a.salon_id = p_salon_id
    and a.status = 'pending'
    and (a.created_at < now() - interval '24 hours' or a.starts_at <= now());
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

revoke all on function private.expire_stale_pending(uuid) from public, anon, authenticated;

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
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_salon public.salons%rowtype;
  v_service public.services%rowtype;
  v_barber public.barbers%rowtype;
  v_ends_at timestamptz;
  v_start_local timestamp;
  v_end_local timestamp;
  v_appointment_id uuid;
  v_has_service_mapping boolean;
  v_phone text := private.normalize_phone(p_customer_phone);
  v_ip text;
  v_ip_hash text;
begin
  if p_salon_slug is null or length(trim(p_salon_slug)) = 0 then
    raise exception 'INVALID_SALON' using errcode = '22023';
  end if;
  if p_customer_name is null or length(trim(p_customer_name)) not between 2 and 120 then
    raise exception 'INVALID_CUSTOMER_NAME' using errcode = '22023';
  end if;
  if length(v_phone) not between 9 and 15 then
    raise exception 'INVALID_CUSTOMER_PHONE' using errcode = '22023';
  end if;
  if p_customer_note is not null and length(p_customer_note) > 1000 then
    raise exception 'CUSTOMER_NOTE_TOO_LONG' using errcode = '22023';
  end if;

  select * into v_salon
  from public.salons s
  where s.slug = lower(trim(p_salon_slug)) and s.is_active and s.is_published;
  if not found then
    raise exception 'SALON_NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  perform private.expire_stale_pending(v_salon.id);

  v_ip := private.request_client_ip();
  if v_ip is not null then
    v_ip_hash := private.hash_client_ip('booking:' || v_salon.id::text, v_ip);
  end if;

  -- Serialize the count-then-insert flood checks per salon, phone and IP
  -- (fixed lock order) so concurrent requests cannot all pass the limits.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('menuun:booking:salon:' || v_salon.id::text, 0));
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('menuun:booking:phone:' || v_salon.id::text || ':' || v_phone, 0));
  if v_ip_hash is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('menuun:booking:ip:' || v_ip_hash, 0));
  end if;

  -- Flood limits. A pending request blocks a real slot, so anonymous
  -- requests are bounded per phone, per IP and per salon.
  if (select count(*) from public.appointments a
      where a.salon_id = v_salon.id and a.customer_phone = v_phone
        and a.status = 'pending' and a.starts_at > now()) >= 3
     or (select count(*) from public.appointments a
         where a.salon_id = v_salon.id and a.customer_phone = v_phone
           and a.created_at > now() - interval '1 hour') >= 5
     or (select count(*) from public.appointments a
         where a.salon_id = v_salon.id
           and a.created_at > now() - interval '1 hour') >= 30
     or (select count(*) from public.appointments a
         where a.salon_id = v_salon.id and a.status = 'pending') >= 60 then
    raise exception 'BOOKING_RATE_LIMITED' using errcode = '54000';
  end if;

  if v_ip_hash is not null then
    if (select count(*) from private.booking_rate_events e
        where e.salon_id = v_salon.id and e.ip_hash = v_ip_hash
          and e.created_at > now() - interval '1 hour') >= 10 then
      raise exception 'BOOKING_RATE_LIMITED' using errcode = '54000';
    end if;
    insert into private.booking_rate_events (salon_id, ip_hash) values (v_salon.id, v_ip_hash);
    delete from private.booking_rate_events e
    where e.salon_id = v_salon.id and e.created_at < now() - interval '1 day';
  end if;

  select * into v_service
  from public.services s
  where s.id = p_service_id and s.salon_id = v_salon.id and s.is_active;
  if not found then
    raise exception 'SERVICE_NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  select * into v_barber
  from public.barbers b
  where b.id = p_barber_id and b.salon_id = v_salon.id and b.is_active;
  if not found then
    raise exception 'BARBER_NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  select exists (
    select 1 from public.barber_services bs where bs.salon_id = v_salon.id
  ) into v_has_service_mapping;

  if v_has_service_mapping and not exists (
    select 1 from public.barber_services bs
    where bs.salon_id = v_salon.id
      and bs.barber_id = v_barber.id
      and bs.service_id = v_service.id
  ) then
    raise exception 'BARBER_DOES_NOT_OFFER_SERVICE' using errcode = '22023';
  end if;

  if p_starts_at is null or p_starts_at <= now()
     or p_starts_at > now() + interval '90 days' then
    raise exception 'INVALID_APPOINTMENT_TIME' using errcode = '22023';
  end if;

  v_ends_at := p_starts_at + make_interval(mins => v_service.duration_minutes);
  v_start_local := p_starts_at at time zone v_salon.timezone;
  v_end_local := v_ends_at at time zone v_salon.timezone;

  if v_start_local::date <> v_end_local::date then
    raise exception 'APPOINTMENT_CROSSES_BUSINESS_DAY' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.business_hours h
    where h.salon_id = v_salon.id
      and h.weekday = extract(dow from v_start_local)::smallint
      and not h.is_closed
      and h.opens_at is not null
      and h.closes_at is not null
      and v_start_local::time >= h.opens_at
      and v_end_local::time <= h.closes_at
  ) then
    raise exception 'OUTSIDE_BUSINESS_HOURS' using errcode = '22023';
  end if;

  insert into public.appointments (
    salon_id, service_id, barber_id, customer_name, customer_phone,
    customer_note, starts_at, ends_at, status,
    service_name_ar_snapshot, service_name_en_snapshot,
    price_sar_snapshot, duration_minutes_snapshot, source
  ) values (
    v_salon.id, v_service.id, v_barber.id, trim(p_customer_name),
    v_phone,
    nullif(trim(p_customer_note), ''), p_starts_at, v_ends_at, 'pending',
    v_service.name_ar, v_service.name_en,
    v_service.price_sar, v_service.duration_minutes, 'public_web'
  )
  returning id into v_appointment_id;

  insert into public.notifications (salon_id, user_id, kind, title, body, appointment_id)
  select v_salon.id, sm.user_id, 'appointment_created',
         'طلب حجز جديد', 'يوجد طلب حجز جديد بانتظار المراجعة.',
         v_appointment_id
  from public.salon_members sm
  where sm.salon_id = v_salon.id
    and sm.is_active
    and sm.role in ('owner','manager','receptionist');

  return v_appointment_id;
end;
$function$;

-- Slots also expire stale pending requests first, so freed slots reappear
-- without any scheduled job.
create or replace function private.get_public_booking_slots_internal(
  p_salon_slug text,
  p_service_id uuid,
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
  v_service public.services%rowtype;
  v_has_service_mapping boolean;
  v_local_today date;
begin
  if p_salon_slug is null or length(trim(p_salon_slug)) = 0
     or p_service_id is null or p_date is null then
    raise exception 'INVALID_AVAILABILITY_REQUEST' using errcode = '22023';
  end if;

  select s.* into v_salon
  from public.salons s
  where s.slug = lower(trim(p_salon_slug)) and s.is_active and s.is_published;
  if not found then
    raise exception 'SALON_NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  perform private.expire_stale_pending(v_salon.id);

  select s.* into v_service
  from public.services s
  where s.id = p_service_id and s.salon_id = v_salon.id and s.is_active;
  if not found then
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

  select exists (
    select 1 from public.barber_services bs where bs.salon_id = v_salon.id
  ) into v_has_service_mapping;

  return query
  with candidates as (
    select
      (slot.local_start at time zone v_salon.timezone) as slot_start,
      b.id as candidate_barber_id,
      b.display_name as candidate_barber_name,
      b.sort_order as candidate_sort_order
    from public.business_hours h
    join lateral pg_catalog.generate_series(
      p_date::timestamp + h.opens_at,
      p_date::timestamp + h.closes_at - pg_catalog.make_interval(mins => v_service.duration_minutes),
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
      and (slot.local_start at time zone v_salon.timezone) <= now() + interval '90 days'
      and (
        not v_has_service_mapping
        or exists (
          select 1 from public.barber_services bs
          where bs.salon_id = v_salon.id
            and bs.barber_id = b.id
            and bs.service_id = v_service.id
        )
      )
      and not exists (
        select 1
        from public.appointments a
        where a.salon_id = v_salon.id
          and a.barber_id = b.id
          and a.status in ('pending', 'confirmed', 'reschedule_requested')
          and pg_catalog.tstzrange(a.starts_at, a.ends_at, '[)')
              && pg_catalog.tstzrange(
                (slot.local_start at time zone v_salon.timezone),
                (slot.local_start at time zone v_salon.timezone)
                  + pg_catalog.make_interval(mins => v_service.duration_minutes),
                '[)'
              )
      )
  )
  select distinct on (c.slot_start)
    c.slot_start, c.candidate_barber_id, c.candidate_barber_name
  from candidates c
  order by c.slot_start, c.candidate_sort_order, c.candidate_barber_id;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 6. Private media buckets + published-only signed access
-- ---------------------------------------------------------------------------
update storage.buckets set public = false
where id in ('salon-public-media', 'salon-public-video');

-- Anyone may obtain a signed URL only for an object that is actually part
-- of the published page: an active, public media_assets row of an active,
-- published salon, or the salon logo / an active service or team image
-- referencing that exact object. Any other object under a published salon's
-- folder (private, inactive, unreferenced, orphaned uploads) is not
-- signable by anon. Members keep their existing select policies for the
-- studio. Unpublishing revokes new signatures; issued ones expire in <= 1h.
-- Residual surface, documented honestly: media that IS published is
-- signable by anyone who knows its exact path while the salon is published
-- (that is what a public page means); paths contain UUIDs so they are not
-- enumerable, and revocation takes effect for new signatures immediately.
create or replace function private.is_public_media_object(p_bucket text, p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select p_bucket in ('salon-public-media', 'salon-public-video')
    and (storage.foldername(p_name))[1]
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (
      select 1 from public.salons s
      where s.id = ((storage.foldername(p_name))[1])::uuid
        and s.is_active and s.is_published
        and (
          exists (
            select 1 from public.media_assets m
            where m.salon_id = s.id
              and m.storage_path = p_name
              and m.is_public and m.is_active
          )
          or position('/' || p_bucket || '/' || p_name in coalesce(s.logo_url, '')) > 0
          or exists (
            select 1 from public.services sv
            where sv.salon_id = s.id and sv.is_active
              and position('/' || p_bucket || '/' || p_name in coalesce(sv.image_url, '')) > 0
          )
          or exists (
            select 1 from public.barbers b
            where b.salon_id = s.id and b.is_active
              and position('/' || p_bucket || '/' || p_name in coalesce(b.image_url, '')) > 0
          )
        )
    );
$function$;

revoke all on function private.is_public_media_object(text, text) from public;
grant execute on function private.is_public_media_object(text, text) to anon, authenticated;

drop policy if exists salon_public_media_published_read on storage.objects;
create policy salon_public_media_published_read
  on storage.objects for select to anon, authenticated
  using (private.is_public_media_object(bucket_id, name));

drop policy if exists salon_public_video_read on storage.objects;

-- Studio members can still preview their own salon's video while
-- unpublished (the media bucket already has the equivalent policy).
drop policy if exists salon_public_video_member_select on storage.objects;
create policy salon_public_video_member_select
  on storage.objects for select to authenticated
  using (
    bucket_id = 'salon-public-video'
    and (storage.foldername(name))[1]
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and private.is_salon_member(((storage.foldername(name))[1])::uuid)
  );

-- ---------------------------------------------------------------------------
-- 7. AI assistant usage cap + measurement (no message content stored)
-- ---------------------------------------------------------------------------
-- Exposure design, honestly: the public assistant runs server-side with the
-- anon key, so claim/record must be callable by anon. The residual surface
-- is bounded inside the RPCs themselves:
--   * claim only works for an active, published salon, is serialized with
--     advisory locks, and is capped per salon (60/hour, 300/day) AND per
--     client IP (20/hour per salon, IP taken from request headers, hashed
--     with the private salt). A rejected claim inserts NOTHING, so flooding
--     cannot grow the table, lock the salon out, or burn its quota.
--   * record requires the one-time record_token issued by claim (a random
--     UUID returned only to the claiming caller, stored hashed). An anon
--     caller who did not claim cannot forge or alter an outcome, and each
--     claim records exactly one final outcome after all provider attempts.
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

-- Claim one assistant call for a published salon. Returns
-- {usage_id, record_token}, or null when a cap is reached (inserting
-- nothing in that case). Legacy 'capped' rows never count toward the cap.
drop function if exists public.claim_ai_usage(text);
drop function if exists private.claim_ai_usage(text);
drop function if exists public.record_ai_usage(uuid, text, text);
drop function if exists private.record_ai_usage(uuid, text, text);

create or replace function private.claim_ai_usage(p_salon_slug text)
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
begin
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

  -- Serialize count-then-insert per salon and per IP (fixed lock order).
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('menuun:ai:salon:' || v_salon_id::text, 0));
  if v_ip_hash is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('menuun:ai:ip:' || v_ip_hash, 0));
  end if;

  delete from private.ai_usage_events e
  where e.salon_id = v_salon_id and e.created_at < now() - interval '31 days';

  if (select count(*) from private.ai_usage_events e
      where e.salon_id = v_salon_id and e.outcome <> 'capped'
        and e.created_at > now() - interval '1 hour') >= 60
     or (select count(*) from private.ai_usage_events e
         where e.salon_id = v_salon_id and e.outcome <> 'capped'
           and e.created_at > now() - interval '1 day') >= 300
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
  return jsonb_build_object('usage_id', v_id, 'record_token', v_token);
end;
$function$;

create or replace function public.claim_ai_usage(p_salon_slug text)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.claim_ai_usage(p_salon_slug);
$wrapper$;

-- Record the single final outcome of a claimed call. Requires the claim's
-- record_token; a wrong/absent token changes nothing. Only the first
-- recording counts (outcome must still be 'claimed'), so the measurement
-- cannot be rewritten afterwards.
create or replace function private.record_ai_usage(
  p_usage_id uuid,
  p_record_token uuid,
  p_provider text,
  p_outcome text,
  p_attempts integer default 1
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_updated integer;
begin
  if p_outcome not in ('answered', 'rejected', 'fallback') then
    raise exception 'INVALID_AI_OUTCOME' using errcode = '22023';
  end if;
  if p_usage_id is null or p_record_token is null then
    return false;
  end if;
  update private.ai_usage_events
  set provider = left(coalesce(p_provider, ''), 40),
      outcome = p_outcome,
      attempts = least(greatest(coalesce(p_attempts, 1), 0), 32),
      recorded_at = now()
  where id = p_usage_id
    and outcome = 'claimed'
    and record_token_hash = encode(
      pg_catalog.sha256(convert_to(p_record_token::text, 'UTF8')), 'hex')
    and created_at > now() - interval '1 hour';
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$function$;

create or replace function public.record_ai_usage(
  p_usage_id uuid,
  p_record_token uuid,
  p_provider text,
  p_outcome text,
  p_attempts integer default 1
)
returns boolean
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.record_ai_usage(
    p_usage_id, p_record_token, p_provider, p_outcome, p_attempts);
$wrapper$;

revoke all on function private.claim_ai_usage(text) from public;
revoke all on function private.record_ai_usage(uuid, uuid, text, text, integer) from public;
grant execute on function private.claim_ai_usage(text) to anon, authenticated;
grant execute on function private.record_ai_usage(uuid, uuid, text, text, integer) to anon, authenticated;
revoke all on function public.claim_ai_usage(text) from public;
revoke all on function public.record_ai_usage(uuid, uuid, text, text, integer) from public;
grant execute on function public.claim_ai_usage(text) to anon, authenticated;
grant execute on function public.record_ai_usage(uuid, uuid, text, text, integer) to anon, authenticated;

commit;
