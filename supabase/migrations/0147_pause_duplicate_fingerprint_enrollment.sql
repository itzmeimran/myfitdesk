-- 0147: per-device emergency pause for fingerprint enrollment while duplicate
-- biometric identities are investigated. Existing fingerprints and face/card
-- enrollment remain usable. The pause is set separately for the dev device.
alter table public.biometric_devices
  add column if not exists fingerprint_enrollment_paused_at timestamptz;

create or replace function app.reject_paused_fingerprint_enrollment()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, app, pg_temp
as $$
begin
  if new.kind = 'enroll_fingerprint' and exists (
    select 1 from public.biometric_devices d
    where d.serial = new.device_serial
      and d.fingerprint_enrollment_paused_at is not null
  ) then
    raise exception 'Fingerprint enrollment is temporarily paused for this device.'
      using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function app.reject_paused_fingerprint_enrollment()
  from public, anon, authenticated, service_role;

drop trigger if exists reject_paused_fingerprint_enrollment
  on public.biometric_device_commands;
create trigger reject_paused_fingerprint_enrollment
  before insert on public.biometric_device_commands
  for each row execute function app.reject_paused_fingerprint_enrollment();
