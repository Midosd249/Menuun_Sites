begin;

select plan(37);

-- Batch 1 fixtures: owner + manager + a salon with no service/team/hours yet.
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('11000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'batch1-owner@example.test', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('11000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'batch1-manager@example.test', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('11000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'batch1-limit@example.test', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now())
on conflict (id) do nothing;

insert into public.salons (id, slug, name_ar, name_en, is_active, is_published, created_by)
values ('21000000-0000-4000-8000-000000000001', 'batch1-salon', 'صالون الدفعة', 'Batch One', true, false, '11000000-0000-4000-8000-000000000001')
on conflict (id) do nothing;

insert into public.salon_members (salon_id, user_id, role, is_active)
values
  ('21000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000001', 'owner', true),
  ('21000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000002', 'manager', true)
on conflict (salon_id, user_id) do nothing;

insert into public.site_settings (salon_id)
values ('21000000-0000-4000-8000-000000000001')
on conflict (salon_id) do nothing;

-- Owner protection: a manager cannot promote themselves or touch the owner.
set local role authenticated;
set local request.jwt.claim.sub = '11000000-0000-4000-8000-000000000002';
select throws_ok(
  $$update public.salon_members set role = 'owner'
    where salon_id = '21000000-0000-4000-8000-000000000001'
      and user_id = '11000000-0000-4000-8000-000000000002'$$,
  '42501', null, 'manager cannot promote themselves to owner');
select is_empty(
  $$delete from public.salon_members
    where salon_id = '21000000-0000-4000-8000-000000000001'
      and user_id = '11000000-0000-4000-8000-000000000001'
    returning id$$,
  'manager cannot delete the owner');
select throws_ok(
  $$insert into public.salon_members (salon_id, user_id, role)
    values ('21000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000002', 'owner')$$,
  '42501', null, 'second owner cannot be inserted');

-- The guard trigger also blocks deleting the owner row below RLS.
reset role;
select throws_ok(
  $$delete from public.salon_members
    where salon_id = '21000000-0000-4000-8000-000000000001'
      and user_id = '11000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'owner row cannot be deleted even bypassing RLS');

-- Reserved slug + readiness gate.
set local role authenticated;
set local request.jwt.claim.sub = '11000000-0000-4000-8000-000000000001';
select throws_ok(
  $$select public.create_salon_with_owner('admin', 'صالون محجوز', '')$$,
  '22023', null, 'reserved slug is rejected at creation');
select throws_ok(
  $$select public.publish_salon_site('21000000-0000-4000-8000-000000000001', true)$$,
  '22023', null, 'publishing an empty salon is rejected as not ready');

-- Salon limit: three creations succeed, the fourth is rejected.
set local request.jwt.claim.sub = '11000000-0000-4000-8000-000000000003';
select lives_ok($$select public.create_salon_with_owner('batch1-limit-1', 'صالون حد', '')$$,
  'first salon creation succeeds');
select lives_ok($$select public.create_salon_with_owner('batch1-limit-2', 'صالون حد', '')$$,
  'second salon creation succeeds');
select lives_ok($$select public.create_salon_with_owner('batch1-limit-3', 'صالون حد', '')$$,
  'third salon creation succeeds');
select throws_ok(
  $$select public.create_salon_with_owner('batch1-limit-4', 'صالون حد', '')$$,
  '22023', null, 'fourth salon exceeds the per-account limit');

reset role;
insert into public.services (id, salon_id, name_ar, name_en, price_sar, duration_minutes, image_url)
values ('31000000-0000-4000-8000-000000000001', '21000000-0000-4000-8000-000000000001', 'قص', 'Cut', 60, 30, 'https://example.test/cut.jpg')
on conflict (id) do nothing;
insert into public.barbers (id, salon_id, display_name)
values ('41000000-0000-4000-8000-000000000001', '21000000-0000-4000-8000-000000000001', 'حلاق')
on conflict (id) do nothing;
insert into public.business_hours (salon_id, weekday, opens_at, closes_at, is_closed)
select '21000000-0000-4000-8000-000000000001', weekday, '00:00', '23:59', false
from generate_series(0, 6) as weekday
on conflict (salon_id, weekday) do update
  set opens_at = excluded.opens_at, closes_at = excluded.closes_at, is_closed = false;

-- Consent: only the owner grants it; unpublish clears it (renewal).
set local role authenticated;
set local request.jwt.claim.sub = '11000000-0000-4000-8000-000000000002';
select throws_ok(
  $$select public.publish_salon_site('21000000-0000-4000-8000-000000000001', true)$$,
  '42501', null, 'manager cannot grant media consent');
set local request.jwt.claim.sub = '11000000-0000-4000-8000-000000000001';
select throws_ok(
  $$select public.publish_salon_site('21000000-0000-4000-8000-000000000001', false)$$,
  '22023', null, 'publishing photos without consent is rejected');
select lives_ok(
  $$select public.publish_salon_site('21000000-0000-4000-8000-000000000001', true)$$,
  'ready salon publishes with owner media consent');
select results_eq(
  $$select is_published from public.salons where id = '21000000-0000-4000-8000-000000000001'$$,
  $$values (true)$$, 'salon is published after publish RPC');
select lives_ok(
  $$select public.unpublish_salon_site('21000000-0000-4000-8000-000000000001')$$,
  'owner can unpublish');
select results_eq(
  $$select is_published from public.salons where id = '21000000-0000-4000-8000-000000000001'$$,
  $$values (false)$$, 'salon is unpublished after unpublish RPC');
reset role;
select is(
  (select media_consent_at from public.salons
   where id = '21000000-0000-4000-8000-000000000001'),
  null::timestamptz, 'unpublish clears media consent');
set local role authenticated;
set local request.jwt.claim.sub = '11000000-0000-4000-8000-000000000001';
select throws_ok(
  $$select public.publish_salon_site('21000000-0000-4000-8000-000000000001', false)$$,
  '22023', null, 'republish needs fresh consent after unpublish');
select lives_ok(
  $$select public.publish_salon_site('21000000-0000-4000-8000-000000000001', true)$$,
  'republish with fresh owner consent succeeds');

-- Consent columns are not exposed through column grants.
select ok(not has_column_privilege('anon', 'public.salons', 'media_consent_by', 'select'),
  'anon cannot select media_consent_by');
select ok(not has_column_privilege('anon', 'public.salons', 'media_consent_at', 'select'),
  'anon cannot select media_consent_at');
select ok(has_column_privilege('authenticated', 'public.salons', 'media_consent_at', 'select'),
  'authenticated can select media_consent_at');
select ok(not has_column_privilege('authenticated', 'public.salons', 'media_consent_by', 'select'),
  'authenticated cannot select media_consent_by');

-- Saudi phone forms normalize to one canonical number.
reset role;
select is(private.normalize_phone('+966 50 000 0001'), '966500000001',
  'phone +966 form normalizes');
select is(private.normalize_phone('0500000001'), '966500000001',
  'phone 05 form normalizes to the same number');
select is(private.normalize_phone('00966500000001'), '966500000001',
  'phone 00966 form normalizes to the same number');

-- Pending expiry: a stale pending request is cancelled by the slots RPC.
insert into public.appointments (
  id, salon_id, service_id, barber_id, customer_name, customer_phone,
  starts_at, ends_at, status, service_name_ar_snapshot,
  price_sar_snapshot, duration_minutes_snapshot, source, created_at
) values (
  '51000000-0000-4000-8000-000000000001',
  '21000000-0000-4000-8000-000000000001',
  '31000000-0000-4000-8000-000000000001',
  '41000000-0000-4000-8000-000000000001',
  'عميل قديم', '966500000009',
  ((current_date + 3)::timestamp + interval '12 hours') at time zone 'Asia/Riyadh',
  ((current_date + 3)::timestamp + interval '12 hours 30 minutes') at time zone 'Asia/Riyadh',
  'pending', 'قص', 60, 30, 'public_web', now() - interval '25 hours'
)
on conflict (id) do nothing;
set local role anon;
select lives_ok(
  $$select * from public.get_public_booking_slots(
      'batch1-salon', '31000000-0000-4000-8000-000000000001',
      current_date + 3, null)$$,
  'public slots RPC runs');
reset role;
select is(
  (select status from public.appointments
   where id = '51000000-0000-4000-8000-000000000001'),
  'cancelled', 'stale pending request expires to cancelled');

-- Booking flood limit counts the same phone across number formats.
insert into public.appointments (
  salon_id, service_id, barber_id, customer_name, customer_phone,
  starts_at, ends_at, status, service_name_ar_snapshot,
  price_sar_snapshot, duration_minutes_snapshot, source
)
select '21000000-0000-4000-8000-000000000001',
       '31000000-0000-4000-8000-000000000001',
       '41000000-0000-4000-8000-000000000001',
       'عميل مكرر', '966500000001',
       ((current_date + 4 + n)::timestamp + interval '12 hours') at time zone 'Asia/Riyadh',
       ((current_date + 4 + n)::timestamp + interval '12 hours 30 minutes') at time zone 'Asia/Riyadh',
       'cancelled', 'قص', 60, 30, 'public_web'
from generate_series(1, 5) as n;
set local role anon;
select throws_ok(
  $$select public.request_salon_appointment(
      'batch1-salon', '31000000-0000-4000-8000-000000000001',
      '41000000-0000-4000-8000-000000000001', 'عميل مكرر', '0500000001',
      ((current_date + 10)::timestamp + interval '12 hours') at time zone 'Asia/Riyadh',
      null)$$,
  '54000', null, 'booking flood limit applies across phone formats');

-- AI usage: capped claim inserts nothing; record needs the claim token.
reset role;
insert into private.ai_usage_events (salon_id, outcome)
select '21000000-0000-4000-8000-000000000001', 'claimed' from generate_series(1, 60);
set local role anon;
select is(public.claim_ai_usage('batch1-salon'), null::jsonb,
  'AI claim is refused at the hourly cap');
reset role;
select is(
  (select count(*)::integer from private.ai_usage_events
   where salon_id = '21000000-0000-4000-8000-000000000001'),
  60, 'refused AI claim inserts no row (no table growth, no quota burn)');
delete from private.ai_usage_events
where salon_id = '21000000-0000-4000-8000-000000000001';
set local role anon;
select ok(public.claim_ai_usage('batch1-salon') ? 'record_token',
  'AI claim returns a record token for a published salon');
select ok(
  (select not public.record_ai_usage(
      (c ->> 'usage_id')::uuid, gen_random_uuid(), 'forged', 'answered', 1)
   from (select public.claim_ai_usage('batch1-salon') as c) claim),
  'record with a forged token changes nothing');
select ok(
  (select public.record_ai_usage(
      (c ->> 'usage_id')::uuid, (c ->> 'record_token')::uuid,
      'provider', 'answered', 3)
    and not public.record_ai_usage(
      (c ->> 'usage_id')::uuid, (c ->> 'record_token')::uuid,
      'provider', 'fallback', 3)
   from (select public.claim_ai_usage('batch1-salon') as c) claim),
  'record with the claim token records exactly one final outcome');

-- Media buckets are private and only referenced public objects are readable.
reset role;
select results_eq(
  $$select public from storage.buckets where id = 'salon-public-media'$$,
  $$values (false)$$, 'salon-public-media bucket is private');
select results_eq(
  $$select public from storage.buckets where id = 'salon-public-video'$$,
  $$values (false)$$, 'salon-public-video bucket is private');

insert into storage.objects (bucket_id, name) values
  ('salon-public-media', '21000000-0000-4000-8000-000000000001/gallery/public.jpg'),
  ('salon-public-media', '21000000-0000-4000-8000-000000000001/gallery/private.jpg'),
  ('salon-public-media', '21000000-0000-4000-8000-000000000001/gallery/orphan.jpg')
on conflict do nothing;
insert into public.media_assets (
  salon_id, kind, storage_path, public_url, mime_type, byte_size,
  is_public, is_active
) values
  ('21000000-0000-4000-8000-000000000001', 'gallery',
   '21000000-0000-4000-8000-000000000001/gallery/public.jpg',
   'https://example.test/public.jpg', 'image/jpeg', 100, true, true),
  ('21000000-0000-4000-8000-000000000001', 'gallery',
   '21000000-0000-4000-8000-000000000001/gallery/private.jpg',
   'https://example.test/private.jpg', 'image/jpeg', 100, false, true)
on conflict (salon_id, storage_path) do nothing;
set local role anon;
select is(
  (select count(*)::integer from storage.objects
   where bucket_id = 'salon-public-media'
     and name like '21000000-0000-4000-8000-000000000001/gallery/%'),
  1, 'anon can read only the referenced public media object');

select * from finish();
rollback;
