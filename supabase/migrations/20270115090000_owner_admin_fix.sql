-- Menuun Sites / Owner admin fix (2027-01-15)
-- Apply ONLY to salons project ref kphypflbkbcvgcaupxxm. NEVER Menu_V3.
-- Root cause of «تعذر إرسال الطلب» (elite-salon, 2027-01-01): the
-- public RPC wrappers from 20270113090000 were created with UNNAMED
-- arguments, while the client calls them with named parameters
-- (p_salon_id, p_level, ...) — PostgREST cannot match named calls to
-- unnamed arguments and returns 404, so request_support (and every
-- other named-arg admin RPC) failed from the browser even though the
-- private functions work. Recreate every wrapper WITH argument names.
-- Also: support duration 48h, and admin_published_pages() for the
-- published customer pages section in /admin.

begin;

-- 1. Support duration: 24 / 48 hours / 7 days -------------------------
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
  if p_level not in ('view','edit') or p_hours not in (24, 48, 168) then
    raise exception 'INVALID_SUPPORT_REQUEST' using errcode = '22023';
  end if;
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

-- 2. Published customer pages for /admin ------------------------------
create or replace function private.admin_published_pages()
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
begin
  perform private.require_platform_admin();
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'salon_id', s.id, 'slug', s.slug, 'name_ar', s.name_ar,
      'name_en', s.name_en, 'city', s.city,
      'is_published', coalesce(s.is_published, false),
      'template_key', s.template_key,
      'owner_email', u.email,
      'owner_name', coalesce(u.raw_user_meta_data->>'full_name',
                             u.raw_user_meta_data->>'name'),
      'services_count', (select count(*) from public.services sv
        where sv.salon_id = s.id and sv.is_active),
      'bookings_count', (select count(*) from public.appointments a
        where a.salon_id = s.id),
      'created_at', s.created_at, 'updated_at', s.updated_at)
      order by coalesce(s.is_published, false) desc, s.updated_at desc),
    '[]'::jsonb)
    from public.salons s
    left join lateral (
      select sm.user_id from public.salon_members sm
      where sm.salon_id = s.id and sm.role = 'owner' and sm.is_active
      order by sm.created_at limit 1) own on true
    left join auth.users u on u.id = own.user_id);
end;
$f$;
revoke all on function private.admin_published_pages() from public, anon;
grant execute on function private.admin_published_pages() to authenticated;

-- 3. Public wrappers WITH named arguments (the actual fix) ------------
create or replace function public.admin_customers(p_search text default null)
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.admin_customers($1) $w$;
create or replace function public.admin_overview()
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.admin_overview() $w$;
create or replace function public.admin_extend_trial(
  p_salon_id uuid, p_days integer, p_reason text default null)
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.admin_extend_trial($1, $2, $3) $w$;
create or replace function public.admin_freeze_salon(p_salon_id uuid, p_reason text)
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.admin_freeze_salon($1, $2) $w$;
create or replace function public.admin_unfreeze_salon(p_salon_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.admin_unfreeze_salon($1) $w$;
create or replace function public.admin_delete_salon(p_salon_id uuid, p_confirm_name text)
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.admin_delete_salon($1, $2) $w$;
create or replace function public.admin_mark_contacted(
  p_user_id uuid, p_channel text default 'whatsapp', p_note text default null)
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.admin_mark_contacted($1, $2, $3) $w$;
create or replace function public.admin_set_customer_note(p_user_id uuid, p_note text)
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.admin_set_customer_note($1, $2) $w$;
create or replace function public.admin_mark_events_read()
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.admin_mark_events_read() $w$;
create or replace function public.register_admin_push(
  p_endpoint text, p_p256dh text, p_auth text, p_locale text default 'ar')
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.register_admin_push($1, $2, $3, $4) $w$;
create or replace function public.request_support(
  p_salon_id uuid, p_level text default 'edit',
  p_hours integer default 24, p_topic text default 'other',
  p_message text default null)
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.request_support($1, $2, $3, $4, $5) $w$;
create or replace function public.revoke_support(p_grant_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.revoke_support($1) $w$;
create or replace function public.my_support_status(p_salon_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.my_support_status($1) $w$;
create or replace function public.admin_support_inbox()
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.admin_support_inbox() $w$;
create or replace function public.my_support_salons()
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.my_support_salons() $w$;
create or replace function public.support_enter(p_grant_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.support_enter($1) $w$;
create or replace function public.admin_published_pages()
returns jsonb language sql security invoker set search_path = ''
as $w$ select private.admin_published_pages() $w$;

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
    array['support_enter','uuid'],
    array['admin_published_pages','']
  ] loop
    execute format('revoke all on function public.%I(%s) from public, anon', spec[1], spec[2]);
    execute format('grant execute on function public.%I(%s) to authenticated', spec[1], spec[2]);
  end loop;
end $do$;

-- PostgREST must reload its schema cache to see the named arguments.
notify pgrst, 'reload schema';

commit;
