-- Use the opted-in device model for the existing fingerprint backup controls.
-- Dispatch requires an authorized manual request or a confirmed enrollment.
create function app.k90_model_enrollment_job(p_device_id uuid, p_enrollment_id uuid, p_job_id bigint, p_phase text)
returns boolean language sql stable security definer set search_path = pg_catalog
as $$
  select app.k90_model_freeze_enabled(p_device_id)
    and p_phase in ('backup', 'restore_user', 'restore_fingerprint', 'verify_restore')
    and exists (
      select 1
      from app.k90_fingerprint_jobs j
      join public.biometric_device_enrollments e on e.id=j.enrollment_id and e.device_id=j.device_id
      where j.id=p_job_id and j.device_id=p_device_id and j.enrollment_id=p_enrollment_id and j.phase=p_phase
        and (
          j.requested_by is not null
          or (p_phase='backup' and exists (
            select 1 from public.biometric_device_commands c
            where c.id=j.enrollment_command_id and c.device_enrollment_id=e.id and c.member_id=e.member_id
              and c.organization_id=e.organization_id and c.integration_id=e.integration_id
              and c.device_serial=e.device_serial and c.enrollment_id=e.enrollment_id
              and c.kind='enroll_fingerprint' and c.status='succeeded'
          ))
        )
    );
$$;

revoke all on function app.k90_model_enrollment_job(uuid,uuid,bigint,text)
  from public, anon, authenticated, service_role;

do $migration$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('app.queue_k90_fingerprint_backup_on_enrollment()', 1,
     $old$and d.firmware='Ver 6.60 Apr 13 2022'$old$,
     $new$and (d.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id))$new$),
    ('public.enable_k90_fingerprint_backup(uuid,uuid)', 1,
     $old$and d.firmware='Ver 6.60 Apr 13 2022'$old$,
     $new$and (d.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id))$new$),
    ('public.refresh_k90_fingerprint_inventory(uuid,uuid)', 1,
     $old$and d.firmware='Ver 6.60 Apr 13 2022'$old$,
     $new$and (d.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id))$new$),
    ('public.k90_fingerprint_panel(uuid,uuid)', 1,
     $old$and b.source_firmware=d.firmware$old$,
     $new$and (b.source_firmware=d.firmware or app.k90_model_freeze_enabled(d.id))$new$),
    ('public.queue_k90_fingerprint_operation(uuid,uuid,boolean)', 1,
     $old$or device.firmware is distinct from 'Ver 6.60 Apr 13 2022' or device.status <> 'active'$old$,
     $new$or (device.firmware is distinct from 'Ver 6.60 Apr 13 2022' and not app.k90_model_freeze_enabled(device.id))
    or device.status <> 'active'$new$),
    ('public.queue_k90_fingerprint_operation(uuid,uuid,boolean)', 1,
     $old$or backup.fingerprint_ciphertext is null or backup.source_firmware is distinct from device.firmware$old$,
     $new$or backup.fingerprint_ciphertext is null
       or (backup.source_firmware is distinct from device.firmware and not app.k90_model_freeze_enabled(device.id))$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)', 3,
     $old$or app.k90_model_archive_restore_job(device.id,j.enrollment_id,j.archive_restore_command_id,j.phase)$old$,
     $new$or app.k90_model_archive_restore_job(device.id,j.enrollment_id,j.archive_restore_command_id,j.phase)
           or app.k90_model_enrollment_job(device.id,j.enrollment_id,j.id,j.phase)$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)', 1,
     $old$or app.k90_model_archive_restore_job(device.id,job.enrollment_id,job.archive_restore_command_id,job.phase)$old$,
     $new$or app.k90_model_archive_restore_job(device.id,job.enrollment_id,job.archive_restore_command_id,job.phase)
                       or app.k90_model_enrollment_job(device.id,job.enrollment_id,job.id,job.phase)$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)', 1,
     $old$values (enrollment.id,device.firmware,key_ref$old$,
     $new$values (enrollment.id,coalesce(device.firmware,'unknown'),key_ref$new$),
    ('app.guard_biometric_k90_pro_backup()', 1,
     $old$d.firmware = new.source_firmware$old$,
     $new$coalesce(d.firmware, 'unknown') = new.source_firmware$new$),
    ('app.guard_biometric_k90_pro_backup()', 1,
     $old$and matching firmware.$old$,
     $new$and matching backup source metadata.$new$)
  ) as changes(signature, expected_matches, before_text, after_text)
  loop
    definition := pg_get_functiondef(patch.signature::regprocedure);
    if length(definition) - length(replace(definition,patch.before_text,'')) <>
       patch.expected_matches * length(patch.before_text) then
      raise exception 'Unexpected K90 model patch point in %', patch.signature;
    end if;
    execute replace(definition,patch.before_text,patch.after_text);
  end loop;
end;
$migration$;
