-- 0148: one-use exception for an already enrolled fingerprint on a paused
-- device. This permits a measured re-enrollment without reopening new or
-- cross-user fingerprint enrollment. The trial is armed separately on dev.
create table if not exists app.biometric_fingerprint_trials (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.biometric_devices(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  enrollment_id text not null,
  firmware text not null check (firmware <> ''),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  command_id uuid,
  check (expires_at > created_at and expires_at <= created_at + interval '10 minutes')
);
alter table app.biometric_fingerprint_trials enable row level security;
revoke all on app.biometric_fingerprint_trials
  from public, anon, authenticated, service_role;
create unique index if not exists biometric_fingerprint_trials_one_open_per_device
  on app.biometric_fingerprint_trials(device_id) where consumed_at is null;

create or replace function app.reject_paused_fingerprint_enrollment()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, app, pg_temp
as $$
declare
  v_trial uuid;
begin
  if new.kind <> 'enroll_fingerprint' then return new; end if;
  if not exists (
    select 1 from public.biometric_devices d
    where d.serial = new.device_serial
      and d.fingerprint_enrollment_paused_at is not null
  ) then return new; end if;

  update app.biometric_fingerprint_trials t
    set consumed_at = clock_timestamp(), command_id = new.id
    from public.biometric_devices d,
         public.biometric_device_enrollments e
    where t.device_id = d.id and d.serial = new.device_serial
      and d.status = 'active' and d.firmware = t.firmware
      and d.fingerprint_enrollment_paused_at is not null
      and e.device_id = d.id and e.member_id = new.member_id
      and e.enrollment_id = new.enrollment_id
      and e.organization_id = new.organization_id
      and e.integration_id = new.integration_id
      and e.enabled and e.is_present
      and e.fingerprint_enrolled_at is not null
      and t.member_id = e.member_id and t.enrollment_id = e.enrollment_id
      and t.consumed_at is null and t.expires_at > now()
    returning t.id into v_trial;
  if v_trial is null then
    raise exception 'Fingerprint enrollment is temporarily paused for this device.'
      using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function app.reject_paused_fingerprint_enrollment()
  from public, anon, authenticated, service_role;
