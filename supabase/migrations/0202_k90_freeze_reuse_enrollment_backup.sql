-- Reuse a current backup for the same enrollment on the explicitly enabled
-- K90 Pro. A firmware report change alone does not make that backup stale.
do $migration$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('app.k90_reconcile_lifecycle(uuid,timestamptz)',
     $old$backup_ready:=coalesce(b.fingerprint_ciphertext is not null and b.card_ciphertext is null and b.source_firmware=d.firmware$old$,
     $new$backup_ready:=coalesce(b.fingerprint_ciphertext is not null and b.card_ciphertext is null
        and (b.source_firmware=d.firmware
             or (app.k90_model_freeze_enabled(d.id)
                 and (wanted='freeze' or (target.reason='freeze' and target.removed_at is not null))))$new$),
    ('app.k90_reconcile_lifecycle(uuid,timestamptz)',
     $old$    if not backup_ready then$old$,
     $new$    if backup_ready and wanted='freeze' and target.state='waiting_backup'
       and app.k90_model_freeze_enabled(d.id) then
      update app.k90_fingerprint_jobs j
      set status='failed', error_code='existing_freeze_backup_ready'
      where j.device_id=d.id and j.enrollment_id=e.id and j.phase='backup' and j.status='queued';
    end if;
    if not backup_ready then$new$),
    ('app.k90_reconcile_lifecycle(uuid,timestamptz)',
     $old$and j.fingerprint_enrolled_at=e.fingerprint_enrolled_at and j.status='failed')$old$,
     $new$and j.fingerprint_enrolled_at=e.fingerprint_enrolled_at and j.status='failed'
           and j.error_code is distinct from 'existing_freeze_backup_ready')$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)',
     $old$backup.fingerprint_ciphertext is null or backup.source_firmware is distinct from device.firmware$old$,
     $new$backup.fingerprint_ciphertext is null
     or (backup.source_firmware is distinct from device.firmware
         and not (app.k90_model_freeze_enabled(device.id)
                  and app.k90_model_freeze_job(device.id,job.enrollment_id,job.id,job.phase)))$new$),
    ('app.signal_k90_membership_freeze()',
     $old$begin
  perform app.wake_biometric_device(d.serial)$old$,
     $new$begin
  begin
    perform app.k90_reconcile_lifecycle(d.id, clock_timestamp())
    from app.k90_model_freeze_devices config
    join public.biometric_devices d on d.id=config.device_id and d.organization_id=new.organization_id
    join public.biometric_device_enrollments e on e.device_id=d.id and e.member_id=new.member_id
      and e.organization_id=d.organization_id
    where app.k90_model_freeze_enabled(d.id)
      and (new.status='frozen' or app.k90_membership_current(new.member_id,clock_timestamp()));
  exception when others then
    raise warning 'K90 membership terminal sync will retry: %', sqlerrm;
  end;

  perform app.wake_biometric_device(d.serial)$new$),
    ('app.signal_k90_membership_freeze()',
     $old$    and app.smart_access_active(d.organization_id);$old$,
     $new$    and app.smart_access_active(d.organization_id)
    and (not app.k90_model_freeze_enabled(d.id) or new.status='frozen'
         or app.k90_membership_current(new.member_id,clock_timestamp()));$new$)
  ) as changes(signature, before_text, after_text)
  loop
    definition := pg_get_functiondef(patch.signature::regprocedure);
    if length(definition) - length(replace(definition,patch.before_text,'')) <> length(patch.before_text) then
      raise exception 'Expected one freeze action patch point in %', patch.signature;
    end if;
    execute replace(definition,patch.before_text,patch.after_text);
  end loop;
end;
$migration$;
