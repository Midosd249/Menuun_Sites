-- Menuun Sites / Batch 2 — studio roles, team invitations, featured
-- services, ordering, slug changes, payment privacy, notification locale
-- (2026-12-31)
--
-- Apply ONLY to the salons Supabase project ref kphypflbkbcvgcaupxxm.
-- Verify the project ref in the dashboard URL before running. Never apply
-- this to any other project (in particular not the restaurants project
-- Menu_V3, ref ublxptcqefujkbeepylc).
--
-- Contents:
--  1. salon_members: 'specialist' role linked to a barber profile, one
--     owner per salon, one member per barber profile.
--  2. salons: x_url / youtube_url, wider profile update grants, length and
--     https-link validation trigger covering EVERY link column (instagram/
--     tiktok/snapchat/facebook/google_maps/website/x/youtube, only for
--     values that actually change) so no stored javascript:/data: URL can
--     reach the public page through any of them.
--  3. Slug changes with permanent redirects (old QR codes keep working),
--     reserved-slug list kept in sync with lib/reserved-slugs.mjs, 30-day
--     cooldown; create_salon_with_owner refuses redirected slugs.
--  4. Featured services (max 6) + full-set ordering RPCs for services,
--     barbers and gallery; gallery capped at 24 items.
--  5. Appointments/payments: payment columns leave the direct API (RPC
--     only, audited), specialists see/update only their own appointments,
--     appointments leave Realtime, revenue RPCs become manager-only via
--     get_salon_revenue_stats_v2.
--  6. Team invitations (owner-created copy-link tokens, 7-day expiry,
--     single use, confirmed-email match) and owner-only member management.
--  7. Notification locale per user, new notification kinds, recipient-only
--     notification reads; the specialist linked to an appointment also gets
--     its appointment_created/appointment_updated notifications.
--  8. Non-public reads (site_settings draft, site_revisions, non-public
--     media_assets) are closed to specialists; owner/manager/receptionist
--     keep them (draft via a role-checked RPC, see section 8).
--
-- DEPLOY ORDER (do not reorder): 1) deploy the batch-2 code first,
-- 2) apply this migration immediately afterwards.
-- Why code first: this migration revokes direct access the OLD code relies
-- on (appointments payment columns, get_salon_revenue_stats execute,
-- appointments in Realtime), so old code running after the migration would
-- break. The batch-2 code is written to tolerate the pre-migration schema
-- briefly and honestly (featured/invitation panels show "not activated
-- yet", payment/revenue calls fail with a visible error instead of
-- pretending), so the window between code deploy and this migration must
-- be kept as short as possible — minutes, not days.
--
-- This migration is re-runnable: tables/columns/indexes use IF NOT EXISTS,
-- policies/triggers are dropped if they exist and recreated, constraints
-- are dropped and re-added, functions use CREATE OR REPLACE, and grants /
-- revokes converge to the same end state on a second run.

begin;

-- ---------------------------------------------------------------------------
-- 1. salon_members: specialist role linked to a barber profile
-- ---------------------------------------------------------------------------
-- Existing role check is the inline constraint from the foundation
-- migration (salon_members_role_check); widen it with 'specialist'.
alter table public.salon_members
  drop constraint if exists salon_members_role_check;
alter table public.salon_members
  add constraint salon_members_role_check
  check (role in ('owner', 'manager', 'receptionist', 'specialist'));

alter table public.salon_members
  add column if not exists barber_id uuid;

-- Composite FK: the linked profile must belong to the same salon, and a
-- profile with a linked member cannot be deleted out from under them
-- (deactivate the member / change the role first).
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.salon_members'::regclass
      and conname = 'salon_members_barber_fk'
  ) then
    alter table public.salon_members
      add constraint salon_members_barber_fk
      foreign key (salon_id, barber_id)
      references public.barbers (salon_id, id)
      on delete restrict;
  end if;
end $$;

-- A specialist must be linked to a profile (that link is what scopes their
-- appointments). Other roles may also carry a link, but never require one.
alter table public.salon_members
  drop constraint if exists salon_members_specialist_barber_check;
alter table public.salon_members
  add constraint salon_members_specialist_barber_check
  check (role <> 'specialist' or barber_id is not null);

-- Exactly one owner row per salon (the batch-1 guard trigger already blocks
-- creating a second owner through the API; this makes it structural).
create unique index if not exists salon_members_one_owner_idx
  on public.salon_members (salon_id)
  where role = 'owner';

-- One member account per barber profile per salon.
create unique index if not exists salon_members_barber_unique_idx
  on public.salon_members (salon_id, barber_id)
  where barber_id is not null;

create index if not exists salon_members_barber_idx
  on public.salon_members (salon_id, barber_id);

-- Membership writes go through the team RPCs below (owner-only, audited by
-- notifications). Direct table writes stay impossible even though batch 1
-- left owner-scoped write policies in place as defence in depth.
revoke insert, update, delete on public.salon_members from anon, authenticated;

-- Caller's active role in a salon, or null. SECURITY DEFINER so RLS
-- policies can use it without recursive membership evaluation.
create or replace function private.salon_role(p_salon_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select sm.role
  from public.salon_members sm
  where sm.salon_id = p_salon_id
    and sm.user_id = (select auth.uid())
    and sm.is_active;
$function$;

revoke all on function private.salon_role(uuid) from public, anon;
grant execute on function private.salon_role(uuid) to authenticated;

-- Caller's linked barber profile in a salon, or null.
create or replace function private.salon_member_barber_id(p_salon_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select sm.barber_id
  from public.salon_members sm
  where sm.salon_id = p_salon_id
    and sm.user_id = (select auth.uid())
    and sm.is_active;
$function$;

revoke all on function private.salon_member_barber_id(uuid) from public, anon;
grant execute on function private.salon_member_barber_id(uuid) to authenticated;

-- Internal notification fan-out used by the RPCs below. Not callable by any
-- API role; only SECURITY DEFINER functions owned by the same role call it.
create or replace function private.notify_salon_members(
  p_salon_id uuid,
  p_kind text,
  p_payload jsonb,
  p_roles text[],
  p_exclude_user uuid default null
)
returns void
language sql
security definer
set search_path = ''
as $function$
  insert into public.notifications (salon_id, user_id, kind, title, body, payload)
  select p_salon_id, sm.user_id, p_kind, p_kind, p_kind,
         coalesce(p_payload, '{}'::jsonb) || jsonb_build_object('salon_id', p_salon_id)
  from public.salon_members sm
  where sm.salon_id = p_salon_id
    and sm.is_active
    and sm.role = any (p_roles)
    and (p_exclude_user is null or sm.user_id <> p_exclude_user);
$function$;

revoke all on function private.notify_salon_members(uuid, text, jsonb, text[], uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. salons: x_url / youtube_url + profile update grants + validation
-- ---------------------------------------------------------------------------
alter table public.salons
  add column if not exists x_url text,
  add column if not exists youtube_url text;

-- Batch 1 replaced the table-wide select grant with column lists; extend
-- both lists with the two new public link columns.
grant select (x_url, youtube_url) on public.salons to anon, authenticated;

-- Profile fields the studio edits directly. RLS (salons_update_manager)
-- still restricts row updates to owner/manager; this only widens columns.
grant update (
  tagline_ar, tagline_en, description_ar, description_en, address_en,
  x_url, youtube_url
) on public.salons to authenticated;

-- Validate lengths / links only for values that actually change, so a
-- legacy over-long value never blocks an unrelated profile save. Empty
-- links normalize to null; links must be https and at most 500 chars.
create or replace function private.validate_salon_profile()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if (tg_op = 'INSERT' or new.tagline_ar is distinct from old.tagline_ar)
     and length(coalesce(new.tagline_ar, '')) > 160 then
    raise exception 'SALON_TAGLINE_TOO_LONG' using errcode = '22023';
  end if;
  if (tg_op = 'INSERT' or new.tagline_en is distinct from old.tagline_en)
     and length(coalesce(new.tagline_en, '')) > 160 then
    raise exception 'SALON_TAGLINE_TOO_LONG' using errcode = '22023';
  end if;
  if (tg_op = 'INSERT' or new.description_ar is distinct from old.description_ar)
     and length(coalesce(new.description_ar, '')) > 2000 then
    raise exception 'SALON_DESCRIPTION_TOO_LONG' using errcode = '22023';
  end if;
  if (tg_op = 'INSERT' or new.description_en is distinct from old.description_en)
     and length(coalesce(new.description_en, '')) > 2000 then
    raise exception 'SALON_DESCRIPTION_TOO_LONG' using errcode = '22023';
  end if;

  -- Every link column, not just the batch-2 ones: a stored javascript: or
  -- data: URL in any of them would be rendered as an href on the public
  -- page. Changed values only, so a legacy bad value never blocks an
  -- unrelated save (the public page also filters hrefs at render time).
  if tg_op = 'INSERT' or new.instagram_url is distinct from old.instagram_url then
    new.instagram_url := nullif(trim(coalesce(new.instagram_url, '')), '');
    if new.instagram_url is not null
       and (length(new.instagram_url) > 500 or new.instagram_url !~ '^https://[^[:space:]]+$') then
      raise exception 'INVALID_SALON_LINK' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'INSERT' or new.tiktok_url is distinct from old.tiktok_url then
    new.tiktok_url := nullif(trim(coalesce(new.tiktok_url, '')), '');
    if new.tiktok_url is not null
       and (length(new.tiktok_url) > 500 or new.tiktok_url !~ '^https://[^[:space:]]+$') then
      raise exception 'INVALID_SALON_LINK' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'INSERT' or new.snapchat_url is distinct from old.snapchat_url then
    new.snapchat_url := nullif(trim(coalesce(new.snapchat_url, '')), '');
    if new.snapchat_url is not null
       and (length(new.snapchat_url) > 500 or new.snapchat_url !~ '^https://[^[:space:]]+$') then
      raise exception 'INVALID_SALON_LINK' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'INSERT' or new.facebook_url is distinct from old.facebook_url then
    new.facebook_url := nullif(trim(coalesce(new.facebook_url, '')), '');
    if new.facebook_url is not null
       and (length(new.facebook_url) > 500 or new.facebook_url !~ '^https://[^[:space:]]+$') then
      raise exception 'INVALID_SALON_LINK' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'INSERT' or new.google_maps_url is distinct from old.google_maps_url then
    new.google_maps_url := nullif(trim(coalesce(new.google_maps_url, '')), '');
    if new.google_maps_url is not null
       and (length(new.google_maps_url) > 500 or new.google_maps_url !~ '^https://[^[:space:]]+$') then
      raise exception 'INVALID_SALON_LINK' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'INSERT' or new.website_url is distinct from old.website_url then
    new.website_url := nullif(trim(coalesce(new.website_url, '')), '');
    if new.website_url is not null
       and (length(new.website_url) > 500 or new.website_url !~ '^https://[^[:space:]]+$') then
      raise exception 'INVALID_SALON_LINK' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'INSERT' or new.x_url is distinct from old.x_url then
    new.x_url := nullif(trim(coalesce(new.x_url, '')), '');
    if new.x_url is not null
       and (length(new.x_url) > 500 or new.x_url !~ '^https://[^[:space:]]+$') then
      raise exception 'INVALID_SALON_LINK' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'INSERT' or new.youtube_url is distinct from old.youtube_url then
    new.youtube_url := nullif(trim(coalesce(new.youtube_url, '')), '');
    if new.youtube_url is not null
       and (length(new.youtube_url) > 500 or new.youtube_url !~ '^https://[^[:space:]]+$') then
      raise exception 'INVALID_SALON_LINK' using errcode = '22023';
    end if;
  end if;

  return new;
end;
$function$;

revoke all on function private.validate_salon_profile() from public, anon, authenticated;

drop trigger if exists salons_validate_profile on public.salons;
create trigger salons_validate_profile
  before insert or update on public.salons
  for each row execute function private.validate_salon_profile();

-- ---------------------------------------------------------------------------
-- 3. Slug redirects + owner-only slug change (30-day cooldown)
-- ---------------------------------------------------------------------------
-- Every retired slug stays reserved for its salon forever: the public page
-- resolves old_slug -> salon -> current slug with a permanent redirect, so
-- printed QR codes and shared links keep working, and no other salon can
-- ever claim the retired slug. Changing back to one of the salon's own
-- retired slugs is allowed (its redirect row is removed).
create table if not exists public.salon_slug_redirects (
  old_slug text primary key
    check (old_slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  salon_id uuid not null references public.salons (id) on delete cascade,
  changed_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists salon_slug_redirects_salon_idx
  on public.salon_slug_redirects (salon_id, created_at desc);

alter table public.salon_slug_redirects enable row level security;
revoke all on public.salon_slug_redirects from anon, authenticated;
grant select on public.salon_slug_redirects to anon, authenticated;

-- Public resolution only for a published salon (an unpublished salon's
-- retired slugs reveal nothing); members can always see their own.
drop policy if exists salon_slug_redirects_read_published_anon on public.salon_slug_redirects;
create policy salon_slug_redirects_read_published_anon
  on public.salon_slug_redirects for select to anon
  using (exists (
    select 1 from public.salons s
    where s.id = salon_id and s.is_active and s.is_published
  ));
drop policy if exists salon_slug_redirects_read_published_or_member on public.salon_slug_redirects;
create policy salon_slug_redirects_read_published_or_member
  on public.salon_slug_redirects for select to authenticated
  using (
    exists (
      select 1 from public.salons s
      where s.id = salon_id and s.is_active and s.is_published
    )
    or private.is_salon_member(salon_id)
  );

create or replace function private.change_salon_slug(
  p_salon_id uuid,
  p_new_slug text
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_slug text := lower(trim(coalesce(p_new_slug, '')));
  v_current text;
  v_last_change timestamptz;
begin
  if (select auth.uid()) is null or not private.is_salon_owner(p_salon_id) then
    raise exception 'SALON_OWNER_REQUIRED' using errcode = '42501';
  end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{0,62}$' then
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

  -- Serialize slug claims across salons (create_salon_with_owner takes the
  -- same per-slug lock) and changes within this salon.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('menuun:slug:' || v_slug, 0));
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('menuun:slug-change:' || p_salon_id::text, 0));

  select s.slug into v_current
  from public.salons s
  where s.id = p_salon_id
  for update;
  if not found then
    raise exception 'SALON_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- No-op: keeping the current slug never consumes the cooldown.
  if v_slug = v_current then
    return v_current;
  end if;

  if exists (select 1 from public.salons s where s.slug = v_slug)
     or exists (
       select 1 from public.salon_slug_redirects r
       where r.old_slug = v_slug and r.salon_id <> p_salon_id
     ) then
    raise exception 'SLUG_TAKEN' using errcode = '22023';
  end if;

  -- Cooldown derives from the newest redirect row: every real change
  -- writes one, including changing back to an earlier slug.
  select max(r.created_at) into v_last_change
  from public.salon_slug_redirects r
  where r.salon_id = p_salon_id;
  if v_last_change is not null
     and v_last_change > now() - interval '30 days' then
    raise exception 'SLUG_CHANGE_COOLDOWN:%',
      to_char(v_last_change + interval '30 days', 'YYYY-MM-DD')
      using errcode = '22023';
  end if;

  -- Returning to one of this salon's own retired slugs frees its redirect.
  delete from public.salon_slug_redirects
  where old_slug = v_slug and salon_id = p_salon_id;

  insert into public.salon_slug_redirects (old_slug, salon_id, changed_by)
  values (v_current, p_salon_id, (select auth.uid()));

  update public.salons
  set slug = v_slug, updated_at = now()
  where id = p_salon_id;

  perform private.notify_salon_members(
    p_salon_id,
    'slug_changed',
    jsonb_build_object('old_slug', v_current, 'new_slug', v_slug),
    array['owner', 'manager', 'receptionist', 'specialist'],
    (select auth.uid())
  );

  return v_slug;
end;
$function$;

create or replace function public.change_salon_slug(
  p_salon_id uuid,
  p_new_slug text
)
returns text
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.change_salon_slug(p_salon_id, p_new_slug);
$wrapper$;

revoke all on function private.change_salon_slug(uuid, text) from public, anon;
grant execute on function private.change_salon_slug(uuid, text) to authenticated;
revoke all on function public.change_salon_slug(uuid, text) from public, anon;
grant execute on function public.change_salon_slug(uuid, text) to authenticated;

-- create_salon_with_owner: batch-1 body copied verbatim, plus the per-slug
-- advisory lock and refusal of slugs reserved by a redirect row.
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
  -- Serialize slug claims against change_salon_slug.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('menuun:slug:' || v_slug, 0));
  -- A retired slug stays reserved for its salon forever.
  if exists (
    select 1 from public.salon_slug_redirects r where r.old_slug = v_slug
  ) then
    raise exception 'SLUG_TAKEN' using errcode = '22023';
  end if;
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
-- 4. Featured services (max 6) + ordering RPCs + gallery cap
-- ---------------------------------------------------------------------------
create table if not exists public.salon_featured_services (
  salon_id uuid not null references public.salons (id) on delete cascade,
  position smallint not null check (position between 1 and 6),
  service_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (salon_id, position),
  unique (salon_id, service_id),
  foreign key (salon_id, service_id)
    references public.services (salon_id, id) on delete cascade
);

alter table public.salon_featured_services enable row level security;
revoke all on public.salon_featured_services from anon, authenticated;
grant select on public.salon_featured_services to anon, authenticated;

-- Readable wherever the salon page itself is readable; writes only through
-- set_featured_services (no write policies, no write grants).
drop policy if exists salon_featured_services_read_published_anon on public.salon_featured_services;
create policy salon_featured_services_read_published_anon
  on public.salon_featured_services for select to anon
  using (exists (
    select 1 from public.salons s
    where s.id = salon_id and s.is_active and s.is_published
  ));
drop policy if exists salon_featured_services_read_published_or_member on public.salon_featured_services;
create policy salon_featured_services_read_published_or_member
  on public.salon_featured_services for select to authenticated
  using (
    exists (
      select 1 from public.salons s
      where s.id = salon_id and s.is_active and s.is_published
    )
    or private.is_salon_member(salon_id)
  );

-- Replace the featured selection atomically. Manager+ only, at most 6,
-- no duplicates, every service active and in this salon. A null/empty list
-- clears the selection. Returns how many services are now featured.
create or replace function private.set_featured_services(
  p_salon_id uuid,
  p_service_ids uuid[]
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ids uuid[] := coalesce(p_service_ids, '{}'::uuid[]);
begin
  if (select auth.uid()) is null or not private.is_salon_manager(p_salon_id) then
    raise exception 'SALON_MANAGER_REQUIRED' using errcode = '42501';
  end if;
  if cardinality(v_ids) > 6 then
    raise exception 'FEATURED_LIMIT' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_ids) as u(id) where u.id is null)
     or (select count(distinct u.id) from unnest(v_ids) as u(id)) <> cardinality(v_ids) then
    raise exception 'FEATURED_DUPLICATE' using errcode = '22023';
  end if;
  if (select count(*) from public.services s
      where s.salon_id = p_salon_id and s.is_active and s.id = any (v_ids))
     <> cardinality(v_ids) then
    raise exception 'FEATURED_SERVICE_INVALID' using errcode = '22023';
  end if;

  perform 1 from public.salons s where s.id = p_salon_id for update;

  delete from public.salon_featured_services where salon_id = p_salon_id;
  insert into public.salon_featured_services (salon_id, position, service_id)
  select p_salon_id, u.ordinality::smallint, u.id
  from unnest(v_ids) with ordinality as u(id, ordinality);

  return cardinality(v_ids);
end;
$function$;

create or replace function public.set_featured_services(
  p_salon_id uuid,
  p_service_ids uuid[]
)
returns integer
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.set_featured_services(p_salon_id, p_service_ids);
$wrapper$;

revoke all on function private.set_featured_services(uuid, uuid[]) from public, anon;
grant execute on function private.set_featured_services(uuid, uuid[]) to authenticated;
revoke all on function public.set_featured_services(uuid, uuid[]) from public, anon;
grant execute on function public.set_featured_services(uuid, uuid[]) to authenticated;

-- Ordering RPCs share one rule: the submitted list must be exactly the
-- salon's full set for that collection (every row, no duplicates, no
-- strangers) or the whole call is rejected. Partial reorders would leave
-- sort_order ambiguous, so they are never accepted. sort_order is
-- renumbered 1..n in submitted order. Manager+ only.
create or replace function private.validate_full_order(
  p_ids uuid[],
  p_expected_count integer
)
returns void
language plpgsql
set search_path = ''
as $function$
begin
  if exists (select 1 from unnest(p_ids) as u(id) where u.id is null)
     or (select count(distinct u.id) from unnest(p_ids) as u(id)) <> cardinality(p_ids) then
    raise exception 'ORDER_DUPLICATE' using errcode = '22023';
  end if;
  if cardinality(p_ids) <> p_expected_count then
    raise exception 'ORDER_LIST_MISMATCH' using errcode = '22023';
  end if;
end;
$function$;

revoke all on function private.validate_full_order(uuid[], integer)
  from public, anon, authenticated;

create or replace function private.set_service_order(
  p_salon_id uuid,
  p_service_ids uuid[]
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ids uuid[] := coalesce(p_service_ids, '{}'::uuid[]);
  v_count integer;
begin
  if (select auth.uid()) is null or not private.is_salon_manager(p_salon_id) then
    raise exception 'SALON_MANAGER_REQUIRED' using errcode = '42501';
  end if;
  select count(*) into v_count from public.services s where s.salon_id = p_salon_id;
  perform private.validate_full_order(v_ids, v_count);
  if (select count(*) from public.services s
      where s.salon_id = p_salon_id and s.id = any (v_ids)) <> v_count then
    raise exception 'ORDER_LIST_MISMATCH' using errcode = '22023';
  end if;

  update public.services s
  set sort_order = u.ordinality, updated_at = now()
  from unnest(v_ids) with ordinality as u(id, ordinality)
  where s.id = u.id and s.salon_id = p_salon_id;

  return v_count;
end;
$function$;

create or replace function public.set_service_order(
  p_salon_id uuid,
  p_service_ids uuid[]
)
returns integer
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.set_service_order(p_salon_id, p_service_ids);
$wrapper$;

create or replace function private.set_barber_order(
  p_salon_id uuid,
  p_barber_ids uuid[]
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ids uuid[] := coalesce(p_barber_ids, '{}'::uuid[]);
  v_count integer;
begin
  if (select auth.uid()) is null or not private.is_salon_manager(p_salon_id) then
    raise exception 'SALON_MANAGER_REQUIRED' using errcode = '42501';
  end if;
  select count(*) into v_count from public.barbers b where b.salon_id = p_salon_id;
  perform private.validate_full_order(v_ids, v_count);
  if (select count(*) from public.barbers b
      where b.salon_id = p_salon_id and b.id = any (v_ids)) <> v_count then
    raise exception 'ORDER_LIST_MISMATCH' using errcode = '22023';
  end if;

  update public.barbers b
  set sort_order = u.ordinality, updated_at = now()
  from unnest(v_ids) with ordinality as u(id, ordinality)
  where b.id = u.id and b.salon_id = p_salon_id;

  return v_count;
end;
$function$;

create or replace function public.set_barber_order(
  p_salon_id uuid,
  p_barber_ids uuid[]
)
returns integer
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.set_barber_order(p_salon_id, p_barber_ids);
$wrapper$;

-- Gallery order covers every gallery asset of the salon, active or not,
-- so hidden items keep a stable place when re-activated.
create or replace function private.set_gallery_order(
  p_salon_id uuid,
  p_media_ids uuid[]
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ids uuid[] := coalesce(p_media_ids, '{}'::uuid[]);
  v_count integer;
begin
  if (select auth.uid()) is null or not private.is_salon_manager(p_salon_id) then
    raise exception 'SALON_MANAGER_REQUIRED' using errcode = '42501';
  end if;
  select count(*) into v_count
  from public.media_assets m
  where m.salon_id = p_salon_id and m.kind = 'gallery';
  perform private.validate_full_order(v_ids, v_count);
  if (select count(*) from public.media_assets m
      where m.salon_id = p_salon_id and m.kind = 'gallery' and m.id = any (v_ids))
     <> v_count then
    raise exception 'ORDER_LIST_MISMATCH' using errcode = '22023';
  end if;

  update public.media_assets m
  set sort_order = u.ordinality
  from unnest(v_ids) with ordinality as u(id, ordinality)
  where m.id = u.id and m.salon_id = p_salon_id and m.kind = 'gallery';

  return v_count;
end;
$function$;

create or replace function public.set_gallery_order(
  p_salon_id uuid,
  p_media_ids uuid[]
)
returns integer
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.set_gallery_order(p_salon_id, p_media_ids);
$wrapper$;

revoke all on function private.set_service_order(uuid, uuid[]) from public, anon;
grant execute on function private.set_service_order(uuid, uuid[]) to authenticated;
revoke all on function public.set_service_order(uuid, uuid[]) from public, anon;
grant execute on function public.set_service_order(uuid, uuid[]) to authenticated;
revoke all on function private.set_barber_order(uuid, uuid[]) from public, anon;
grant execute on function private.set_barber_order(uuid, uuid[]) to authenticated;
revoke all on function public.set_barber_order(uuid, uuid[]) from public, anon;
grant execute on function public.set_barber_order(uuid, uuid[]) to authenticated;
revoke all on function private.set_gallery_order(uuid, uuid[]) from public, anon;
grant execute on function private.set_gallery_order(uuid, uuid[]) to authenticated;
revoke all on function public.set_gallery_order(uuid, uuid[]) from public, anon;
grant execute on function public.set_gallery_order(uuid, uuid[]) to authenticated;

-- Gallery cap: at most 24 gallery assets per salon (all rows, active or
-- not — this bounds storage and page weight, not just visibility). The
-- advisory lock serializes the count-then-insert check per salon.
create or replace function private.guard_gallery_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.kind = 'gallery'
     and (tg_op = 'INSERT'
          or old.kind is distinct from 'gallery'
          or old.salon_id is distinct from new.salon_id) then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('menuun:gallery:' || new.salon_id::text, 0));
    if (select count(*) from public.media_assets m
        where m.salon_id = new.salon_id and m.kind = 'gallery'
          and m.id <> new.id) >= 24 then
      raise exception 'GALLERY_LIMIT_REACHED' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$function$;

revoke all on function private.guard_gallery_limit() from public, anon, authenticated;

drop trigger if exists media_assets_guard_gallery_limit on public.media_assets;
create trigger media_assets_guard_gallery_limit
  before insert or update of kind, salon_id on public.media_assets
  for each row execute function private.guard_gallery_limit();

-- ---------------------------------------------------------------------------
-- 5. Appointments / payments / revenue privacy
-- ---------------------------------------------------------------------------
-- Payment columns (is_paid, paid_at, paid_amount_sar, payment_method,
-- added 20261015061605 with update grants in 20261015232027) leave the
-- direct API entirely: no select, no update for authenticated. Reading and
-- recording payments goes through the audited RPCs below, which specialists
-- cannot call. Operational columns keep working as before.
revoke all on public.appointments from anon;
revoke select on public.appointments from authenticated;
revoke select (is_paid, paid_at, paid_amount_sar, payment_method)
  on public.appointments from authenticated;
grant select (
  id, salon_id, service_id, barber_id, customer_name, customer_phone,
  customer_note, starts_at, ends_at, status, service_name_ar_snapshot,
  service_name_en_snapshot, price_sar_snapshot, duration_minutes_snapshot,
  source, created_at, updated_at
) on public.appointments to authenticated;

revoke update on public.appointments from authenticated;
revoke update (is_paid, paid_at, paid_amount_sar, payment_method)
  on public.appointments from authenticated;
grant update (status, customer_note, starts_at, ends_at, barber_id)
  on public.appointments to authenticated;
revoke insert, delete on public.appointments from authenticated;

-- Role-scoped row access. Owner/manager/receptionist work with every
-- appointment of the salon; a specialist only with appointments assigned
-- to their linked barber profile.
drop policy if exists appointments_read_member on public.appointments;
drop policy if exists appointments_read_by_role on public.appointments;
create policy appointments_read_by_role
  on public.appointments for select to authenticated
  using (
    private.salon_role(salon_id) in ('owner', 'manager', 'receptionist')
    or (
      private.salon_role(salon_id) = 'specialist'
      and barber_id is not null
      and barber_id = private.salon_member_barber_id(salon_id)
    )
  );

drop policy if exists appointments_update_manager_or_receptionist on public.appointments;
drop policy if exists appointments_update_by_role on public.appointments;
create policy appointments_update_by_role
  on public.appointments for update to authenticated
  using (
    private.salon_role(salon_id) in ('owner', 'manager', 'receptionist')
    or (
      private.salon_role(salon_id) = 'specialist'
      and barber_id is not null
      and barber_id = private.salon_member_barber_id(salon_id)
    )
  )
  with check (
    private.salon_role(salon_id) in ('owner', 'manager', 'receptionist')
    or (
      private.salon_role(salon_id) = 'specialist'
      and barber_id is not null
      and barber_id = private.salon_member_barber_id(salon_id)
    )
  );

-- Appointment history follows the same scoping as the appointments.
drop policy if exists appointment_events_read_member on public.appointment_events;
drop policy if exists appointment_events_read_by_role on public.appointment_events;
create policy appointment_events_read_by_role
  on public.appointment_events for select to authenticated
  using (
    private.salon_role(salon_id) in ('owner', 'manager', 'receptionist')
    or (
      private.salon_role(salon_id) = 'specialist'
      and exists (
        select 1 from public.appointments a
        where a.id = appointment_id
          and a.salon_id = salon_id
          and a.barber_id is not null
          and a.barber_id = private.salon_member_barber_id(salon_id)
      )
    )
  );
revoke all on public.appointment_events from anon;
revoke insert, update, delete on public.appointment_events from authenticated;

-- Guard trigger: foundation rules copied, plus two batch-2 rules.
--  * Payment columns may only change from a SECURITY DEFINER RPC (or a
--    privileged role), never from a direct API update — defence in depth
--    below the revoked column grants.
--  * A specialist may update status/note on their own appointments but
--    never move them in time or reassign them to another barber.
create or replace function private.guard_appointment_update()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if (new.is_paid is distinct from old.is_paid
      or new.paid_at is distinct from old.paid_at
      or new.paid_amount_sar is distinct from old.paid_amount_sar
      or new.payment_method is distinct from old.payment_method)
     and current_user in ('anon', 'authenticated') then
    raise exception 'PAYMENT_RPC_REQUIRED' using errcode = '42501';
  end if;

  if private.salon_role(old.salon_id) = 'specialist'
     and (new.barber_id is distinct from old.barber_id
          or new.starts_at is distinct from old.starts_at
          or new.ends_at is distinct from old.ends_at) then
    raise exception 'SPECIALIST_CANNOT_RESCHEDULE' using errcode = '42501';
  end if;

  if new.salon_id is distinct from old.salon_id
    or new.service_id is distinct from old.service_id
    or new.customer_name is distinct from old.customer_name
    or new.customer_phone is distinct from old.customer_phone
    or new.service_name_ar_snapshot is distinct from old.service_name_ar_snapshot
    or new.service_name_en_snapshot is distinct from old.service_name_en_snapshot
    or new.price_sar_snapshot is distinct from old.price_sar_snapshot
    or new.duration_minutes_snapshot is distinct from old.duration_minutes_snapshot
    or new.source is distinct from old.source then
    raise exception 'APPOINTMENT_IDENTITY_FIELDS_IMMUTABLE' using errcode = '22023';
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'pending' and new.status in ('confirmed','cancelled','reschedule_requested'))
      or (old.status = 'confirmed' and new.status in ('completed','cancelled','no_show','reschedule_requested'))
      or (old.status = 'reschedule_requested' and new.status in ('confirmed','cancelled'))
    ) then
      raise exception 'INVALID_APPOINTMENT_STATUS_TRANSITION' using errcode = '22023';
    end if;
  end if;

  if (new.starts_at is distinct from old.starts_at
      or new.ends_at is distinct from old.ends_at
      or new.barber_id is distinct from old.barber_id)
      and not (new.status = 'confirmed' and old.status in ('confirmed','reschedule_requested')) then
    raise exception 'RESCHEDULE_REQUIRES_CONFIRMED_STATUS' using errcode = '22023';
  end if;

  return new;
end;
$function$;

revoke all on function private.guard_appointment_update() from public, anon, authenticated;

drop trigger if exists appointments_guard_update on public.appointments;
create trigger appointments_guard_update
  before update on public.appointments
  for each row execute function private.guard_appointment_update();

-- Appointments were added to Realtime in 20261016040234 for the owner
-- sound listener. Row payloads would now bypass the payment-column grants
-- and specialist scoping, so they leave the publication; the studio
-- listens to notifications instead (which stay published).
do $$
begin
  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'appointments'
  ) then
    alter publication supabase_realtime drop table public.appointments;
  end if;
end $$;

-- Specialist appointment notifications. Choice: an additional trigger
-- instead of redefining the two existing fan-outs (the public booking RPC
-- request_salon_appointment_internal, batch 1, inserts appointment_created
-- for owner/manager/receptionist; private.notify_appointment_lifecycle,
-- 20261016042937, inserts appointment_updated for the same roles on status
-- change). Copying those bodies here would duplicate a ~200-line booking
-- RPC that must stay in sync. This trigger only adds the one missing
-- recipient: the active specialist linked to the appointment's barber.
-- No duplicates: it inserts solely for role='specialist', a set disjoint
-- from owner/manager/receptionist, and salon_members is unique on
-- (salon_id, user_id), so a user cannot hold both a specialist row and an
-- owner/manager/receptionist row in the same salon; the NOT EXISTS guard
-- below keeps that true even if the uniqueness ever changes, and a second
-- appointment_created for the same user/appointment is refused outright.
-- The actor is excluded (a specialist completing their own appointment
-- does not notify themselves; public bookings and lazy expiry have no
-- actor, so the specialist is still notified). Reassignment to a barber
-- notifies the newly linked specialist as appointment_updated.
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
    v_kind := 'appointment_updated';
  else
    return new;
  end if;

  insert into public.notifications
    (salon_id, user_id, kind, title, body, appointment_id, payload)
  select new.salon_id, sm.user_id, v_kind, v_kind, v_kind, new.id,
    jsonb_build_object(
      'appointment_id', new.id,
      'status', new.status,
      'customer_name', new.customer_name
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
    );

  return new;
end;
$function$;

revoke all on function private.notify_specialist_appointment()
  from public, anon, authenticated;

drop trigger if exists appointments_notify_specialist on public.appointments;
create trigger appointments_notify_specialist
  after insert or update of status, barber_id on public.appointments
  for each row execute function private.notify_specialist_appointment();

-- Payment audit trail: every record/clear through the RPC, with before and
-- after snapshots. Private schema, no API access at all.
create table if not exists private.appointment_payment_events (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons (id) on delete cascade,
  appointment_id uuid not null,
  actor_user_id uuid references auth.users (id) on delete set null,
  previous_state jsonb not null,
  new_state jsonb not null,
  created_at timestamptz not null default now(),
  foreign key (salon_id, appointment_id)
    references public.appointments (salon_id, id) on delete cascade
);
create index if not exists appointment_payment_events_appointment_idx
  on private.appointment_payment_events (salon_id, appointment_id, created_at desc);
alter table private.appointment_payment_events enable row level security;
revoke all on table private.appointment_payment_events from public, anon, authenticated;

-- Read payment state for appointments of a salon. Owner/manager/
-- receptionist only — specialists never see payment fields. With
-- p_appointment_ids null, returns the 1000 most recent appointments.
create or replace function private.get_appointment_payments(
  p_salon_id uuid,
  p_appointment_ids uuid[] default null
)
returns table (
  appointment_id uuid,
  is_paid boolean,
  paid_at timestamptz,
  paid_amount_sar numeric,
  payment_method text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if (select auth.uid()) is null
     or coalesce(private.salon_role(p_salon_id), '') not in ('owner', 'manager', 'receptionist') then
    raise exception 'PAYMENT_ACCESS_REQUIRED' using errcode = '42501';
  end if;
  return query
  select a.id, a.is_paid, a.paid_at, a.paid_amount_sar, a.payment_method
  from public.appointments a
  where a.salon_id = p_salon_id
    and (p_appointment_ids is null or a.id = any (p_appointment_ids))
  order by a.starts_at desc
  limit 1000;
end;
$function$;

create or replace function public.get_appointment_payments(
  p_salon_id uuid,
  p_appointment_ids uuid[] default null
)
returns table (
  appointment_id uuid,
  is_paid boolean,
  paid_at timestamptz,
  paid_amount_sar numeric,
  payment_method text
)
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select * from private.get_appointment_payments(p_salon_id, p_appointment_ids);
$wrapper$;

revoke all on function private.get_appointment_payments(uuid, uuid[]) from public, anon;
grant execute on function private.get_appointment_payments(uuid, uuid[]) to authenticated;
revoke all on function public.get_appointment_payments(uuid, uuid[]) from public, anon;
grant execute on function public.get_appointment_payments(uuid, uuid[]) to authenticated;

-- Record (or clear) payment on a completed appointment, with audit.
-- Owner/manager/receptionist only. Amount defaults to the appointment's
-- price snapshot; paid_at defaults to now. Clearing (p_is_paid = false)
-- nulls amount/method/paid_at. Returns the new payment state as jsonb.
create or replace function private.record_appointment_payment(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_is_paid boolean,
  p_paid_amount_sar numeric default null,
  p_payment_method text default null,
  p_paid_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_appt public.appointments%rowtype;
  v_amount numeric;
  v_previous jsonb;
  v_new jsonb;
begin
  if (select auth.uid()) is null
     or coalesce(private.salon_role(p_salon_id), '') not in ('owner', 'manager', 'receptionist') then
    raise exception 'PAYMENT_ACCESS_REQUIRED' using errcode = '42501';
  end if;
  if p_is_paid is null then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;

  select * into v_appt
  from public.appointments a
  where a.id = p_appointment_id and a.salon_id = p_salon_id
  for update;
  if not found then
    raise exception 'APPOINTMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_appt.status <> 'completed' then
    raise exception 'PAYMENT_REQUIRES_COMPLETED' using errcode = '22023';
  end if;

  if p_is_paid then
    v_amount := coalesce(p_paid_amount_sar, v_appt.price_sar_snapshot);
    if v_amount is null or v_amount < 0 then
      raise exception 'INVALID_PAYMENT_AMOUNT' using errcode = '22023';
    end if;
    if p_payment_method is null
       or p_payment_method not in ('cash', 'card', 'transfer') then
      raise exception 'INVALID_PAYMENT_METHOD' using errcode = '22023';
    end if;
  end if;

  v_previous := jsonb_build_object(
    'is_paid', v_appt.is_paid,
    'paid_at', v_appt.paid_at,
    'paid_amount_sar', v_appt.paid_amount_sar,
    'payment_method', v_appt.payment_method
  );

  update public.appointments
  set is_paid = p_is_paid,
      paid_at = case when p_is_paid then coalesce(p_paid_at, now()) else null end,
      paid_amount_sar = case when p_is_paid then v_amount else null end,
      payment_method = case when p_is_paid then p_payment_method else null end,
      updated_at = now()
  where id = p_appointment_id and salon_id = p_salon_id
  returning jsonb_build_object(
    'appointment_id', id,
    'is_paid', is_paid,
    'paid_at', paid_at,
    'paid_amount_sar', paid_amount_sar,
    'payment_method', payment_method
  ) into v_new;

  insert into private.appointment_payment_events (
    salon_id, appointment_id, actor_user_id, previous_state, new_state
  ) values (
    p_salon_id, p_appointment_id, (select auth.uid()), v_previous, v_new
  );

  return v_new;
end;
$function$;

create or replace function public.record_appointment_payment(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_is_paid boolean,
  p_paid_amount_sar numeric default null,
  p_payment_method text default null,
  p_paid_at timestamptz default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.record_appointment_payment(
    p_salon_id, p_appointment_id, p_is_paid,
    p_paid_amount_sar, p_payment_method, p_paid_at);
$wrapper$;

revoke all on function private.record_appointment_payment(uuid, uuid, boolean, numeric, text, timestamptz)
  from public, anon;
grant execute on function private.record_appointment_payment(uuid, uuid, boolean, numeric, text, timestamptz)
  to authenticated;
revoke all on function public.record_appointment_payment(uuid, uuid, boolean, numeric, text, timestamptz)
  from public, anon;
grant execute on function public.record_appointment_payment(uuid, uuid, boolean, numeric, text, timestamptz)
  to authenticated;

-- Revenue: the three existing functions (verified signatures from
-- 20261015061605 / 20261015231151 / 20261016042920) only check membership,
-- so receptionists/specialists could read revenue. Direct execute is
-- revoked; get_salon_revenue_stats_v2 re-checks manager+ and then calls
-- the existing aggregate, so numbers stay identical.
revoke all on function public.get_salon_revenue_stats(uuid, date, date)
  from public, anon, authenticated;
revoke all on function public.get_salon_revenue_stats_base(uuid, date, date)
  from public, anon, authenticated;
revoke all on function public.get_salon_analytics_details(uuid, date, date)
  from public, anon, authenticated;

create or replace function private.get_salon_revenue_stats_v2(
  p_salon_id uuid,
  p_from date default (date_trunc('month', now() at time zone 'Asia/Riyadh')::date),
  p_to date default ((date_trunc('month', now() at time zone 'Asia/Riyadh') + interval '1 month - 1 day')::date)
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if (select auth.uid()) is null or not private.is_salon_manager(p_salon_id) then
    raise exception 'SALON_MANAGER_REQUIRED' using errcode = '42501';
  end if;
  return public.get_salon_revenue_stats(p_salon_id, p_from, p_to);
end;
$function$;

create or replace function public.get_salon_revenue_stats_v2(
  p_salon_id uuid,
  p_from date default (date_trunc('month', now() at time zone 'Asia/Riyadh')::date),
  p_to date default ((date_trunc('month', now() at time zone 'Asia/Riyadh') + interval '1 month - 1 day')::date)
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select private.get_salon_revenue_stats_v2(p_salon_id, p_from, p_to);
$wrapper$;

revoke all on function private.get_salon_revenue_stats_v2(uuid, date, date) from public, anon;
grant execute on function private.get_salon_revenue_stats_v2(uuid, date, date) to authenticated;
revoke all on function public.get_salon_revenue_stats_v2(uuid, date, date) from public, anon;
grant execute on function public.get_salon_revenue_stats_v2(uuid, date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Team invitations + owner-only member management
-- ---------------------------------------------------------------------------
-- Invitations are copy-link tokens the owner sends themselves (WhatsApp,
-- email, in person). No email is sent by the platform, and the UI must
-- never claim one was. Only the sha256 hash of the 64-hex token is stored;
-- the token itself is returned exactly once, at creation.
create table if not exists private.salon_invitations (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references public.salons (id) on delete cascade,
  email_normalized text not null
    check (length(email_normalized) between 3 and 254
           and email_normalized = lower(email_normalized)
           and email_normalized ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  role text not null check (role in ('manager', 'receptionist', 'specialist')),
  barber_id uuid,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid references auth.users (id) on delete set null,
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (role <> 'specialist' or barber_id is not null),
  check (accepted_at is null or revoked_at is null),
  foreign key (salon_id, barber_id)
    references public.barbers (salon_id, id) on delete restrict
);
-- One pending invitation per email per salon (create revokes the previous
-- pending one first, including an expired-but-unrevoked row).
create unique index if not exists salon_invitations_pending_email_idx
  on private.salon_invitations (salon_id, email_normalized)
  where accepted_at is null and revoked_at is null;
create index if not exists salon_invitations_salon_created_idx
  on private.salon_invitations (salon_id, created_at desc);
alter table private.salon_invitations enable row level security;
revoke all on table private.salon_invitations from public, anon, authenticated;

-- Create an invitation. Owner only. Returns jsonb
-- {invitation_id, token, email, role, barber_id, expires_at}; the token is
-- shown once and never stored. At most 20 invitations per salon per day.
create or replace function private.create_salon_invitation(
  p_salon_id uuid,
  p_email text,
  p_role text,
  p_barber_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_token text;
  v_invitation private.salon_invitations%rowtype;
begin
  if (select auth.uid()) is null or not private.is_salon_owner(p_salon_id) then
    raise exception 'SALON_OWNER_REQUIRED' using errcode = '42501';
  end if;
  if length(v_email) not between 3 and 254
     or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'INVALID_INVITATION_EMAIL' using errcode = '22023';
  end if;
  if p_role is null or p_role not in ('manager', 'receptionist', 'specialist') then
    raise exception 'INVALID_INVITATION_ROLE' using errcode = '22023';
  end if;
  if p_role = 'specialist' and p_barber_id is null then
    raise exception 'SPECIALIST_BARBER_REQUIRED' using errcode = '22023';
  end if;
  if p_barber_id is not null and not exists (
    select 1 from public.barbers b
    where b.id = p_barber_id and b.salon_id = p_salon_id
  ) then
    raise exception 'BARBER_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('menuun:invitations:' || p_salon_id::text, 0));

  if (select count(*) from private.salon_invitations i
      where i.salon_id = p_salon_id
        and i.created_at > now() - interval '1 day') >= 20 then
    raise exception 'INVITATION_RATE_LIMITED' using errcode = '54000';
  end if;

  if exists (
    select 1
    from public.salon_members sm
    join auth.users u on u.id = sm.user_id
    where sm.salon_id = p_salon_id
      and sm.is_active
      and lower(u.email) = v_email
  ) then
    raise exception 'ALREADY_MEMBER' using errcode = '22023';
  end if;

  if p_barber_id is not null and (
    exists (
      select 1 from public.salon_members sm
      where sm.salon_id = p_salon_id and sm.barber_id = p_barber_id
    )
    or exists (
      select 1 from private.salon_invitations i
      where i.salon_id = p_salon_id
        and i.barber_id = p_barber_id
        and i.accepted_at is null
        and i.revoked_at is null
        and i.expires_at > now()
        and i.email_normalized <> v_email
    )
  ) then
    raise exception 'BARBER_ALREADY_LINKED' using errcode = '22023';
  end if;

  -- Re-inviting the same email replaces its pending invitation.
  update private.salon_invitations
  set revoked_at = now()
  where salon_id = p_salon_id
    and email_normalized = v_email
    and accepted_at is null
    and revoked_at is null;

  v_token := encode(
    pg_catalog.sha256(convert_to(
      gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')),
    'hex');

  insert into private.salon_invitations (
    salon_id, email_normalized, role, barber_id, token_hash, created_by
  ) values (
    p_salon_id, v_email, p_role, p_barber_id,
    encode(pg_catalog.sha256(convert_to(v_token, 'UTF8')), 'hex'),
    (select auth.uid())
  )
  returning * into v_invitation;

  return jsonb_build_object(
    'invitation_id', v_invitation.id,
    'token', v_token,
    'email', v_invitation.email_normalized,
    'role', v_invitation.role,
    'barber_id', v_invitation.barber_id,
    'expires_at', v_invitation.expires_at
  );
end;
$function$;

create or replace function public.create_salon_invitation(
  p_salon_id uuid,
  p_email text,
  p_role text,
  p_barber_id uuid default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.create_salon_invitation(p_salon_id, p_email, p_role, p_barber_id);
$wrapper$;

revoke all on function private.create_salon_invitation(uuid, text, text, uuid) from public, anon;
grant execute on function private.create_salon_invitation(uuid, text, text, uuid) to authenticated;
revoke all on function public.create_salon_invitation(uuid, text, text, uuid) from public, anon;
grant execute on function public.create_salon_invitation(uuid, text, text, uuid) to authenticated;

-- Owner-only invitation list (newest 100). Status is derived so expired
-- pending rows read as 'expired' without a cleanup job.
create or replace function private.list_salon_invitations(p_salon_id uuid)
returns table (
  invitation_id uuid,
  email text,
  role text,
  barber_id uuid,
  status text,
  expires_at timestamptz,
  created_at timestamptz,
  accepted_at timestamptz,
  revoked_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if (select auth.uid()) is null or not private.is_salon_owner(p_salon_id) then
    raise exception 'SALON_OWNER_REQUIRED' using errcode = '42501';
  end if;
  return query
  select
    i.id,
    i.email_normalized,
    i.role,
    i.barber_id,
    case
      when i.accepted_at is not null then 'accepted'
      when i.revoked_at is not null then 'revoked'
      when i.expires_at <= now() then 'expired'
      else 'pending'
    end,
    i.expires_at,
    i.created_at,
    i.accepted_at,
    i.revoked_at
  from private.salon_invitations i
  where i.salon_id = p_salon_id
  order by i.created_at desc
  limit 100;
end;
$function$;

create or replace function public.list_salon_invitations(p_salon_id uuid)
returns table (
  invitation_id uuid,
  email text,
  role text,
  barber_id uuid,
  status text,
  expires_at timestamptz,
  created_at timestamptz,
  accepted_at timestamptz,
  revoked_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select * from private.list_salon_invitations(p_salon_id);
$wrapper$;

revoke all on function private.list_salon_invitations(uuid) from public, anon;
grant execute on function private.list_salon_invitations(uuid) to authenticated;
revoke all on function public.list_salon_invitations(uuid) from public, anon;
grant execute on function public.list_salon_invitations(uuid) to authenticated;

-- Revoke a pending invitation. Returns false when it was already accepted
-- or revoked; raises when it does not belong to this salon.
create or replace function private.revoke_salon_invitation(
  p_salon_id uuid,
  p_invitation_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_updated integer;
begin
  if (select auth.uid()) is null or not private.is_salon_owner(p_salon_id) then
    raise exception 'SALON_OWNER_REQUIRED' using errcode = '42501';
  end if;
  if not exists (
    select 1 from private.salon_invitations i
    where i.id = p_invitation_id and i.salon_id = p_salon_id
  ) then
    raise exception 'INVITATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  update private.salon_invitations
  set revoked_at = now()
  where id = p_invitation_id
    and salon_id = p_salon_id
    and accepted_at is null
    and revoked_at is null;
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$function$;

create or replace function public.revoke_salon_invitation(
  p_salon_id uuid,
  p_invitation_id uuid
)
returns boolean
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.revoke_salon_invitation(p_salon_id, p_invitation_id);
$wrapper$;

revoke all on function private.revoke_salon_invitation(uuid, uuid) from public, anon;
grant execute on function private.revoke_salon_invitation(uuid, uuid) to authenticated;
revoke all on function public.revoke_salon_invitation(uuid, uuid) from public, anon;
grant execute on function public.revoke_salon_invitation(uuid, uuid) to authenticated;

-- Public preview for the /invite page. Callable signed-out so the invitee
-- sees which salon/role the link is for before creating an account. The
-- email is masked; an unknown/malformed token reveals nothing but
-- {status: 'invalid'}. The 256-bit token makes enumeration infeasible.
create or replace function private.get_invitation_preview(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_invitation private.salon_invitations%rowtype;
  v_salon public.salons%rowtype;
  v_barber_name text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into v_invitation
  from private.salon_invitations i
  where i.token_hash = encode(pg_catalog.sha256(convert_to(p_token, 'UTF8')), 'hex');
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;

  select * into v_salon from public.salons s where s.id = v_invitation.salon_id;
  if v_invitation.barber_id is not null then
    select b.display_name into v_barber_name
    from public.barbers b where b.id = v_invitation.barber_id;
  end if;

  return jsonb_build_object(
    'status', case
      when v_invitation.accepted_at is not null then 'accepted'
      when v_invitation.revoked_at is not null then 'revoked'
      when v_invitation.expires_at <= now() then 'expired'
      else 'pending'
    end,
    'salon_name_ar', v_salon.name_ar,
    'salon_name_en', v_salon.name_en,
    'salon_slug', v_salon.slug,
    'role', v_invitation.role,
    'barber_name', v_barber_name,
    'email_masked',
      left(split_part(v_invitation.email_normalized, '@', 1), 1)
      || '***@' || split_part(v_invitation.email_normalized, '@', 2),
    'expires_at', v_invitation.expires_at
  );
end;
$function$;

create or replace function public.get_invitation_preview(p_token text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select private.get_invitation_preview(p_token);
$wrapper$;

revoke all on function private.get_invitation_preview(text) from public;
grant execute on function private.get_invitation_preview(text) to anon, authenticated;
revoke all on function public.get_invitation_preview(text) from public;
grant execute on function public.get_invitation_preview(text) to anon, authenticated;

-- Accept an invitation. The signed-in account's confirmed email must match
-- the invited email. Single use under a row lock; every failure path
-- leaves the invitation unconsumed (including ALREADY_MEMBER), so the
-- invitee can fix the problem and retry with the same link. Accepting
-- again as the same user who already accepted is idempotent.
create or replace function private.accept_salon_invitation(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_email text;
  v_confirmed_at timestamptz;
  v_invitation private.salon_invitations%rowtype;
  v_member public.salon_members%rowtype;
begin
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED' using errcode = '28000';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'INVITATION_INVALID' using errcode = '22023';
  end if;

  select * into v_invitation
  from private.salon_invitations i
  where i.token_hash = encode(pg_catalog.sha256(convert_to(p_token, 'UTF8')), 'hex')
  for update;
  if not found then
    raise exception 'INVITATION_INVALID' using errcode = '22023';
  end if;
  if v_invitation.accepted_at is not null then
    if v_invitation.accepted_by = v_user_id then
      return jsonb_build_object(
        'salon_id', v_invitation.salon_id,
        'role', v_invitation.role,
        'already_member', true
      );
    end if;
    raise exception 'INVITATION_USED' using errcode = '22023';
  end if;
  if v_invitation.revoked_at is not null then
    raise exception 'INVITATION_REVOKED' using errcode = '22023';
  end if;
  if v_invitation.expires_at <= now() then
    raise exception 'INVITATION_EXPIRED' using errcode = '22023';
  end if;

  select lower(u.email), u.email_confirmed_at into v_email, v_confirmed_at
  from auth.users u
  where u.id = v_user_id;
  if v_confirmed_at is null then
    raise exception 'EMAIL_NOT_CONFIRMED' using errcode = '22023';
  end if;
  if v_email is distinct from v_invitation.email_normalized then
    raise exception 'INVITATION_EMAIL_MISMATCH' using errcode = '22023';
  end if;

  select * into v_member
  from public.salon_members sm
  where sm.salon_id = v_invitation.salon_id and sm.user_id = v_user_id
  for update;
  if found and v_member.is_active then
    raise exception 'ALREADY_MEMBER' using errcode = '22023';
  end if;

  if v_invitation.barber_id is not null and exists (
    select 1 from public.salon_members sm
    where sm.salon_id = v_invitation.salon_id
      and sm.barber_id = v_invitation.barber_id
      and sm.user_id <> v_user_id
  ) then
    raise exception 'BARBER_ALREADY_LINKED' using errcode = '22023';
  end if;

  if found then
    -- A deactivated member is reactivated with the invited role.
    update public.salon_members
    set role = v_invitation.role,
        barber_id = coalesce(v_invitation.barber_id, barber_id),
        is_active = true
    where id = v_member.id
    returning * into v_member;
  else
    insert into public.salon_members (salon_id, user_id, role, barber_id)
    values (v_invitation.salon_id, v_user_id, v_invitation.role, v_invitation.barber_id)
    returning * into v_member;
  end if;

  update private.salon_invitations
  set accepted_at = now(), accepted_by = v_user_id
  where id = v_invitation.id;

  perform private.notify_salon_members(
    v_invitation.salon_id,
    'team_invitation_accepted',
    jsonb_build_object(
      'member_id', v_member.id,
      'member_user_id', v_user_id,
      'role', v_invitation.role
    ),
    array['owner', 'manager'],
    v_user_id
  );

  return jsonb_build_object(
    'salon_id', v_invitation.salon_id,
    'member_id', v_member.id,
    'role', v_invitation.role,
    'already_member', false
  );
end;
$function$;

create or replace function public.accept_salon_invitation(p_token text)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.accept_salon_invitation(p_token);
$wrapper$;

revoke all on function private.accept_salon_invitation(text) from public, anon;
grant execute on function private.accept_salon_invitation(text) to authenticated;
revoke all on function public.accept_salon_invitation(text) from public, anon;
grant execute on function public.accept_salon_invitation(text) to authenticated;

-- Member list for the team tab. Any active member may see who is on the
-- team; email addresses are returned only to the owner.
create or replace function private.list_salon_members(p_salon_id uuid)
returns table (
  member_id uuid,
  user_id uuid,
  email text,
  display_name text,
  role text,
  barber_id uuid,
  is_active boolean,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_is_owner boolean;
begin
  if (select auth.uid()) is null or not private.is_salon_member(p_salon_id) then
    raise exception 'SALON_MEMBER_REQUIRED' using errcode = '42501';
  end if;
  v_is_owner := private.is_salon_owner(p_salon_id);
  return query
  select
    sm.id,
    sm.user_id,
    case when v_is_owner then u.email::text else null end,
    b.display_name,
    sm.role,
    sm.barber_id,
    sm.is_active,
    sm.created_at
  from public.salon_members sm
  left join auth.users u on u.id = sm.user_id
  left join public.barbers b on b.id = sm.barber_id
  where sm.salon_id = p_salon_id
  order by
    case sm.role
      when 'owner' then 0
      when 'manager' then 1
      when 'receptionist' then 2
      else 3
    end,
    sm.created_at;
end;
$function$;

create or replace function public.list_salon_members(p_salon_id uuid)
returns table (
  member_id uuid,
  user_id uuid,
  email text,
  display_name text,
  role text,
  barber_id uuid,
  is_active boolean,
  created_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select * from private.list_salon_members(p_salon_id);
$wrapper$;

revoke all on function private.list_salon_members(uuid) from public, anon;
grant execute on function private.list_salon_members(uuid) to authenticated;
revoke all on function public.list_salon_members(uuid) from public, anon;
grant execute on function public.list_salon_members(uuid) to authenticated;

-- Change a member's role. Owner only; the owner row itself is untouchable
-- and 'owner' is never assignable. p_barber_id null keeps the existing
-- profile link; specialist requires an effective link. The member is
-- notified (team_role_changed) when the role actually changes.
create or replace function private.set_member_role(
  p_salon_id uuid,
  p_member_id uuid,
  p_role text,
  p_barber_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_member public.salon_members%rowtype;
  v_barber_id uuid;
begin
  if (select auth.uid()) is null or not private.is_salon_owner(p_salon_id) then
    raise exception 'SALON_OWNER_REQUIRED' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('manager', 'receptionist', 'specialist') then
    raise exception 'INVALID_MEMBER_ROLE' using errcode = '22023';
  end if;

  select * into v_member
  from public.salon_members sm
  where sm.id = p_member_id and sm.salon_id = p_salon_id
  for update;
  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_member.role = 'owner' then
    raise exception 'OWNER_PROTECTED' using errcode = '42501';
  end if;

  v_barber_id := coalesce(p_barber_id, v_member.barber_id);
  if p_role = 'specialist' and v_barber_id is null then
    raise exception 'SPECIALIST_BARBER_REQUIRED' using errcode = '22023';
  end if;
  if v_barber_id is not null then
    if not exists (
      select 1 from public.barbers b
      where b.id = v_barber_id and b.salon_id = p_salon_id
    ) then
      raise exception 'BARBER_NOT_FOUND' using errcode = 'P0002';
    end if;
    if exists (
      select 1 from public.salon_members sm
      where sm.salon_id = p_salon_id
        and sm.barber_id = v_barber_id
        and sm.id <> p_member_id
    ) then
      raise exception 'BARBER_ALREADY_LINKED' using errcode = '22023';
    end if;
  end if;

  update public.salon_members
  set role = p_role, barber_id = v_barber_id
  where id = p_member_id and salon_id = p_salon_id;

  if v_member.role is distinct from p_role then
    insert into public.notifications (salon_id, user_id, kind, title, body, payload)
    values (
      p_salon_id,
      v_member.user_id,
      'team_role_changed',
      'team_role_changed',
      'team_role_changed',
      jsonb_build_object(
        'salon_id', p_salon_id,
        'member_id', p_member_id,
        'old_role', v_member.role,
        'new_role', p_role
      )
    );
  end if;

  return jsonb_build_object(
    'member_id', p_member_id,
    'role', p_role,
    'barber_id', v_barber_id
  );
end;
$function$;

create or replace function public.set_member_role(
  p_salon_id uuid,
  p_member_id uuid,
  p_role text,
  p_barber_id uuid default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.set_member_role(p_salon_id, p_member_id, p_role, p_barber_id);
$wrapper$;

revoke all on function private.set_member_role(uuid, uuid, text, uuid) from public, anon;
grant execute on function private.set_member_role(uuid, uuid, text, uuid) to authenticated;
revoke all on function public.set_member_role(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.set_member_role(uuid, uuid, text, uuid) to authenticated;

-- Activate/deactivate a member. Owner only, owner row untouchable.
-- Deactivation immediately revokes studio access (every helper and policy
-- checks is_active) without deleting history.
create or replace function private.set_member_active(
  p_salon_id uuid,
  p_member_id uuid,
  p_is_active boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_member public.salon_members%rowtype;
begin
  if (select auth.uid()) is null or not private.is_salon_owner(p_salon_id) then
    raise exception 'SALON_OWNER_REQUIRED' using errcode = '42501';
  end if;
  if p_is_active is null then
    raise exception 'INVALID_MEMBER_STATE' using errcode = '22023';
  end if;
  select * into v_member
  from public.salon_members sm
  where sm.id = p_member_id and sm.salon_id = p_salon_id
  for update;
  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_member.role = 'owner' then
    raise exception 'OWNER_PROTECTED' using errcode = '42501';
  end if;
  update public.salon_members
  set is_active = p_is_active
  where id = p_member_id and salon_id = p_salon_id;
  return p_is_active;
end;
$function$;

create or replace function public.set_member_active(
  p_salon_id uuid,
  p_member_id uuid,
  p_is_active boolean
)
returns boolean
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.set_member_active(p_salon_id, p_member_id, p_is_active);
$wrapper$;

revoke all on function private.set_member_active(uuid, uuid, boolean) from public, anon;
grant execute on function private.set_member_active(uuid, uuid, boolean) to authenticated;
revoke all on function public.set_member_active(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_member_active(uuid, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Notification locale + kinds + recipient-only reads
-- ---------------------------------------------------------------------------
-- Per-user studio language, stored server-side so notifications can be
-- stamped with the recipient's locale at insert time.
create table if not exists private.user_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  locale text not null default 'ar' check (locale in ('ar', 'en')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.user_profiles enable row level security;
revoke all on table private.user_profiles from public, anon, authenticated;

create or replace function private.get_my_locale()
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    (select p.locale from private.user_profiles p
     where p.user_id = (select auth.uid())),
    'ar');
$function$;

create or replace function public.get_my_locale()
returns text
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select private.get_my_locale();
$wrapper$;

revoke all on function private.get_my_locale() from public, anon;
grant execute on function private.get_my_locale() to authenticated;
revoke all on function public.get_my_locale() from public, anon;
grant execute on function public.get_my_locale() to authenticated;

create or replace function private.set_my_locale(p_locale text)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (select auth.uid()) is null then
    raise exception 'AUTH_REQUIRED' using errcode = '28000';
  end if;
  if p_locale is null or p_locale not in ('ar', 'en') then
    raise exception 'INVALID_LOCALE' using errcode = '22023';
  end if;
  insert into private.user_profiles (user_id, locale)
  values ((select auth.uid()), p_locale)
  on conflict (user_id) do update
    set locale = excluded.locale, updated_at = now();
  return p_locale;
end;
$function$;

create or replace function public.set_my_locale(p_locale text)
returns text
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.set_my_locale(p_locale);
$wrapper$;

revoke all on function private.set_my_locale(text) from public, anon;
grant execute on function private.set_my_locale(text) to authenticated;
revoke all on function public.set_my_locale(text) from public, anon;
grant execute on function public.set_my_locale(text) to authenticated;

-- Notifications carry the recipient's locale; old rows keep null and the
-- UI falls back to the viewer's current language for them.
alter table public.notifications
  add column if not exists locale text;
alter table public.notifications
  drop constraint if exists notifications_locale_check;
alter table public.notifications
  add constraint notifications_locale_check
  check (locale is null or locale in ('ar', 'en'));

-- Widen the kind check (foundation constraint notifications_kind_check)
-- with the batch-2 team/slug kinds.
alter table public.notifications
  drop constraint if exists notifications_kind_check;
alter table public.notifications
  add constraint notifications_kind_check
  check (kind in (
    'appointment_created', 'appointment_updated', 'site_published',
    'system', 'team_invitation_accepted', 'team_role_changed',
    'slug_changed'
  ));

-- Recipient-only reads. Verified existing read policies:
-- notifications_read_recipient_or_manager (foundation, re-bound in
-- 20261012181421) and notifications_read_salon_members (20261015061605,
-- never dropped — any member could read everyone's notifications).
-- Both go; only the recipient reads a notification now.
drop policy if exists notifications_read_recipient_or_manager on public.notifications;
drop policy if exists notifications_read_salon_members on public.notifications;
drop policy if exists notifications_read_recipient on public.notifications;
create policy notifications_read_recipient
  on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));

-- Marking read stays recipient-only and read_at-only.
drop policy if exists notifications_update_salon_members on public.notifications;
drop policy if exists notifications_update_recipient on public.notifications;
create policy notifications_update_recipient
  on public.notifications for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.notifications from anon;
revoke insert, delete on public.notifications from authenticated;
revoke update on public.notifications from authenticated;
revoke update (
  id, salon_id, user_id, kind, title, body, appointment_id, read_at,
  created_at, payload, locale
) on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;

-- Normalize trigger (20261016042937) extended: stamp the recipient's
-- locale, keep title/body as the kind code for every structured kind so
-- the UI localizes from kind + payload, and always carry salon_id in the
-- payload.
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
    'team_invitation_accepted', 'team_role_changed', 'slug_changed'
  ) then
    new.title := new.kind;
    new.body := new.kind;
  end if;

  return new;
end;
$function$;

revoke all on function private.normalize_notification_payload()
  from public, anon, authenticated;

drop trigger if exists notifications_structured_payload on public.notifications;
create trigger notifications_structured_payload
  before insert on public.notifications
  for each row execute function private.normalize_notification_payload();

-- ---------------------------------------------------------------------------
-- 8. Non-public reads closed to specialists
-- ---------------------------------------------------------------------------
-- Verified current state before this section (foundation +
-- 20261012181421_security_hardening, untouched since):
--  * media_assets_read_published_or_member: ANY member (now including
--    specialists) could read non-public/inactive assets of the salon.
--  * site_settings_read_published_or_member + the authenticated column
--    grant on draft_content: any member could read the draft, and — for a
--    published salon — ANY authenticated user could, member or not,
--    because the published-row branch exposed the row and the column grant
--    exposed draft_content. RLS is row-level, so no policy can hide one
--    column while keeping published_content readable.
--  * site_revisions_read_member: any member could read revision snapshots.
-- No app code reads site_settings/site_revisions directly (publish and
-- unpublish are SECURITY DEFINER RPCs), and media-editor only reads assets
-- the owner/manager manages. So: non-public media and revisions become
-- owner/manager/receptionist reads; draft_content leaves the direct API
-- for everyone and is served to owner/manager/receptionist through the
-- role-checked RPC below (their capability is preserved, the specialist
-- and non-member leak is closed). The manager update grant/policy on
-- draft_content is unchanged.

drop policy if exists media_assets_read_published_or_member on public.media_assets;
create policy media_assets_read_published_or_member
  on public.media_assets for select to authenticated
  using (
    (is_public and is_active and exists (
      select 1 from public.salons s
      where s.id = salon_id and s.is_active and s.is_published
    ))
    or private.salon_role(salon_id) in ('owner', 'manager', 'receptionist')
  );

drop policy if exists site_revisions_read_member on public.site_revisions;
create policy site_revisions_read_member
  on public.site_revisions for select to authenticated
  using (private.salon_role(salon_id) in ('owner', 'manager', 'receptionist'));

-- Published content stays readable wherever the page is; the draft column
-- itself is revoked below, so this row policy can no longer leak it.
drop policy if exists site_settings_read_published_or_member on public.site_settings;
create policy site_settings_read_published_or_member
  on public.site_settings for select to authenticated
  using (
    exists (
      select 1 from public.salons s
      where s.id = salon_id and s.is_active and s.is_published
    )
    or private.salon_role(salon_id) in ('owner', 'manager', 'receptionist')
  );

revoke select (draft_content) on public.site_settings from anon, authenticated;

-- Draft access for the roles that work on content, checked server-side.
create or replace function private.get_site_settings_draft(p_salon_id uuid)
returns table (draft_content jsonb, published_content jsonb, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  -- coalesce: salon_role is null for non-members and null NOT IN (...) is
  -- null, not true, so the guard must not rely on it directly.
  if coalesce(private.salon_role(p_salon_id), '') not in ('owner', 'manager', 'receptionist') then
    raise exception 'SITE_SETTINGS_ACCESS_REQUIRED' using errcode = '42501';
  end if;
  return query
    select ss.draft_content, ss.published_content, ss.updated_at
    from public.site_settings ss
    where ss.salon_id = p_salon_id;
end;
$function$;

create or replace function public.get_site_settings_draft(p_salon_id uuid)
returns table (draft_content jsonb, published_content jsonb, updated_at timestamptz)
language sql
stable
security invoker
set search_path = ''
as $wrapper$
  select * from private.get_site_settings_draft(p_salon_id);
$wrapper$;

revoke all on function private.get_site_settings_draft(uuid) from public, anon;
grant execute on function private.get_site_settings_draft(uuid) to authenticated;
revoke all on function public.get_site_settings_draft(uuid) from public, anon;
grant execute on function public.get_site_settings_draft(uuid) to authenticated;

commit;
