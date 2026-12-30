-- Menuun Sites / premium template 4 «المجلس» The Majlis Edit (2026-12-30)
-- Apply ONLY to the salons Supabase project ref kphypflbkbcvgcaupxxm.
-- Verify the project ref in the dashboard URL before running. Never apply
-- this to any other project (in particular not the restaurants project).
--
-- STATUS: documented only, NOT applied by the authoring agent.
--
-- Contents (idempotent, re-runnable):
--  1. salons.template_key CHECK widened to four values, adding the final
--     premium key 'majlis' (never rename it later; display name only).
--  2. Plan gate trigger: switching INTO 'majlis' requires an effective
--     Growth subscription (private.subscription_effective_plan_key =
--     'growth' AND effective status trial/active). This is the real
--     enforcement — any salon manager can write template_key directly
--     through PostgREST, so a UI lock alone would be decoration.
--     Grandfather rule (same mercy as batch-5 limits): a salon already
--     on 'majlis' keeps it after downgrade/expiry until it switches
--     away; re-saving 'majlis' unchanged never fires the gate, and
--     switching back after leaving requires Growth again. Platform
--     admins bypass (demo/support salons).
--     Preview (?template=majlis for salon members) is code-only and
--     stays open to every plan — that is the selling path.
--
-- Deploy order: migration FIRST, then code. Code-first is not fatal
-- (preview works, saving 'majlis' fails with a mapped message), but
-- migration-first is the clean order. Do NOT roll back code alone
-- after a salon adopts 'majlis': the old class branch would render it
-- as Atelier silently. Rollback = first
--   update public.salons set template_key='atelier'
--    where template_key='majlis';
-- then drop the trigger/function and restore the three-value CHECK.
--
-- Platform-admin bypass, exactly how it works (and does not):
--   The trigger bypasses only when auth.uid() is a row in
--   private.platform_admins AND the UPDATE can see the salon row
--   (the admin is a salon manager, or the write runs in a context
--   that bypasses RLS while still carrying the admin's JWT claims).
--   Grant/revoke admin (SQL editor, salons project only):
--     insert into private.platform_admins (user_id, note)
--     values ('<admin auth user uuid>', 'premium template support')
--     on conflict (user_id) do nothing;
--     delete from private.platform_admins
--      where user_id = '<admin auth user uuid>';
--   A plain SQL-editor UPDATE does NOT bypass: auth.uid() is null
--   there, so switching a non-Growth salon to 'majlis' is refused
--   with TEMPLATE_PLAN_REQUIRED like anyone else. Break-glass for a
--   demo/support salon from the SQL editor, deliberately loud:
--     begin;
--     alter table public.salons
--       disable trigger salons_premium_template_gate;
--     update public.salons set template_key = 'majlis'
--      where slug = '<demo salon slug>';
--     alter table public.salons
--       enable trigger salons_premium_template_gate;
--     commit;
--   (Prefer giving the demo salon a real Growth subscription row;
--   the disabled-trigger window must never span other writes.)
--
-- Verify after applying (marker check, do not trust success alone):
--   select pg_get_constraintdef(oid) from pg_constraint
--    where conname = 'salons_template_key_check';
--   -- must list atelier, oasis, rose, majlis
--   select tgname from pg_trigger
--    where tgname = 'salons_premium_template_gate' and not tgisinternal;
--   -- must return one row

begin;

alter table public.salons
  drop constraint if exists salons_template_key_check;
alter table public.salons
  add constraint salons_template_key_check
  check (template_key in ('atelier', 'oasis', 'rose', 'majlis'));

create or replace function private.enforce_premium_template_gate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.template_key is distinct from 'majlis' then
    return new;
  end if;
  -- Grandfather: already on Majlis (downgrade/expiry never strips it,
  -- and an unchanged re-save is not a switch into it).
  if tg_op = 'UPDATE' and old.template_key = 'majlis' then
    return new;
  end if;
  -- Platform admins may set it for demo/support salons.
  if exists (
    select 1 from private.platform_admins pa
    where pa.user_id = auth.uid()
  ) then
    return new;
  end if;
  -- Switching in requires a live effective Growth subscription. A
  -- brand-new salon has no subscription row yet (trial starts after
  -- insert on the small plan), so INSERT with 'majlis' is refused.
  if not exists (
    select 1
    from public.salon_subscriptions ss
    where ss.salon_id = new.id
      and private.subscription_effective_plan_key(ss) = 'growth'
      and private.subscription_effective_status(
            ss.status, ss.trial_ends_at, ss.current_period_end)
          in ('trial', 'active')
  ) then
    raise exception 'TEMPLATE_PLAN_REQUIRED' using errcode = '42501';
  end if;
  return new;
end;
$function$;
revoke all on function private.enforce_premium_template_gate()
  from public, anon, authenticated;

drop trigger if exists salons_premium_template_gate on public.salons;
create trigger salons_premium_template_gate
  before insert or update of template_key on public.salons
  for each row execute function private.enforce_premium_template_gate();

commit;
