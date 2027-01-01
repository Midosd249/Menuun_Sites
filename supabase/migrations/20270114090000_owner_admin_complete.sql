-- Menuun Sites / Owner command center completion (2027-01-14)
-- Apply ONLY to salons project ref kphypflbkbcvgcaupxxm. NEVER Menu_V3.
-- Audit completion vs the agreed concept: richer customer profile
-- (bookings 30d, reviews, salons count), Push device count in the
-- overview, and deduped trial-ending/expired alerts (event + Push/email
-- to Ahmed via dispatch, notification to the salon owner).

begin;

alter table private.platform_events
  drop constraint if exists platform_events_kind_check;
alter table private.platform_events
  add constraint platform_events_kind_check check (kind in
    ('account_created','salon_created','support_requested','support_revoked',
     'salon_frozen','salon_deleted','trial_extended',
     'trial_ending','trial_expired'));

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
      'bookings_30d', (select count(*) from public.appointments a
        where a.salon_id = s.id and a.created_at > now() - interval '30 days'),
      'reviews_count', (select count(*) from public.salon_reviews r
        where r.salon_id = s.id),
      'salons_count', (select count(*) from public.salon_members sm2
        where sm2.user_id = u.id and sm2.role = 'owner' and sm2.is_active),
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
    'admin_push_devices', (select count(*) from private.admin_push_subscriptions
      where is_active),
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

create or replace function private.claim_admin_alerts(p_server_secret text)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
declare r record;
begin
  perform private.require_server_secret(p_server_secret);
  -- Trial expiry alerts (deduped): event for Ahmed + notification to owner.
  for r in
    select sub.salon_id, s.name_ar, sub.trial_ends_at,
      (select sm.user_id from public.salon_members sm
        where sm.salon_id = sub.salon_id and sm.role = 'owner'
          and sm.is_active limit 1) as owner_id,
      case when sub.trial_ends_at <= now() then 'trial_expired'
           else 'trial_ending' end as kind
    from public.salon_subscriptions sub
    join public.salons s on s.id = sub.salon_id
    where sub.status = 'trial' and sub.frozen_at is null
      and sub.trial_ends_at <= now() + interval '3 days'
      and sub.trial_ends_at > now() - interval '2 days'
  loop
    if not exists (select 1 from private.platform_events e
        where e.salon_id = r.salon_id and e.kind = r.kind
          and e.created_at > now() - interval '3 days') then
      insert into private.platform_events (kind, user_id, salon_id, payload)
      values (r.kind, r.owner_id, r.salon_id, jsonb_build_object(
        'salon_name', r.name_ar, 'trial_ends_at', r.trial_ends_at));
      if r.owner_id is not null then
        insert into public.notifications (salon_id, user_id, kind, title, body, payload)
        values (r.salon_id, r.owner_id, 'system', 'Menuun',
          case when r.kind = 'trial_expired'
            then 'انتهت تجربتك في Menuun — جدّد أو اطلب تمديداً قصيراً.'
            else 'تجربتك في Menuun تنتهي خلال 3 أيام — جدّد قبل الانتهاء.' end,
          jsonb_build_object('alert', r.kind));
      end if;
    end if;
  end loop;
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
            where kind in ('account_created','salon_created','support_requested','trial_ending','trial_expired')
              and (push_sent_at is null or email_sent_at is null)
              and created_at > now() - interval '2 days'
            order by created_at limit 20) e));
end;
$f$;

commit;
