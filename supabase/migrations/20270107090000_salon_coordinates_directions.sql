-- Menuun Sites / salon coordinates + Google Maps directions (2026-12-30)
-- Apply ONLY to the salons Supabase project ref kphypflbkbcvgcaupxxm.
-- Verify the project ref in the dashboard URL before running. Never apply
-- this to any other project (in particular not the restaurants project).
--
-- STATUS: documented only, NOT applied by the authoring agent. The code
-- shipped with it tolerates the pre-migration schema: the public page and
-- the client "my appointment" page fall back to coordinates extracted
-- from the stored google_maps_url, then to the text address, and the
-- studio coordinate fields stay honestly disabled until this lands.
--
-- Contents (additive, re-runnable):
--  1. salons.latitude / salons.longitude (both-or-neither, range-checked).
--  2. Column grants: public select (the salon location is public by
--     design, like address_ar) + authenticated update (RLS
--     salons_update_manager still restricts rows to owner/manager).
--  3. private.managed_appointment_payload gains latitude/longitude/
--     google_maps_url inside the salon object so the client manage page
--     can build a directions link. Body is otherwise byte-identical to
--     the batch-4 definition.
--
-- Deploy order: code first or migration first are both safe (see above);
-- directions become coordinate-exact once the owner saves coordinates
-- in the studio after this migration.

begin;

alter table public.salons
  add column if not exists latitude numeric(9, 6),
  add column if not exists longitude numeric(9, 6);

alter table public.salons
  drop constraint if exists salons_coordinates_pair_check;
alter table public.salons
  add constraint salons_coordinates_pair_check check (
    (latitude is null and longitude is null)
    or (
      latitude between -90 and 90
      and longitude between -180 and 180
      and not (latitude = 0 and longitude = 0)
    )
  );

-- Batch 1 replaced the table-wide select grant with column lists; extend
-- both lists with the two new public location columns.
grant select (latitude, longitude) on public.salons to anon, authenticated;

-- Studio edits coordinates directly (paste a Maps link or lat,lng; the
-- client extracts and validates before saving, the check above is the
-- server-side arbiter). RLS still restricts row updates to owner/manager.
grant update (latitude, longitude) on public.salons to authenticated;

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
      'city', v_salon.city::text,
      'latitude', v_salon.latitude,
      'longitude', v_salon.longitude,
      'google_maps_url', v_salon.google_maps_url::text),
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

commit;
