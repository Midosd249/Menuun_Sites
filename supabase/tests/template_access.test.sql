begin;
select plan(17);
insert into auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('11000000-0000-4000-8000-000000000011','authenticated','authenticated','template-owner@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now()),
       ('11000000-0000-4000-8000-000000000012','authenticated','authenticated','template-nonmember@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now())
on conflict (id) do nothing;
insert into public.salons(id,slug,name_ar,name_en,is_active,is_published,created_by)
values ('21000000-0000-4000-8000-000000000011','template-access-test','صالون اختبار القالب','Template Test Salon',true,false,'11000000-0000-4000-8000-000000000011')
on conflict (id) do nothing;
insert into public.salon_members(salon_id,user_id,role,is_active)
values ('21000000-0000-4000-8000-000000000011','11000000-0000-4000-8000-000000000011','owner',true)
on conflict (salon_id,user_id) do nothing;
set local role authenticated;
set local request.jwt.claim.sub = '11000000-0000-4000-8000-000000000011';
select results_eq($$update public.salons set template_key='atelier' where id='21000000-0000-4000-8000-000000000011' returning template_key$$,$$values ('atelier'::text)$$,'owner can save atelier template');
select results_eq($$update public.salons set template_key='oasis' where id='21000000-0000-4000-8000-000000000011' returning template_key$$,$$values ('oasis'::text)$$,'owner can save oasis template');
select results_eq($$update public.salons set template_key='rose' where id='21000000-0000-4000-8000-000000000011' returning template_key$$,$$values ('rose'::text)$$,'owner can save rose template');
-- Majlis premium gate: no Growth subscription -> switching in refused.
select throws_ok($$update public.salons set template_key='majlis' where id='21000000-0000-4000-8000-000000000011'$$,'42501','TEMPLATE_PLAN_REQUIRED','owner without growth cannot save majlis template');
set local request.jwt.claim.sub = '11000000-0000-4000-8000-000000000012';
select is_empty($$update public.salons set template_key='atelier' where id='21000000-0000-4000-8000-000000000011' returning template_key$$,'non-member cannot save atelier template');
select is_empty($$update public.salons set template_key='oasis' where id='21000000-0000-4000-8000-000000000011' returning template_key$$,'non-member cannot save oasis template');
select is_empty($$update public.salons set template_key='rose' where id='21000000-0000-4000-8000-000000000011' returning template_key$$,'non-member cannot save rose template');
select is_empty($$update public.salons set template_key='majlis' where id='21000000-0000-4000-8000-000000000011' returning template_key$$,'non-member cannot save majlis template');
-- Growth active: switching into Majlis is allowed.
reset role;
insert into public.salon_subscriptions(salon_id,plan_key,status,current_period_end)
values ('21000000-0000-4000-8000-000000000011','growth','active',now()+interval '30 days')
on conflict (salon_id) do update
  set plan_key='growth',status='active',current_period_end=now()+interval '30 days';
set local role authenticated;
set local request.jwt.claim.sub = '11000000-0000-4000-8000-000000000011';
select results_eq($$update public.salons set template_key='majlis' where id='21000000-0000-4000-8000-000000000011' returning template_key$$,$$values ('majlis'::text)$$,'growth active owner can save majlis template');
-- Expire the Growth subscription: grandfather keeps Majlis (unchanged
-- re-save and unrelated edits), leaving is free, returning is refused.
reset role;
update public.salon_subscriptions
   set status='expired',current_period_end=now()-interval '1 day'
 where salon_id='21000000-0000-4000-8000-000000000011';
set local role authenticated;
set local request.jwt.claim.sub = '11000000-0000-4000-8000-000000000011';
select results_eq($$update public.salons set template_key='majlis' where id='21000000-0000-4000-8000-000000000011' returning template_key$$,$$values ('majlis'::text)$$,'grandfather: expired growth re-saves majlis unchanged');
select results_eq($$update public.salons set name_ar='صالون اختبار القالب ٢' where id='21000000-0000-4000-8000-000000000011' returning template_key$$,$$values ('majlis'::text)$$,'grandfather: expired growth edits salon while on majlis');
select results_eq($$update public.salons set template_key='atelier' where id='21000000-0000-4000-8000-000000000011' returning template_key$$,$$values ('atelier'::text)$$,'expired growth can switch away from majlis');
select throws_ok($$update public.salons set template_key='majlis' where id='21000000-0000-4000-8000-000000000011'$$,'42501','TEMPLATE_PLAN_REQUIRED','expired growth cannot switch back to majlis');
-- Platform admin (also a salon manager, so RLS lets the row through):
-- bypasses the plan gate without Growth.
reset role;
insert into auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('11000000-0000-4000-8000-000000000013','authenticated','authenticated','template-admin@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now())
on conflict (id) do nothing;
insert into private.platform_admins(user_id,note)
values ('11000000-0000-4000-8000-000000000013','template_access pgTAP')
on conflict (user_id) do nothing;
insert into public.salon_members(salon_id,user_id,role,is_active)
values ('21000000-0000-4000-8000-000000000011','11000000-0000-4000-8000-000000000013','manager',true)
on conflict (salon_id,user_id) do nothing;
set local role authenticated;
set local request.jwt.claim.sub = '11000000-0000-4000-8000-000000000013';
select results_eq($$update public.salons set template_key='majlis' where id='21000000-0000-4000-8000-000000000011' returning template_key$$,$$values ('majlis'::text)$$,'platform admin manager bypasses majlis gate');
-- INSERT: a brand-new salon has no subscription yet (trial starts
-- after insert, on the small plan), so INSERT with majlis is refused
-- even for the database owner; a free template inserts fine.
reset role;
select throws_ok($$insert into public.salons(id,slug,name_ar,name_en,is_active,is_published,created_by,template_key) values ('21000000-0000-4000-8000-000000000012','template-insert-majlis','صالون إدخال','Insert Salon',true,false,'11000000-0000-4000-8000-000000000011','majlis')$$,'42501','TEMPLATE_PLAN_REQUIRED','insert with majlis refused without growth');
select results_eq($$insert into public.salons(id,slug,name_ar,name_en,is_active,is_published,created_by,template_key) values ('21000000-0000-4000-8000-000000000012','template-insert-atelier','صالون إدخال','Insert Salon',true,false,'11000000-0000-4000-8000-000000000011','atelier') returning template_key$$,$$values ('atelier'::text)$$,'insert with free template allowed');
-- Growth trial (not only paid active) also unlocks Majlis. The
-- after-insert trigger created a small trial row; promote it.
insert into public.salon_members(salon_id,user_id,role,is_active)
values ('21000000-0000-4000-8000-000000000012','11000000-0000-4000-8000-000000000011','owner',true)
on conflict (salon_id,user_id) do nothing;
insert into public.salon_subscriptions(salon_id,plan_key,status,trial_ends_at)
values ('21000000-0000-4000-8000-000000000012','growth','trial',now()+interval '14 days')
on conflict (salon_id) do update
  set plan_key='growth',status='trial',trial_ends_at=now()+interval '14 days';
set local role authenticated;
set local request.jwt.claim.sub = '11000000-0000-4000-8000-000000000011';
select results_eq($$update public.salons set template_key='majlis' where id='21000000-0000-4000-8000-000000000012' returning template_key$$,$$values ('majlis'::text)$$,'growth trial owner can save majlis template');
reset role;
select * from finish();
rollback;
