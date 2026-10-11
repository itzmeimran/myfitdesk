-- 0113 repair: the tracking-period triggers, exactly as in the final
-- supabase/migrations/0113_smart_access.sql. Only needed if 0113_verify.sql
-- reports the trigger rows as FAIL (an early draft of 0113 inserted the
-- tracking period from a BEFORE trigger, which fails its foreign key the
-- first time an integration is created). Safe to run on a project that
-- already has the final version: everything is create-or-replace /
-- drop-if-exists, and no row is touched.
begin;

-- Tracking periods follow enabled+verified. activated_at is stamped BEFORE
-- the write; the period row is written AFTER it (its FK needs the row).
create or replace function app.biometric_integration_stamp_activation()
returns trigger
language plpgsql
set search_path = public, app, pg_temp
as $$
begin
  if new.is_enabled and new.configuration_status = 'verified' and new.activated_at is null then
    new.activated_at := now();
  end if;
  return new;
end;
$$;

create or replace function app.biometric_tracking_period_sync()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_was boolean := tg_op = 'UPDATE' and old.is_enabled and old.configuration_status = 'verified';
  v_now boolean := new.is_enabled and new.configuration_status = 'verified';
begin
  if v_now and not v_was then
    insert into public.biometric_tracking_periods (organization_id, integration_id)
    values (new.organization_id, new.id)
    on conflict do nothing;
  elsif v_was and not v_now then
    update public.biometric_tracking_periods
       set ended_at = now()
     where integration_id = new.id and ended_at is null;
  end if;
  return null;
end;
$$;

drop trigger if exists biometric_integration_stamp_activation on public.biometric_integrations;
create trigger biometric_integration_stamp_activation
  before insert or update of is_enabled, configuration_status on public.biometric_integrations
  for each row execute function app.biometric_integration_stamp_activation();
drop trigger if exists biometric_tracking_period_sync on public.biometric_integrations;
create trigger biometric_tracking_period_sync
  after insert or update of is_enabled, configuration_status on public.biometric_integrations
  for each row execute function app.biometric_tracking_period_sync();

revoke execute on function app.biometric_tracking_period_sync() from public, anon, authenticated;
revoke execute on function app.biometric_integration_stamp_activation() from public, anon, authenticated;

commit;
