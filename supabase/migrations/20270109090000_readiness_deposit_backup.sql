-- Readiness close (2026-12-30): guarded manual deposit + complete backup.
--
-- 1. Guarded manual deposit (zero budget, no gateway): a salon may
--    optionally require a deposit for PUBLIC bookings. The client
--    transfers directly to the salon (never to the platform); the
--    booking is held as pending/awaiting until the salon confirms or
--    rejects with one tap, and auto-cancels when the hold deadline
--    passes (lazy expiry, same mechanism as stale pending requests).
--    Default OFF for every salon; manual/phone/walk-in bookings are
--    never deposit-gated.
-- 2. Backup export completeness: export_salon_data now also carries
--    media_assets, salon_client_policies, salon_deposit_settings and
--    appointment_events, so a restore (scripts/restore-salon-backup.mjs)
--    rebuilds the whole salon, not most of it.
--
-- Idempotent: safe to re-apply.

-- ---------------------------------------------------------------------------
-- 1. Deposit settings (RPC-only, one row per salon, default off)
-- ---------------------------------------------------------------------------

create table if not exists public.salon_deposit_settings (
  salon_id uuid primary key references public.salons (id) on delete cascade,
  enabled boolean not null default false,
  amount_sar numeric(10, 2) not null default 50
    check (amount_sar > 0 and amount_sar <= 100000),
  hold_hours integer not null default 2
    check (hold_hours between 1 and 72),
  instructions text not null default ''
    check (length(instructions) <= 1000),
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.salon_deposit_settings enable row level security;
revoke all on table public.salon_deposit_settings
  from public, anon, authenticated;

drop trigger if exists salon_deposit_settings_set_updated_at
  on public.salon_deposit_settings;
create trigger salon_deposit_settings_set_updated_at
  before update on public.salon_deposit_settings
  for each row execute function public.set_updated_at();

insert into public.salon_deposit_settings (salon_id)
select s.id from public.salons s
on conflict (salon_id) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Deposit state on appointments (snapshot at booking time)
-- ---------------------------------------------------------------------------

alter table public.appointments
  add column if not exists deposit_status text not null default 'none'
    check (deposit_status in
      ('none', 'awaiting', 'confirmed', 'rejected', 'expired')),
  add column if not exists deposit_amount_sar numeric(10, 2)
    check (deposit_amount_sar is null or deposit_amount_sar > 0),
  add column if not exists deposit_deadline timestamptz,
  add column if not exists deposit_decided_at timestamptz,
  add column if not exists deposit_decided_by uuid
    references auth.users (id) on delete set null;

create index if not exists appointments_deposit_awaiting_idx
  on public.appointments (salon_id, deposit_deadline)
  where deposit_status = 'awaiting';

grant select (
  deposit_status, deposit_amount_sar, deposit_deadline,
  deposit_decided_at
) on public.appointments to authenticated;

-- Every insert path gets deposit state from the salon's settings row,
-- never from the caller: only a public-web pending booking at a
-- deposit-enabled salon is held; everything else is 'none'.
create or replace function private.apply_deposit_hold()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_settings public.salon_deposit_settings%rowtype;
begin
  new.deposit_status := 'none';
  new.deposit_amount_sar := null;
  new.deposit_deadline := null;
  new.deposit_decided_at := null;
  new.deposit_decided_by := null;
  if new.source = 'public_web' and new.status = 'pending' then
    select * into v_settings
    from public.salon_deposit_settings d
    where d.salon_id = new.salon_id and d.enabled;
    if found then
      new.deposit_status := 'awaiting';
      new.deposit_amount_sar := v_settings.amount_sar;
      -- The hold never outlives the appointment start itself.
      new.deposit_deadline := least(
        now() + make_interval(hours => v_settings.hold_hours),
        new.starts_at);
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function private.apply_deposit_hold()
  from public, anon, authenticated;

drop trigger if exists appointments_apply_deposit_hold
  on public.appointments;
create trigger appointments_apply_deposit_hold
  before insert on public.appointments
  for each row execute function private.apply_deposit_hold();

-- Deposit fields change only through the decision RPC / expiry (both
-- SECURITY DEFINER). A direct API update touching them is refused,
-- mirroring the payment-column guard. Cancelling an awaiting booking
-- by any other path (client manage link, studio cancel) closes the
-- hold as expired so it never dangles.
create or replace function private.guard_deposit_fields()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if current_user in ('anon', 'authenticated')
     and (new.deposit_status is distinct from old.deposit_status
          or new.deposit_amount_sar is distinct from old.deposit_amount_sar
          or new.deposit_deadline is distinct from old.deposit_deadline
          or new.deposit_decided_at is distinct from old.deposit_decided_at
          or new.deposit_decided_by is distinct from old.deposit_decided_by)
  then
    raise exception 'DEPOSIT_RPC_REQUIRED' using errcode = '42501';
  end if;
  -- Confirming the appointment while its deposit is still awaiting
  -- would silently skip the deposit decision; force the explicit
  -- one-tap deposit confirmation instead.
  if old.deposit_status = 'awaiting'
     and new.status = 'confirmed'
     and new.deposit_status = 'awaiting' then
    raise exception 'DEPOSIT_AWAITING_CONFIRMATION' using errcode = '22023';
  end if;
  if new.status = 'cancelled'
     and old.deposit_status = 'awaiting'
     and new.deposit_status = 'awaiting' then
    new.deposit_status := 'expired';
    new.deposit_decided_at := coalesce(new.deposit_decided_at, now());
  end if;
  return new;
end;
$function$;
revoke all on function private.guard_deposit_fields()
  from public, anon, authenticated;

drop trigger if exists appointments_guard_deposit_fields
  on public.appointments;
create trigger appointments_guard_deposit_fields
  before update on public.appointments
  for each row execute function private.guard_deposit_fields();

-- ---------------------------------------------------------------------------
-- 3. Lazy expiry now also releases deposit holds past their deadline
-- ---------------------------------------------------------------------------

create or replace function private.expire_stale_pending(p_salon_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_count integer;
  v_deposit_count integer;
begin
  update public.appointments a
  set status = 'cancelled',
      cancellation_reason = 'deposit_hold_expired',
      cancelled_at = now(),
      deposit_status = 'expired',
      deposit_decided_at = now(),
      updated_at = now()
  where a.salon_id = p_salon_id
    and a.status = 'pending'
    and a.deposit_status = 'awaiting'
    and a.deposit_deadline is not null
    and a.deposit_deadline <= now();
  get diagnostics v_deposit_count = row_count;

  update public.appointments a
  set status = 'cancelled',
      cancellation_reason = 'expired_unconfirmed',
      cancelled_at = now(),
      updated_at = now()
  where a.salon_id = p_salon_id
    and a.status = 'pending'
    and (a.created_at < now() - interval '24 hours'
         or a.starts_at <= now());
  get diagnostics v_count = row_count;
  return v_count + v_deposit_count;
end;
$function$;
revoke all on function private.expire_stale_pending(uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Deposit RPCs
-- ---------------------------------------------------------------------------

-- Public: what the booking form announces before booking. Also lazily
-- expires holds for this salon so freed slots reappear on page load.
create or replace function private.get_public_salon_deposit(
  p_salon_slug text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_salon public.salons%rowtype;
  v_settings public.salon_deposit_settings%rowtype;
begin
  select * into v_salon from public.salons s
  where s.slug = p_salon_slug
    and s.is_active and s.is_published;
  if not found then
    raise exception 'SALON_NOT_AVAILABLE' using errcode = 'P0002';
  end if;
  perform private.expire_stale_pending(v_salon.id);
  select * into v_settings
  from public.salon_deposit_settings d
  where d.salon_id = v_salon.id;
  if not found or not v_settings.enabled then
    return jsonb_build_object('enabled', false);
  end if;
  return jsonb_build_object(
    'enabled', true,
    'amount_sar', v_settings.amount_sar,
    'hold_hours', v_settings.hold_hours,
    'instructions', v_settings.instructions);
end;
$function$;

create or replace function public.get_public_salon_deposit(
  p_salon_slug text
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.get_public_salon_deposit(p_salon_slug);
$wrapper$;

revoke all on function private.get_public_salon_deposit(text) from public;
grant execute on function private.get_public_salon_deposit(text)
  to anon, authenticated;
revoke all on function public.get_public_salon_deposit(text) from public;
grant execute on function public.get_public_salon_deposit(text)
  to anon, authenticated;

create or replace function private.get_salon_deposit_settings(
  p_salon_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_settings public.salon_deposit_settings%rowtype;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist']);
  insert into public.salon_deposit_settings (salon_id)
  values (p_salon_id)
  on conflict (salon_id) do nothing;
  select * into v_settings
  from public.salon_deposit_settings d
  where d.salon_id = p_salon_id;
  return jsonb_build_object(
    'enabled', v_settings.enabled,
    'amount_sar', v_settings.amount_sar,
    'hold_hours', v_settings.hold_hours,
    'instructions', v_settings.instructions);
end;
$function$;

create or replace function public.get_salon_deposit_settings(
  p_salon_id uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.get_salon_deposit_settings(p_salon_id);
$wrapper$;

revoke all on function private.get_salon_deposit_settings(uuid) from public;
grant execute on function private.get_salon_deposit_settings(uuid)
  to authenticated;
revoke all on function public.get_salon_deposit_settings(uuid) from public;
grant execute on function public.get_salon_deposit_settings(uuid)
  to authenticated;

create or replace function private.update_salon_deposit_settings(
  p_salon_id uuid,
  p_enabled boolean,
  p_amount_sar numeric,
  p_hold_hours integer,
  p_instructions text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_settings public.salon_deposit_settings%rowtype;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);
  if p_enabled and (p_amount_sar is null
                    or p_amount_sar <= 0 or p_amount_sar > 100000) then
    raise exception 'DEPOSIT_AMOUNT_INVALID' using errcode = '22023';
  end if;
  if p_hold_hours is null or p_hold_hours < 1 or p_hold_hours > 72 then
    raise exception 'DEPOSIT_HOLD_HOURS_INVALID' using errcode = '22023';
  end if;
  if length(coalesce(p_instructions, '')) > 1000 then
    raise exception 'DEPOSIT_INSTRUCTIONS_TOO_LONG' using errcode = '22023';
  end if;
  insert into public.salon_deposit_settings (
    salon_id, enabled, amount_sar, hold_hours, instructions, updated_by)
  values (
    p_salon_id, coalesce(p_enabled, false),
    coalesce(p_amount_sar, 50), p_hold_hours,
    coalesce(p_instructions, ''), (select auth.uid()))
  on conflict (salon_id) do update
  set enabled = excluded.enabled,
      amount_sar = excluded.amount_sar,
      hold_hours = excluded.hold_hours,
      instructions = excluded.instructions,
      updated_by = excluded.updated_by
  returning * into v_settings;
  return jsonb_build_object(
    'enabled', v_settings.enabled,
    'amount_sar', v_settings.amount_sar,
    'hold_hours', v_settings.hold_hours,
    'instructions', v_settings.instructions);
end;
$function$;

create or replace function public.update_salon_deposit_settings(
  p_salon_id uuid,
  p_enabled boolean,
  p_amount_sar numeric,
  p_hold_hours integer,
  p_instructions text
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.update_salon_deposit_settings(
    p_salon_id, p_enabled, p_amount_sar, p_hold_hours, p_instructions);
$wrapper$;

revoke all on function private.update_salon_deposit_settings(
  uuid, boolean, numeric, integer, text) from public;
grant execute on function private.update_salon_deposit_settings(
  uuid, boolean, numeric, integer, text) to authenticated;
revoke all on function public.update_salon_deposit_settings(
  uuid, boolean, numeric, integer, text) from public;
grant execute on function public.update_salon_deposit_settings(
  uuid, boolean, numeric, integer, text) to authenticated;

-- One-tap decision: confirm receipt (appointment confirms with it) or
-- reject (appointment cancels, slot frees immediately).
create or replace function private.decide_appointment_deposit(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_confirm boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_appt public.appointments%rowtype;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist']);
  perform private.expire_stale_pending(p_salon_id);
  select * into v_appt
  from public.appointments a
  where a.id = p_appointment_id and a.salon_id = p_salon_id
  for update;
  if not found then
    raise exception 'APPOINTMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_appt.deposit_status <> 'awaiting' or v_appt.status <> 'pending' then
    raise exception 'DEPOSIT_NOT_AWAITING' using errcode = '22023';
  end if;
  if p_confirm then
    update public.appointments
    set deposit_status = 'confirmed',
        deposit_decided_at = now(),
        deposit_decided_by = (select auth.uid()),
        status = 'confirmed',
        updated_at = now()
    where id = p_appointment_id;
  else
    update public.appointments
    set deposit_status = 'rejected',
        deposit_decided_at = now(),
        deposit_decided_by = (select auth.uid()),
        status = 'cancelled',
        cancellation_reason = 'deposit_rejected',
        cancelled_at = now(),
        cancelled_by = (select auth.uid()),
        updated_at = now()
    where id = p_appointment_id;
  end if;
  return private.appointment_summary(p_appointment_id, false);
end;
$function$;

create or replace function public.decide_appointment_deposit(
  p_salon_id uuid,
  p_appointment_id uuid,
  p_confirm boolean
)
returns jsonb
language sql
security invoker
set search_path = ''
as $wrapper$
  select private.decide_appointment_deposit(
    p_salon_id, p_appointment_id, p_confirm);
$wrapper$;

revoke all on function private.decide_appointment_deposit(
  uuid, uuid, boolean) from public;
grant execute on function private.decide_appointment_deposit(
  uuid, uuid, boolean) to authenticated;
revoke all on function public.decide_appointment_deposit(
  uuid, uuid, boolean) from public;
grant execute on function public.decide_appointment_deposit(
  uuid, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Appointment summary carries deposit state to the studio
-- ---------------------------------------------------------------------------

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

-- ---------------------------------------------------------------------------
-- 6. Complete backup export (adds media, policies, deposit, events)
-- ---------------------------------------------------------------------------

create or replace function private.export_salon_data(p_salon_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.require_salon_role(p_salon_id, array['owner']);
  return jsonb_build_object(
    'exported_at', now(),
    'truncated', jsonb_build_object(
      'clients', (select count(*) > 20000 from public.salon_clients c
                  where c.salon_id = p_salon_id),
      'appointments', (select count(*) > 20000
                       from public.appointments a
                       where a.salon_id = p_salon_id),
      'appointment_items', (select count(*) > 20000
                            from public.appointment_items i
                            where i.salon_id = p_salon_id),
      'loyalty_transactions', (select count(*) > 20000
                               from public.loyalty_transactions t
                               where t.salon_id = p_salon_id),
      'reviews', (select count(*) > 20000 from public.salon_reviews r
                  where r.salon_id = p_salon_id),
      'commission_entries', (select count(*) > 20000
                             from public.commission_entries e
                             where e.salon_id = p_salon_id)),
    'format', 'menuun-salon-export-v1',
    'salon', (select to_jsonb(s) - 'created_by'
              from public.salons s where s.id = p_salon_id),
    'members', coalesce((select jsonb_agg(jsonb_build_object(
        'role', m.role, 'barber_id', m.barber_id,
        'is_active', m.is_active, 'created_at', m.created_at))
      from public.salon_members m where m.salon_id = p_salon_id),
      '[]'::jsonb),
    'services', coalesce((select jsonb_agg(to_jsonb(s)
        order by s.sort_order)
      from public.services s where s.salon_id = p_salon_id), '[]'::jsonb),
    'barbers', coalesce((select jsonb_agg(to_jsonb(b)
        order by b.sort_order)
      from public.barbers b where b.salon_id = p_salon_id), '[]'::jsonb),
    'business_hours', coalesce((select jsonb_agg(to_jsonb(h)
        order by h.weekday)
      from public.business_hours h where h.salon_id = p_salon_id),
      '[]'::jsonb),
    'media_assets', coalesce((select jsonb_agg(to_jsonb(m)
        order by m.sort_order)
      from public.media_assets m where m.salon_id = p_salon_id),
      '[]'::jsonb),
    'client_policy', (select to_jsonb(p) - 'updated_by'
      from public.salon_client_policies p where p.salon_id = p_salon_id),
    'deposit_settings', (select to_jsonb(d) - 'updated_by'
      from public.salon_deposit_settings d where d.salon_id = p_salon_id),
    'clients', coalesce((select jsonb_agg(to_jsonb(c)
        order by c.created_at)
      from (select * from public.salon_clients c
            where c.salon_id = p_salon_id
            order by c.created_at limit 20000) c),
      '[]'::jsonb),
    'appointments', coalesce((select jsonb_agg(to_jsonb(a)
        order by a.starts_at)
      from (select * from public.appointments a
            where a.salon_id = p_salon_id
            order by a.starts_at limit 20000) a),
      '[]'::jsonb),
    'appointment_items', coalesce((select jsonb_agg(to_jsonb(i))
      from (select * from public.appointment_items i
            where i.salon_id = p_salon_id limit 20000) i),
      '[]'::jsonb),
    'appointment_events', coalesce((select jsonb_agg(to_jsonb(e)
        order by e.created_at)
      from (select ev.* from public.appointment_events ev
            join public.appointments a on a.id = ev.appointment_id
            where a.salon_id = p_salon_id
            order by ev.created_at limit 20000) e),
      '[]'::jsonb),
    'loyalty_settings', (select to_jsonb(s) - 'updated_by'
      from public.salon_loyalty_settings s where s.salon_id = p_salon_id),
    'loyalty_transactions', coalesce((select jsonb_agg(to_jsonb(t)
        order by t.created_at)
      from (select * from public.loyalty_transactions t
            where t.salon_id = p_salon_id
            order by t.created_at limit 20000) t),
      '[]'::jsonb),
    'reviews', coalesce((select jsonb_agg(to_jsonb(r)
        order by r.created_at)
      from (select * from public.salon_reviews r
            where r.salon_id = p_salon_id
            order by r.created_at limit 20000) r),
      '[]'::jsonb),
    'commission_rules', coalesce((select jsonb_agg(to_jsonb(r)
        order by r.created_at)
      from public.commission_rules r where r.salon_id = p_salon_id),
      '[]'::jsonb),
    'commission_entries', coalesce((select jsonb_agg(to_jsonb(e)
        order by e.created_at)
      from (select * from public.commission_entries e
            where e.salon_id = p_salon_id
            order by e.created_at limit 20000) e),
      '[]'::jsonb));
end;
$function$;

-- ---------------------------------------------------------------------------
-- 7. Manage-link payload carries deposit state to the client
-- ---------------------------------------------------------------------------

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
  select * into v_resolved from private.resolve_manage_token(p_token);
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
      'deposit_instructions', coalesce(
        (select d.instructions from public.salon_deposit_settings d
         where d.salon_id = a.salon_id), ''))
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

-- ---------------------------------------------------------------------------
-- 8. Every salon always has policy + deposit rows (export completeness)
-- ---------------------------------------------------------------------------

insert into public.salon_client_policies (salon_id)
select s.id from public.salons s
on conflict (salon_id) do nothing;

create or replace function private.ensure_salon_settings_rows()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  insert into public.salon_client_policies (salon_id)
  values (new.id) on conflict (salon_id) do nothing;
  insert into public.salon_deposit_settings (salon_id)
  values (new.id) on conflict (salon_id) do nothing;
  return new;
end;
$function$;
revoke all on function private.ensure_salon_settings_rows()
  from public, anon, authenticated;

drop trigger if exists salons_ensure_settings_rows on public.salons;
create trigger salons_ensure_settings_rows
  after insert on public.salons
  for each row execute function private.ensure_salon_settings_rows();
