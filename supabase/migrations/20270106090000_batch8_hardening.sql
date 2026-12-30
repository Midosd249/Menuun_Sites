-- Batch 8 hardening (audit H4/H6 + mediums M1/M7/M8/M9).
-- Salon project ONLY (kphypflbkbcvgcaupxxm). Apply AFTER
-- 20270105090000_batch8_loyalty_reviews_reports.sql, before the code.
-- Idempotent: safe to re-apply.
begin;

-- ---------------------------------------------------------------------------
-- M1: Arabic-Indic digits in phone normalization (٠٥٥٥… and ۰۵۵…).
-- translate() maps both ranges to Latin before stripping non-digits.
-- ---------------------------------------------------------------------------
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
  from (select regexp_replace(
          translate(coalesce(p_phone, ''),
            '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹',
            '01234567890123456789'),
          '[^0-9]', '', 'g') as d) normalized;
$function$;
revoke all on function private.normalize_phone(text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- H4: tighter fake-booking flood limits. IP source: request_client_ip
-- already takes the LAST x-forwarded-for hop (the one appended by the
-- closest edge), never the client-supplied first value; cf-connecting-ip
-- is only a fallback. Residual risk documented in the preview: a caller
-- reaching PostgREST without the edge appending a hop can still spoof,
-- which is why salon/phone caps below do not depend on IP at all.
-- Changes vs batch 7: salon 30->20 bookings/hour, IP 10->6/hour,
-- pending-per-phone 3->2, pending-per-salon 60->30. A real busy salon
-- (20 public bookings in one hour) still fits; a flood now locks the
-- salon for at most half the previous pending volume, and the owner
-- can bulk-reject (below).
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

  select case when count(*) = 0 then null
              else greatest(60, ceil(extract(epoch from (
                     min(window_start) + interval '1 hour' - now())))::integer)
         end
    into v_retry_after
  from (
    select min(a.created_at) as window_start
    from public.appointments a
    where a.salon_id = p_salon_id and a.customer_phone = p_phone
      and a.source = 'public_web'
      and a.created_at > now() - interval '1 hour'
    having count(*) >= 5
    union all
    select min(a.created_at)
    from public.appointments a
    where a.salon_id = p_salon_id
      and a.source = 'public_web'
      and a.created_at > now() - interval '1 hour'
    having count(*) >= 20
    union all
    select min(e.created_at)
    from private.booking_rate_events e
    where v_ip_hash is not null
      and e.salon_id = p_salon_id and e.ip_hash = v_ip_hash
      and e.created_at > now() - interval '1 hour'
    having count(*) >= 6
  ) windows;

  -- Caps count public-web bookings only: staff/manual bookings must
  -- never lock a client (or the salon) out of public booking, and a
  -- flood cannot hide behind manual rows either.
  if v_retry_after is not null
     or (select count(*) from public.appointments a
         where a.salon_id = p_salon_id and a.customer_phone = p_phone
           and a.source = 'public_web'
           and a.status = 'pending' and a.starts_at > now()) >= 2
     or (select count(*) from public.appointments a
         where a.salon_id = p_salon_id and a.source = 'public_web'
           and a.status = 'pending') >= 30 then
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

-- Bulk-reject suspicious pending public bookings (owner/manager).
-- p_min_age_minutes = 0 rejects every pending public booking; the
-- studio confirms explicitly before calling. Manual bookings and
-- confirmed appointments are never touched.
create or replace function private.reject_pending_public_bookings(
  p_salon_id uuid,
  p_min_age_minutes integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_count integer;
begin
  perform private.require_salon_role(
    p_salon_id, array['owner', 'manager']);
  update public.appointments a
  set status = 'cancelled',
      cancellation_reason = 'rejected_by_salon',
      cancelled_at = now(),
      cancelled_by = (select auth.uid()),
      updated_at = now()
  where a.salon_id = p_salon_id
    and a.status = 'pending'
    and a.source = 'public_web'
    and a.created_at <= now()
      - make_interval(mins => greatest(coalesce(p_min_age_minutes, 0), 0));
  get diagnostics v_count = row_count;
  return jsonb_build_object('rejected', v_count);
end;
$function$;
create or replace function public.reject_pending_public_bookings(
  p_salon_id uuid, p_min_age_minutes integer default 0)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.reject_pending_public_bookings(p_salon_id, p_min_age_minutes);
$wrapper$;
revoke all on function private.reject_pending_public_bookings(uuid, integer)
  from public, anon;
grant execute on function private.reject_pending_public_bookings(uuid, integer)
  to authenticated;
revoke all on function public.reject_pending_public_bookings(uuid, integer)
  from public, anon;
grant execute on function public.reject_pending_public_bookings(uuid, integer)
  to authenticated;

-- ---------------------------------------------------------------------------
-- M7: booking idempotency guard. The same phone cannot hold two
-- pending public bookings at the same start time in one salon — a
-- double-submit / second tab collides here instead of creating a
-- twin request. (Confirmed/manual rows are exempt: family bookings
-- confirmed by the salon still work.)
-- ---------------------------------------------------------------------------
do $guard$
begin
  create unique index if not exists appointments_public_pending_idempotency_idx
    on public.appointments (salon_id, customer_phone, starts_at)
    where source = 'public_web' and status = 'pending';
exception when unique_violation then
  raise notice 'idempotency index skipped: existing duplicate pending rows';
end;
$guard$;

-- ---------------------------------------------------------------------------
-- M8: timezone + salon text length constraints.
-- ---------------------------------------------------------------------------
create or replace function private.validate_salon_timezone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.timezone is null
     or not exists (select 1 from pg_catalog.pg_timezone_names z
                    where z.name = new.timezone) then
    raise exception 'INVALID_TIMEZONE' using errcode = '22023';
  end if;
  return new;
end;
$function$;
revoke all on function private.validate_salon_timezone()
  from public, anon, authenticated;
drop trigger if exists salons_validate_timezone on public.salons;
create trigger salons_validate_timezone
  before insert or update of timezone on public.salons
  for each row execute function private.validate_salon_timezone();

do $guard$
begin
  alter table public.salons
    add constraint salons_tagline_length
    check (tagline_ar is null or length(tagline_ar) <= 160) not valid;
exception when duplicate_object then null;
end;
$guard$;
do $guard$
begin
  alter table public.salons
    add constraint salons_description_length
    check (description_ar is null or length(description_ar) <= 2000) not valid;
exception when duplicate_object then null;
end;
$guard$;

-- ---------------------------------------------------------------------------
-- M9: AI + Push stop when the subscription is inactive/suspended.
-- Booking gate already existed; consumption now matches it. Studio and
-- manual work stay untouched (merciful expiry).
-- ---------------------------------------------------------------------------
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
  -- M9: no AI consumption for expired/suspended salons.
  if not private.salon_booking_open(v_salon_id) then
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
revoke all on function private.claim_ai_usage(text, text) from public;
grant execute on function private.claim_ai_usage(text, text)
  to anon, authenticated;

-- Push: silently skip enqueue for inactive subscriptions (returning
-- null in a BEFORE trigger skips the row without breaking the booking
-- transaction that enqueued it).
create or replace function private.gate_push_on_subscription()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not private.salon_booking_open(new.salon_id) then
    return null;
  end if;
  return new;
end;
$function$;
revoke all on function private.gate_push_on_subscription()
  from public, anon, authenticated;
drop trigger if exists push_outbox_subscription_gate on private.push_outbox;
create trigger push_outbox_subscription_gate
  before insert on private.push_outbox
  for each row execute function private.gate_push_on_subscription();

-- ---------------------------------------------------------------------------
-- H6: separate reminder manage link. Tokens gain a kind: 'primary'
-- (the client's original link) and 'reminder' (issued when preparing
-- a reminder). Issuing a reminder link replaces only the previous
-- reminder link — the primary link keeps working. Explicit rotation
-- still replaces the primary (and now also revokes reminder links,
-- so a deliberate rotation really does kill every old link).
-- ---------------------------------------------------------------------------
alter table private.appointment_manage_tokens
  add column if not exists kind text not null default 'primary'
  check (kind in ('primary', 'reminder'));

do $guard$
begin
  alter table private.appointment_manage_tokens
    drop constraint appointment_manage_tokens_pkey;
  alter table private.appointment_manage_tokens
    add primary key (appointment_id, kind);
exception when others then
  -- Already migrated (composite PK) or unexpected shape: verify the
  -- composite key exists, otherwise fail loudly.
  if not exists (
    select 1 from pg_catalog.pg_constraint c
    where c.conrelid = 'private.appointment_manage_tokens'::regclass
      and c.contype = 'p'
      and pg_catalog.array_length(c.conkey, 1) = 2
  ) then
    raise;
  end if;
end;
$guard$;

-- Replace the 1-arg version: keeping both would make 1-arg calls
-- ambiguous. Existing callers pass one arg and get 'primary'.
drop function if exists private.issue_manage_token(uuid);
create or replace function private.issue_manage_token(
  p_appointment_id uuid,
  p_kind text default 'primary'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_appt public.appointments%rowtype;
  v_token text := private.generate_manage_token();
  v_expires_at timestamptz;
begin
  if p_kind not in ('primary', 'reminder') then
    raise exception 'INVALID_TOKEN_KIND' using errcode = '22023';
  end if;
  select * into v_appt from public.appointments a
  where a.id = p_appointment_id;
  if not found then
    raise exception 'APPOINTMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  v_expires_at := v_appt.ends_at + interval '48 hours';

  insert into private.appointment_manage_tokens (
    appointment_id, salon_id, token_hash, expires_at, revoked_at,
    created_by, rotated_at, kind
  ) values (
    v_appt.id, v_appt.salon_id, private.manage_token_hash(v_token),
    v_expires_at, null, (select auth.uid()), null, p_kind
  )
  on conflict (appointment_id, kind) do update
    set token_hash = excluded.token_hash,
        expires_at = excluded.expires_at,
        revoked_at = null,
        created_by = excluded.created_by,
        rotated_at = now();

  -- Deliberate primary rotation kills reminder links too.
  if p_kind = 'primary' then
    update private.appointment_manage_tokens t
    set revoked_at = coalesce(t.revoked_at, now())
    where t.appointment_id = p_appointment_id
      and t.kind = 'reminder' and t.revoked_at is null;
  end if;

  return jsonb_build_object(
    'manage_token', v_token,
    'manage_token_expires_at', v_expires_at);
end;
$function$;
revoke all on function private.issue_manage_token(uuid, text)
  from public, anon, authenticated;

create or replace function private.issue_reminder_manage_token(
  p_salon_id uuid,
  p_appointment_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := private.require_salon_role(
    p_salon_id, array['owner', 'manager', 'receptionist']);
  v_appt public.appointments%rowtype;
  v_issued jsonb;
begin
  v_appt := private.load_scoped_appointment(
    p_salon_id, p_appointment_id, v_role);
  if not exists (
    select 1 from public.salons s
    where s.id = p_salon_id and s.is_active and s.is_published
  ) then
    raise exception 'SALON_NOT_AVAILABLE' using errcode = '22023';
  end if;
  if v_appt.status in ('completed', 'cancelled', 'no_show')
     or v_appt.ends_at + interval '48 hours' <= now() then
    raise exception 'APPOINTMENT_MANAGE_WINDOW_CLOSED'
      using errcode = '22023';
  end if;

  v_issued := private.issue_manage_token(p_appointment_id, 'reminder');

  insert into public.appointment_events
    (salon_id, appointment_id, actor_user_id, from_status, to_status,
     reason, event_kind, metadata, actor_kind, actor_label)
  values
    (p_salon_id, p_appointment_id, (select auth.uid()),
     v_appt.status, v_appt.status, null, 'manage_token_rotated',
     jsonb_build_object(
       'kind', 'reminder',
       'manage_token_expires_at',
       v_issued -> 'manage_token_expires_at'),
     'staff', null);

  return jsonb_build_object(
    'appointment_id', p_appointment_id) || v_issued;
end;
$function$;
create or replace function public.issue_reminder_manage_token(
  p_salon_id uuid, p_appointment_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $wrapper$
  select private.issue_reminder_manage_token(p_salon_id, p_appointment_id);
$wrapper$;
revoke all on function private.issue_reminder_manage_token(uuid, uuid)
  from public, anon;
grant execute on function private.issue_reminder_manage_token(uuid, uuid)
  to authenticated;
revoke all on function public.issue_reminder_manage_token(uuid, uuid)
  from public, anon;
grant execute on function public.issue_reminder_manage_token(uuid, uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Payment sanity (batch-8 commission/revenue integrity): a recorded
-- collection cannot exceed a sane multiple of the listed value, and
-- cannot be dated in the future. Without this, any front-desk role
-- could record e.g. 100000 SAR on a 100 SAR service, inflating both
-- reported revenue and percent commissions. Cap mirrors the accrual
-- cap in the batch-8 migration: listed * 3 + 500 SAR (tips/extras
-- headroom). Applies to every write path, not just the payment RPC.
-- ---------------------------------------------------------------------------
create or replace function private.guard_payment_sanity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_listed numeric;
begin
  if new.is_paid and new.paid_amount_sar is not null then
    select coalesce(sum(i.price_sar_snapshot), 0) into v_listed
    from public.appointment_items i
    where i.appointment_id = new.id;
    if v_listed = 0 then
      v_listed := coalesce(new.price_sar_snapshot, 0);
    end if;
    if new.paid_amount_sar > v_listed * 3 + 500 then
      raise exception 'PAYMENT_AMOUNT_EXCEEDS_LISTED_VALUE'
        using errcode = '22023';
    end if;
    if new.paid_at is not null
       and new.paid_at > now() + interval '1 hour' then
      raise exception 'PAYMENT_DATE_IN_FUTURE' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function private.guard_payment_sanity()
  from public, anon, authenticated;
drop trigger if exists appointments_payment_sanity on public.appointments;
create trigger appointments_payment_sanity
  before insert or update of is_paid, paid_amount_sar, paid_at
  on public.appointments
  for each row execute function private.guard_payment_sanity();

commit;
