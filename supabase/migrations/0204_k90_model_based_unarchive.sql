-- On the opted-in K90 Pro, allow unarchive restoration by model.
-- An archive restore must reference a verified, identity-scoped deletion.
alter table app.k90_fingerprint_jobs add column archive_restore_command_id uuid
  references public.biometric_device_commands(id) on delete set null;

create index k90_fingerprint_jobs_archive_restore_idx
  on app.k90_fingerprint_jobs(archive_restore_command_id)
  where archive_restore_command_id is not null;

create function app.k90_model_archive_restore_job(
  p_device_id uuid, p_enrollment_id uuid, p_command_id uuid, p_phase text
)
returns boolean language sql stable security definer set search_path = pg_catalog
as $$
  select p_phase in ('restore_user', 'restore_fingerprint', 'verify_restore')
    and app.k90_model_freeze_enabled(p_device_id)
    and exists (
      select 1
      from public.biometric_device_enrollments e
      join public.biometric_device_commands c on c.id=p_command_id and c.device_enrollment_id=e.id
        and c.member_id=e.member_id and c.organization_id=e.organization_id
        and c.integration_id=e.integration_id and c.device_serial=e.device_serial
        and c.enrollment_id=e.enrollment_id and c.kind='delete_user' and c.status='succeeded'
      join app.biometric_removal_checks proof on proof.command_id=c.id and proof.device_id=e.device_id
        and proof.target_pin=e.enrollment_id and proof.status='verified' and proof.observed_read_id is not null
      where e.id=p_enrollment_id and e.device_id=p_device_id
    );
$$;

revoke all on function app.k90_model_archive_restore_job(uuid,uuid,uuid,text)
  from public, anon, authenticated, service_role;

do $migration$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('app.queue_k90_archive_restore(uuid,timestamptz)', 1,
     $old$and d.firmware='Ver 6.60 Apr 13 2022'$old$,
     $new$and (d.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id))$new$),
    ('app.queue_k90_archive_restore(uuid,timestamptz)', 1,
     $old$and b.source_firmware=d.firmware$old$,
     $new$and (b.source_firmware=d.firmware or app.k90_model_freeze_enabled(d.id))$new$),
    ('app.k90_process_archive_restores(uuid)', 1,
     $old$select q.enrollment_id,e.enrollment_id as pin,$old$,
     $new$select q.enrollment_id,q.removal_command_id,e.enrollment_id as pin,$new$),
    ('app.k90_process_archive_restores(uuid)', 1,
     $old$and b.source_firmware=d.firmware$old$,
     $new$and (b.source_firmware=d.firmware or app.k90_model_freeze_enabled(d.id))$new$),
    ('app.k90_process_archive_restores(uuid)', 1,
     $old$insert into app.k90_fingerprint_jobs(device_id,enrollment_id,phase,fingerprint_enrolled_at)
    values(p_device_id,target.enrollment_id,'restore_user',coalesce(target.fingerprint_enrolled_at,target.captured_at))$old$,
     $new$insert into app.k90_fingerprint_jobs(device_id,enrollment_id,phase,fingerprint_enrolled_at,archive_restore_command_id)
    values(p_device_id,target.enrollment_id,'restore_user',coalesce(target.fingerprint_enrolled_at,target.captured_at),
           case when app.k90_model_freeze_enabled(p_device_id) then target.removal_command_id end)$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)', 1,
     $old$if device.firmware='Ver 6.60 Apr 13 2022' then
      perform app.k90_process_archive_restores(device.id);$old$,
     $new$if device.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(device.id) then
      perform app.k90_process_archive_restores(device.id);$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)', 3,
     $old$app.k90_model_freeze_job(device.id,j.enrollment_id,j.id,j.phase)$old$,
     $new$app.k90_model_freeze_job(device.id,j.enrollment_id,j.id,j.phase)
           or app.k90_model_archive_restore_job(device.id,j.enrollment_id,j.archive_restore_command_id,j.phase)$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)', 1,
     $old$and app.k90_model_freeze_job(device.id,job.enrollment_id,job.id,job.phase)$old$,
     $new$and (app.k90_model_freeze_job(device.id,job.enrollment_id,job.id,job.phase)
                       or app.k90_model_archive_restore_job(device.id,job.enrollment_id,job.archive_restore_command_id,job.phase))$new$)
  ) as changes(signature, expected_matches, before_text, after_text)
  loop
    definition := pg_get_functiondef(patch.signature::regprocedure);
    if length(definition) - length(replace(definition,patch.before_text,'')) <>
       patch.expected_matches * length(patch.before_text) then
      raise exception 'Unexpected K90 unarchive patch point in %', patch.signature;
    end if;
    execute replace(definition,patch.before_text,patch.after_text);
  end loop;
end;
$migration$;
