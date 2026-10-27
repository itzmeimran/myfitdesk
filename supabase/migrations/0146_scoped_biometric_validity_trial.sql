-- 0146: allow one exact-firmware, exact-command date update for physical
-- credential-preservation acceptance. General date dispatch remains gated.
-- Requires 0137 and 0139. This migration does not arm any trial.
create table if not exists app.biometric_validity_trials (
  command_id uuid primary key references public.biometric_device_commands(id) on delete cascade,
  device_id uuid not null references public.biometric_devices(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  firmware text not null check (firmware <> ''),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  check (expires_at > created_at and expires_at <= created_at + interval '15 minutes')
);
alter table app.biometric_validity_trials enable row level security;
revoke all on app.biometric_validity_trials from public, anon, authenticated, service_role;

create or replace function app.biometric_validity_trial_allowed(p_command uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
  select exists (
    select 1 from app.biometric_validity_trials t
    join public.biometric_device_commands c on c.id=t.command_id
    join public.biometric_device_enrollments e on e.id=c.device_enrollment_id
    join public.biometric_devices d on d.id=t.device_id
    join public.members m on m.id=t.member_id
    where t.command_id=p_command and t.expires_at>now()
      and c.kind='set_validity' and c.status='queued'
      and c.member_id=t.member_id and c.enrollment_id=e.enrollment_id
      and e.device_id=d.id and e.member_id=m.id and e.enabled and e.is_present
      and e.organization_id=d.organization_id and m.organization_id=d.organization_id
      and d.serial=c.device_serial and d.status='active' and d.push_dialect='acc'
      and d.writes_quarantined_at is null and d.firmware=t.firmware
      and m.deleted_at is null
  );
$$;
revoke all on function app.biometric_validity_trial_allowed(uuid) from public, anon, authenticated, service_role;

-- claim_next_biometric_command is redefined below from 0139, changing only
-- the set_validity filter to also accept the one registered trial command.

do $$
declare
  v_definition text;
  v_old text := 'and (kind<>''set_validity'' or app.biometric_validity_supported(v_dev.id))';
  v_new text := 'and (kind<>''set_validity'' or app.biometric_validity_supported(v_dev.id) or app.biometric_validity_trial_allowed(id))';
begin
  v_definition := pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure);
  if v_definition is null or length(v_definition)-length(replace(v_definition,v_old,'')) <> length(v_old) then
    raise exception 'The current device claim function is not the expected 0139 version; review it before adding a trial.';
  end if;
  execute replace(v_definition,v_old,v_new);
end;
$$;