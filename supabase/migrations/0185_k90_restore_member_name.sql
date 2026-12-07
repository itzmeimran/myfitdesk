-- 0185: Use the member's saved name when recreating a K90 Pro user.
-- The private repair phase can correct an already-restored fingerprint-only identity in place.
alter table app.k90_fingerprint_jobs drop constraint k90_fingerprint_jobs_phase_check;
alter table app.k90_fingerprint_jobs add constraint k90_fingerprint_jobs_phase_check
  check (phase in ('backup','restore_user','restore_fingerprint','verify_restore','remove_user','repair_name'));

do $migration$
declare
  v_definition text:=pg_get_functiondef('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)'::regprocedure);
  v_change record;
  v_repair text:=$repair$
  elsif p_operation='claim' and job.phase='repair_name' then
    if not enrollment.enabled or not enrollment.is_present or enrollment.fingerprint_status<>'enrolled'
       or enrollment.card_status<>'none' or enrollment.face_status<>'none'
       or backup.card_ciphertext is not null then
      update app.k90_fingerprint_jobs set status='failed',error_code='name_repair_identity_changed' where id=job.id;
      return null;
    end if;
    if app.k90_inventory_snapshot(device.id,clock_timestamp()-interval '5 minutes') is null then
      perform app.ensure_biometric_inventory_read(device.id);
      return null;
    end if;
    if not (enrollment.enrollment_id=any(app.k90_inventory_snapshot(device.id,clock_timestamp()-interval '5 minutes')))
       or not exists(select 1 from public.biometric_device_users u
         where u.integration_id=device.integration_id and u.device_serial=device.serial and u.enrollment_id=enrollment.enrollment_id) then
      update app.k90_fingerprint_jobs set status='failed',error_code='name_repair_identity_unverified' where id=job.id;
      return null;
    end if;
    user_command := 'DATA UPDATE USERINFO PIN='||enrollment.enrollment_id||chr(9)||'Name='||
      (select coalesce(app.biometric_name_for_device(m.first_name,m.last_name),enrollment.enrollment_id)
       from public.members m where m.id=enrollment.member_id and m.organization_id=device.organization_id);
    action := jsonb_build_object('id',command_id,'command',user_command);
  elsif p_operation='claim' and job.phase='restore_user' then
$repair$;
begin
  for v_change in select * from (values
    ('app.biometric_member_device_name(device.id,enrollment.member_id)',
     '(select coalesce(app.biometric_name_for_device(m.first_name,m.last_name),enrollment.enrollment_id) from public.members m where m.id=enrollment.member_id and m.organization_id=device.organization_id)'),
    ('if job.phase in (''restore_user'',''restore_fingerprint'',''verify_restore'') and not exists',
     'if job.phase in (''restore_user'',''restore_fingerprint'',''verify_restore'',''repair_name'') and not exists'),
    ('when ''restore_user'' then 1', 'when ''repair_name'' then 1 when ''restore_user'' then 1'),
    ('elsif job.phase in (''restore_user'',''restore_fingerprint'') then',
     'elsif job.phase in (''restore_user'',''restore_fingerprint'',''repair_name'') then'),
    ('phase=case job.phase when ''restore_user'' then ''restore_fingerprint'' else ''verify_restore'' end',
     'phase=case when job.phase in (''restore_user'',''repair_name'') then ''restore_fingerprint'' else ''verify_restore'' end'),
    ('  elsif p_operation=''claim'' and job.phase=''restore_user'' then',btrim(v_repair,chr(10)))
  ) patch(before_text,after_text)
  loop
    if (length(v_definition)-length(replace(v_definition,v_change.before_text,'')))<>length(v_change.before_text) then
      raise exception 'Expected one match for the K90 name repair patch';
    end if;
    v_definition:=replace(v_definition,v_change.before_text,v_change.after_text);
  end loop;
  execute v_definition;
end;
$migration$;

