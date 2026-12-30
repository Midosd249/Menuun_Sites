-- Menuun Sites / Batch 2 corrective migration (2026-12-30)
-- Project: salons Supabase ref kphypflbkbcvgcaupxxm ONLY.
-- NEVER apply to the restaurants project ublxptcqefujkbeepylc.
--
-- Fix: private.list_salon_members raised
--   "structure of query does not match function result type"
-- live, emptying the team/invitations section. Root cause: auth.users.email
-- is character varying(255) while the function declares email text, and
-- PL/pgSQL RETURN QUERY rejects the varchar/text mismatch. Cast explicitly.
-- Idempotent: CREATE OR REPLACE, safe to re-run. Deploy order: any time;
-- applying it fixes invitations immediately, independent of app code.

begin;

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
    b.display_name::text,
    sm.role::text,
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

revoke all on function private.list_salon_members(uuid) from public, anon;
grant execute on function private.list_salon_members(uuid) to authenticated;

commit;
