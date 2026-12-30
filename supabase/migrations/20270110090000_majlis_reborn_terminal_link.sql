-- Menuun Sites / Majlis Reborn: honest terminal manage-link states.
-- Apply ONLY to the salons Supabase project ref kphypflbkbcvgcaupxxm.
-- Never apply to Menu_V3 / restaurants. Idempotent; NOT applied by author.
--
-- Before: reaching cancelled/completed/no_show revoked the manage token
-- immediately, so reopening the client's link said "invalid or expired"
-- even minutes after a salon cancellation with a recorded reason.
-- After: the token stays READ-ONLY until its real expiry (appointment
-- end + 48h). get_managed_appointment may resolve terminal states;
-- cancel/reschedule/slots still resolve active-only, so a terminal link
-- can view but never act. Rotation and client anonymization still
-- revoke immediately and remain indistinguishable from a bad token.
-- Privacy: appointments.cancellation_reason stays internal. Only the
-- new cancellation_reason_client (explicitly marked client-visible in
-- the studio, or the client's own words) leaves the database, plus a
-- whitelisted system code. Existing revoked tokens are NOT resurrected:
-- rotation/anonymization revocations cannot be told apart safely.
begin;

alter table public.appointments
  add column if not exists cancellation_reason_client text
    check (length(cancellation_reason_client) <= 500);

-- Lifecycle: terminal status no longer revokes; only re-anchor expiry
-- while the token is live. Anonymization/rotation revocation unchanged.
create or replace function private.sync_manage_token_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.ends_at is distinct from old.ends_at then
    update private.appointment_manage_tokens t
    set expires_at = new.ends_at + interval '48 hours'
    where t.appointment_id = new.id and t.revoked_at is null;
  end if;
  return new;
end;
$function$;
revoke all on function private.sync_manage_token_lifecycle()
  from public, anon, authenticated;

drop function if exists private.resolve_manage_token(text, boolean);

create or replace function private.resolve_manage_token(
  p_token text,
  p_for_update boolean default false,
  p_allow_terminal boolean default false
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
        and (v_appt.status in ('pending', 'confirmed',
                              'reschedule_requested')
             or (p_allow_terminal
                 and v_appt.status in ('cancelled', 'completed', 'no_show')
                 -- Early cancellation receipt cap: 14 days from the
                 -- cancellation, not months until the appointment.
                 and (v_appt.status <> 'cancelled'
                      or v_appt.cancelled_at is null
                      or now() < v_appt.cancelled_at
                                   + interval '14 days')));
      -- A stale pending request auto-cancels exactly as in the public
      -- booking paths (24h unconfirmed or start passed). The link then
      -- shows the honest expired state until its real expiry.
      if v_valid and v_appt.status = 'pending'
         and (v_appt.created_at < now() - interval '24 hours'
              or v_appt.starts_at <= now()) then
        perform private.expire_stale_pending(v_appt.salon_id);
        select * into v_appt from public.appointments a
        where a.id = v_token_row.appointment_id;
        -- Re-validate fully: terminal receipt only when the caller
        -- asked for it; write paths stay invalid after expiry.
        v_valid := v_token_row.revoked_at is null
          and v_token_row.expires_at > now()
          and (v_appt.status in ('pending', 'confirmed',
                                 'reschedule_requested')
               or (p_allow_terminal
                   and v_appt.status in ('cancelled', 'completed',
                                         'no_show')));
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
revoke all on function private.resolve_manage_token(text, boolean, boolean)
  from public, anon, authenticated;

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
    'manage_token_expires_at', v_expires_at,
    -- Terminal-state honesty for the client link. Only the explicitly
    -- client-visible reason leaves the database; the salon's internal
    -- cancellation_reason and internal_note never do. System codes are
    -- exposed as a code (not free text) so the UI can phrase them.
    'cancelled_at', v_appt.cancelled_at,
    'cancellation_reason_client', v_appt.cancellation_reason_client,
    'cancellation_code', case
      when v_appt.cancellation_reason in (
        'expired_unconfirmed', 'deposit_hold_expired', 'deposit_rejected',
        'rejected_by_salon', 'client_deletion_request')
      then v_appt.cancellation_reason else null end,
    'cancellation_actor', case
      when v_appt.status <> 'cancelled' then null
      when v_appt.cancellation_reason in (
        'expired_unconfirmed', 'deposit_hold_expired')
      then 'system'
      when v_appt.cancelled_by is not null then 'salon'
      else 'client' end);
end;
$function$;

revoke all on function private.managed_appointment_payload(uuid)
  from public, anon, authenticated;

create or replace function private.get_managed_appointment(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_resolved record;
  v_deposit jsonb;
begin
  select * into v_resolved from private.resolve_manage_token(p_token, false, true);
  if v_resolved.error_code is not null then
    return jsonb_build_object('ok', false, 'error', v_resolved.error_code);
  end if;
  -- A hold past its deadline reads as cancelled here too, not only
  -- when the salon page or studio next loads.
  perform private.expire_stale_pending(
    (select a.salon_id from public.appointments a
     where a.id = v_resolved.appointment_id));
  select jsonb_build_object(
      'deposit_status', a.deposit_status,
      'deposit_amount_sar', a.deposit_amount_sar,
      'deposit_deadline', a.deposit_deadline,
      -- Terminal receipt never carries transfer instructions: a
      -- cancelled hold must not invite a payment.
      'deposit_instructions', case
        when a.status in ('cancelled', 'completed', 'no_show') then ''
        else coalesce(
          (select d.instructions from public.salon_deposit_settings d
           where d.salon_id = a.salon_id), '') end)
    into v_deposit
  from public.appointments a
  where a.id = v_resolved.appointment_id;
  return jsonb_build_object(
    'ok', true,
    'appointment',
    private.managed_appointment_payload(v_resolved.appointment_id)
      || coalesce(v_deposit, '{}'::jsonb));
end;
$function$;

revoke all on function private.get_managed_appointment(text) from public;
grant execute on function private.get_managed_appointment(text)
  to anon, authenticated;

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
      -- The client's own words are client-visible by definition.
      cancellation_reason_client =
        nullif(trim(coalesce(p_reason, '')), ''),
      cancelled_at = now(),
      cancelled_by = null,
      updated_at = now()
  where id = v_appt.id;

  -- Payload after cancellation: can_* are false. The link stays
  -- read-only until its real expiry (appointment end + 48h) so the
  -- client sees an honest cancelled state instead of "invalid link".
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

drop function if exists public.set_appointment_status(uuid, uuid, text, text);
drop function if exists private.set_appointment_status(uuid, uuid, text, text);

create or replace function private.set_appointment_status(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_status text,
  p_reason text default null,
  p_client_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist', 'specialist']);
  v_appt public.appointments%rowtype;
begin
  if p_status is null or p_status not in
     ('pending', 'confirmed', 'reschedule_requested',
      'completed', 'cancelled', 'no_show') then
    raise exception 'INVALID_APPOINTMENT_STATUS' using errcode = '22023';
  end if;
  if p_status = 'cancelled'
     and coalesce(trim(p_reason), '') = '' then
    raise exception 'CANCELLATION_REASON_REQUIRED' using errcode = '22023';
  end if;
  if length(coalesce(p_reason, '')) > 500
     or length(coalesce(p_client_reason, '')) > 500 then
    raise exception 'CANCELLATION_REASON_TOO_LONG' using errcode = '22023';
  end if;

  v_appt := private.load_scoped_appointment(
    p_salon_id, p_appointment_id, v_role);

  if p_status = 'no_show'
     and v_appt.starts_at > now() + interval '15 minutes' then
    raise exception 'NO_SHOW_TOO_EARLY' using errcode = '22023';
  end if;

  -- Guard trigger enforces the transition table; surface its code as-is.
  update public.appointments
  set status = p_status,
      cancellation_reason = case
        when p_status = 'cancelled' then trim(p_reason)
        else cancellation_reason end,
      -- Explicitly client-visible wording only; null keeps the
      -- internal reason private and the client sees a generic line.
      cancellation_reason_client = case
        when p_status = 'cancelled'
        then nullif(trim(coalesce(p_client_reason, '')), '')
        else cancellation_reason_client end,
      cancelled_at = case
        when p_status = 'cancelled' then now() else cancelled_at end,
      cancelled_by = case
        when p_status = 'cancelled' then (select auth.uid())
        else cancelled_by end,
      updated_at = now()
  where id = p_appointment_id and salon_id = p_salon_id;

  return private.appointment_summary(
    p_appointment_id, v_role = 'specialist');
end;
$function$;

create or replace function public.set_appointment_status(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_status text,
  p_reason text default null,
  p_client_reason text default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.set_appointment_status(
    p_salon_id, p_appointment_id, p_status, p_reason, p_client_reason);
$wrapper$;

revoke all on function private.set_appointment_status(uuid, uuid, text, text, text)
  from public, anon;
grant execute on function private.set_appointment_status(uuid, uuid, text, text, text)
  to authenticated;
revoke all on function public.set_appointment_status(uuid, uuid, text, text, text)
  from public, anon;
grant execute on function public.set_appointment_status(uuid, uuid, text, text, text)
  to authenticated;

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

  -- Revoke every manage link for those appointments explicitly,
  -- including already-terminal rows still inside the 48h read-only
  -- window: anonymization always kills the link immediately.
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
      cancellation_reason_client = null,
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

create or replace function private.appointment_summary(
  p_appointment_id uuid,
  p_mask_phone boolean default false
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select jsonb_build_object(
    'id', a.id,
    'salon_id', a.salon_id,
    'booking_code', a.booking_code,
    'client_id', a.client_id,
    'service_id', a.service_id,
    'barber_id', a.barber_id,
    'customer_name', a.customer_name,
    'customer_phone', case when p_mask_phone
                           then private.mask_phone(a.customer_phone)
                           else a.customer_phone end,
    'phone_masked', p_mask_phone,
    'customer_note', a.customer_note,
    'internal_note', a.internal_note,
    'starts_at', a.starts_at,
    'ends_at', a.ends_at,
    'blocked_until', a.blocked_until,
    'status', a.status,
    'deposit_status', a.deposit_status,
    'deposit_amount_sar', a.deposit_amount_sar,
    'deposit_deadline', a.deposit_deadline,
    'deposit_decided_at', a.deposit_decided_at,
    'cancellation_reason', a.cancellation_reason,
    'cancellation_reason_client', a.cancellation_reason_client,
    'cancelled_at', a.cancelled_at,
    'archived_at', a.archived_at,
    'service_name_ar_snapshot', a.service_name_ar_snapshot,
    'service_name_en_snapshot', a.service_name_en_snapshot,
    'price_sar_snapshot', a.price_sar_snapshot,
    'duration_minutes_snapshot', a.duration_minutes_snapshot,
    'buffer_minutes_snapshot', a.buffer_minutes_snapshot,
    'source', a.source,
    'created_at', a.created_at,
    'updated_at', a.updated_at,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id,
        'service_id', i.service_id,
        'barber_id', i.barber_id,
        'sort_order', i.sort_order,
        'starts_at', i.starts_at,
        'ends_at', i.ends_at,
        'service_name_ar_snapshot', i.service_name_ar_snapshot,
        'service_name_en_snapshot', i.service_name_en_snapshot,
        'price_sar_snapshot', i.price_sar_snapshot,
        'duration_minutes_snapshot', i.duration_minutes_snapshot,
        'buffer_minutes_snapshot', i.buffer_minutes_snapshot
      ) order by i.sort_order)
      from public.appointment_items i
      where i.appointment_id = a.id
    ), '[]'::jsonb)
  )
  from public.appointments a
  where a.id = p_appointment_id;
$function$;
revoke all on function private.appointment_summary(uuid, boolean)
  from public, anon, authenticated;
commit;
