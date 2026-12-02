-- K90 RFID backup, expiry and verified renewal. Requires 0209 through 0212.
-- Capture for every configured K90. Enable removal on the exact device/firmware
-- for a test enrollment first, then for all enrollments after physical acceptance.
begin;

alter table app.biometric_k90_pro_backups
  add column card_captured_at timestamptz,
  add column card_enrollment_version timestamptz,
  add column card_with_fingerprint boolean;
alter table app.k90_fingerprint_jobs
  add column card_step text check (card_step in ('capture','verify','verified')),
  add column card_enrollment_version timestamptz;

create table app.k90_card_acceptance (
  device_id uuid primary key references public.biometric_devices(id) on delete cascade,
  firmware text not null,
  trial_enrollment uuid references public.biometric_device_enrollments(id) on delete cascade,
  accepted_at timestamptz,
  check ((trial_enrollment is null) = (accepted_at is not null))
);
alter table app.k90_card_acceptance enable row level security;
revoke all on app.k90_card_acceptance from public,anon,authenticated,service_role;

create function app.k90_card_accepted(e public.biometric_device_enrollments)
returns boolean language sql stable set search_path=pg_catalog as $$
  select exists(select 1 from app.k90_card_acceptance a join public.biometric_devices d on d.id=a.device_id
    where d.id=e.device_id and a.firmware=d.firmware and (a.accepted_at is not null or a.trial_enrollment=e.id));
$$;

create or replace function app.k90_backup_ready(p_enrollment uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
  select exists (
    select 1 from public.biometric_device_enrollments e
    join public.biometric_devices d on d.id=e.device_id and d.organization_id=e.organization_id
    join app.biometric_k90_pro_backups b on b.device_enrollment_id=e.id
    where e.id=p_enrollment and e.member_id is not null and e.face_status='none'
      and (b.source_firmware=d.firmware or app.k90_model_freeze_enabled(d.id))
      and case when b.card_ciphertext is null then
        e.card_status='none' and b.fingerprint_ciphertext is not null
        and b.captured_at>=coalesce(e.fingerprint_enrolled_at,'-infinity'::timestamptz)
      else
        app.k90_card_accepted(e) and b.card_captured_at is not null and b.card_with_fingerprint is not null
        and (not e.is_present or (e.card_status='enrolled' and b.card_enrollment_version=e.card_enrolled_at
          and b.card_with_fingerprint=(e.fingerprint_status='enrolled') and e.fingerprint_status in ('none','enrolled')))
        and (not b.card_with_fingerprint or (b.fingerprint_ciphertext is not null
          and b.captured_at>=coalesce(e.fingerprint_enrolled_at,'-infinity'::timestamptz)))
      end
  );
$$;

-- Called inside the device lock after device/relay/entitlement checks.
create function app.k90_track_cards(p_device uuid)
returns void language plpgsql set search_path=pg_catalog as $$
begin
  insert into app.k90_lifecycle_targets as t (device_id,member_id,enrollment_id,expiry_enabled,freeze_only)
  select e.device_id,e.member_id,e.id,true,false
    from public.biometric_device_enrollments e join public.biometric_devices d on d.id=e.device_id
    join public.members m on m.id=e.member_id and m.organization_id=d.organization_id and m.branch_id=d.branch_id
    where e.device_id=p_device and e.enabled and e.is_present and e.card_status='enrolled'
      and e.card_enrolled_at is not null and e.face_status='none' and e.fingerprint_status in ('none','enrolled')
  on conflict (device_id,member_id) do update set enrollment_id=excluded.enrollment_id,expiry_enabled=true,freeze_only=false
    where t.state='watching' and t.removed_at is null and t.removal_job_id is null
      and (not t.expiry_enabled or t.enrollment_id is distinct from excluded.enrollment_id);

  insert into app.k90_fingerprint_jobs(device_id,enrollment_id,phase,fingerprint_enrolled_at,card_step,card_enrollment_version)
  select e.device_id,e.id,'backup',coalesce(e.fingerprint_enrolled_at,e.card_enrolled_at),'capture',e.card_enrolled_at
    from app.k90_lifecycle_targets t join public.biometric_device_enrollments e on e.id=t.enrollment_id
    left join app.biometric_k90_pro_backups b on b.device_enrollment_id=e.id
    where t.device_id=p_device and e.device_id=t.device_id and e.member_id=t.member_id and t.expiry_enabled
      and t.state in ('watching','waiting_backup','waiting_inventory') and t.removed_at is null and t.removal_job_id is null
      and e.enabled and e.is_present and e.card_status='enrolled' and e.card_enrolled_at is not null
      and e.face_status='none' and e.fingerprint_status in ('none','enrolled')
      and (b.card_ciphertext is null or b.card_enrollment_version is distinct from e.card_enrolled_at
        or b.card_with_fingerprint is distinct from (e.fingerprint_status='enrolled')
        or (app.k90_card_accepted(e) and app.k90_lifecycle_desired_removal(e.device_id,e.member_id,now()) is not null
          and b.card_captured_at<now()-interval '5 minutes'))
      and not exists(select 1 from app.k90_fingerprint_jobs j where j.enrollment_id=e.id and j.card_step='capture'
        and j.status='failed' and greatest(j.created_at,j.sent_at)>now()-interval '10 minutes')
  on conflict do nothing;
end;
$$;

-- A query result is accepted only for the authenticated relay's single sent job,
-- on its original enrollment and card version. Plaintext stays inside the Worker.
create function app.k90_card_exchange(device public.biometric_devices,enrollment public.biometric_device_enrollments,
  job app.k90_fingerprint_jobs,op text,pin text,reply_id integer,result_code integer,cipher text)
returns jsonb language plpgsql set search_path=pg_catalog as $$
declare
  wire_id integer := 1870000000+job.id;
  b app.biometric_k90_pro_backups%rowtype;
  kid uuid;
  key_hex text;
  key_name text := 'mfd_k90_fp_v1_'||enrollment.id::text;
  envelope bytea;
begin
  if job.card_step='capture' and (not enrollment.enabled or not enrollment.is_present or enrollment.card_status<>'enrolled'
    or enrollment.card_enrolled_at is distinct from job.card_enrollment_version or enrollment.face_status<>'none'
    or enrollment.fingerprint_status not in ('none','enrolled')
    or (enrollment.fingerprint_status='enrolled' and enrollment.fingerprint_enrolled_at is distinct from job.fingerprint_enrolled_at)) then
    update app.k90_fingerprint_jobs set status='failed',error_code='card_enrollment_changed' where id=job.id;
    return null;
  end if;
  if op='claim' and job.status='queued' then
    update app.k90_fingerprint_jobs set status='sent',sent_at=clock_timestamp() where id=job.id;
    return jsonb_build_object('id',wire_id,'pin',enrollment.enrollment_id,'cardAction',job.card_step);
  end if;
  if job.status<>'sent' then return null; end if;
  if op='result' and reply_id=wire_id then
    if result_code<>0 then update app.k90_fingerprint_jobs set status='failed',error_code='device_'||result_code where id=job.id; end if;
    return jsonb_build_object('handled',true);
  end if;
  if op not in ('prepare_card','commit_card') or pin is distinct from enrollment.enrollment_id then return null; end if;
  select * into b from app.biometric_k90_pro_backups where device_enrollment_id=enrollment.id;
  select v.id,v.decrypted_secret into kid,key_hex from vault.decrypted_secrets v where v.name=key_name;
  if kid is null and job.card_step='capture' and op='prepare_card' and b.encryption_key_id is null then
    kid:=vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),key_name,'Device-enrollment credential key');
    select v.decrypted_secret into key_hex from vault.decrypted_secrets v where v.id=kid;
  end if;
  if kid is null or key_hex !~ '^[0-9a-f]{64}$' or (b.encryption_key_id is not null and b.encryption_key_id<>kid::text) then return null; end if;
  if op='prepare_card' then
    return jsonb_build_object('id',wire_id,'pin',pin,'cardAction',job.card_step,'enrollmentId',enrollment.id,'keyHex',key_hex,
      'ciphertext',case when job.card_step='verify' then encode(b.card_ciphertext,'base64') end);
  end if;
  if reply_id is distinct from wire_id or cipher is null or cipher !~ '^[A-Za-z0-9+/]{38,64}={0,2}$' then return null; end if;
  envelope:=decode(cipher,'base64');
  if octet_length(envelope) not between 29 and 48 then return null; end if;
  if job.card_step='capture' then
    insert into app.biometric_k90_pro_backups(device_enrollment_id,source_firmware,encryption_key_id,card_ciphertext,
      card_captured_at,card_enrollment_version,card_with_fingerprint)
      values(enrollment.id,coalesce(device.firmware,'unknown'),kid::text,envelope,clock_timestamp(),enrollment.card_enrolled_at,
        enrollment.fingerprint_status='enrolled')
      on conflict(device_enrollment_id) do update set card_ciphertext=excluded.card_ciphertext,
        card_captured_at=excluded.card_captured_at,card_enrollment_version=excluded.card_enrollment_version,
        card_with_fingerprint=excluded.card_with_fingerprint;
  elsif job.card_step='verify' and envelope=b.card_ciphertext then
    if b.card_with_fingerprint then
      update app.k90_fingerprint_jobs set status='queued',sent_at=null,card_step='verified' where id=job.id;
      return jsonb_build_object('handled',true);
    end if;
    update public.biometric_device_enrollments set is_present=true,enabled=true,disabled_reason=null,
      card_status='enrolled',card_enrolled_at=b.card_enrollment_version where id=enrollment.id;
    insert into public.biometric_device_users(organization_id,integration_id,device_serial,enrollment_id)
      values(device.organization_id,device.integration_id,device.serial,enrollment.enrollment_id) on conflict do nothing;
  else return null;
  end if;
  update app.k90_fingerprint_jobs set status='done' where id=job.id;
  return jsonb_build_object('handled',true);
end;
$$;

revoke all on function app.k90_card_accepted(public.biometric_device_enrollments),app.k90_track_cards(uuid),
  app.k90_card_exchange(public.biometric_devices,public.biometric_device_enrollments,app.k90_fingerprint_jobs,text,text,integer,integer,text)
  from public,anon,authenticated,service_role;

-- Keep the network admission, ownership checks, membership recheck and counted
-- inventory guards from the installed relay. Each edit must match exactly once.
do $migration$
declare
  relay regprocedure:='public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)'::regprocedure;
  reconcile regprocedure:='app.k90_reconcile_lifecycle(uuid,timestamptz)'::regprocedure;
  ownership regprocedure:='app.k90_owns_archive_removal(public.biometric_device_enrollments,public.biometric_devices)'::regprocedure;
  dispatch regprocedure:='app.k90_model_enrollment_job(uuid,uuid,bigint,text)'::regprocedure;
  patch record;
  definition text;
begin
  for patch in select * from (values
    (ownership,$old$and e.card_status='none' and e.face_status='none'$old$,
     $new$and e.card_status in ('none','enrolled') and e.face_status='none'$new$),
    (ownership,$old$and ((e.fingerprint_status='enrolled'$old$,
     $new$and (e.card_status='enrolled' or (e.fingerprint_status='enrolled'$new$),
    (dispatch,$old$j.requested_by is not null$old$,
     $new$j.requested_by is not null or (p_phase='backup' and j.card_step='capture' and exists (
              select 1 from app.k90_lifecycle_targets t where t.device_id=e.device_id and t.enrollment_id=e.id and t.expiry_enabled))$new$),
    (reconcile,$old$  for target in$old$,$new$  perform app.k90_track_cards(p_device_id);
  for target in$new$),
    (reconcile,$old$and e.face_status='none' and e.card_status='none'
         and not exists$old$,
     $new$and e.face_status='none' and (e.card_status='none' or (e.card_status='enrolled'
           and (b.fingerprint_ciphertext is null or b.captured_at<e.fingerprint_enrolled_at)))
         and not exists$new$),
    (reconcile,$old$and j.fingerprint_enrolled_at=e.fingerprint_enrolled_at and j.status='failed'$old$,
     $new$and j.card_step is null and j.fingerprint_enrolled_at=e.fingerprint_enrolled_at and j.status='failed'$new$),
    (relay,$old$  if not found or (job.phase='backup' and (not enrollment.is_present$old$,
     $new$  if found and job.card_step in ('capture','verify') then
    return app.k90_card_exchange(device,enrollment,job,p_operation,p_pin,p_device_command_id,p_result,p_ciphertext);
  end if;
  if not found or (job.phase='backup' and (not enrollment.is_present$new$),
    (relay,$old$  command_id := case when$old$,
     $new$  select * into backup from app.biometric_k90_pro_backups where device_enrollment_id=enrollment.id;
  command_id := case when$new$),
    (relay,$old$phase=case when job.phase in ('restore_user','repair_name') then 'restore_fingerprint' else 'verify_restore' end where id=job.id;$old$,
     $new$phase=case when job.phase in ('restore_user','repair_name') and backup.card_with_fingerprint is distinct from false
                   then 'restore_fingerprint' else 'verify_restore' end,
        card_step=case when backup.card_ciphertext is not null and (job.phase='restore_fingerprint'
                     or (job.phase='restore_user' and backup.card_with_fingerprint=false)) then 'verify' end
        where id=job.id;$new$),
    (relay,$old$if job.phase<>'backup' and (backup.fingerprint_ciphertext is null$old$,
     $new$if job.phase<>'backup' and ((backup.fingerprint_ciphertext is null and
       not (backup.card_ciphertext is not null and backup.card_with_fingerprint is false and job.phase in ('remove_user','restore_user')))$new$),
    (relay,$old$if not enrollment.enabled or not enrollment.is_present or enrollment.card_status<>'none' or enrollment.face_status<>'none'
       or backup.card_ciphertext is not null$old$,
     $new$if not enrollment.enabled or not enrollment.is_present or not app.k90_backup_ready(enrollment.id)
       or (enrollment.card_status='enrolled' and (backup.card_captured_at is null or backup.card_captured_at<clock_timestamp()-interval '5 minutes'))$new$),
    (relay,$old$    action := jsonb_build_object('id',command_id,'command',user_command);
  else
    key_name$old$,
     $new$    if backup.card_ciphertext is not null then
      if not app.k90_backup_ready(enrollment.id) then return null; end if;
      select v.decrypted_secret into key_hex from vault.decrypted_secrets v where v.id::text=backup.encryption_key_id
        and v.name='mfd_k90_fp_v1_'||enrollment.id::text;
      if key_hex is null or key_hex !~ '^[0-9a-f]{64}$' then return null; end if;
      action:=jsonb_build_object('id',command_id,'cardAction','restore','userCommand',user_command,
        'pin',enrollment.enrollment_id,'enrollmentId',enrollment.id,'keyHex',key_hex,'ciphertext',encode(backup.card_ciphertext,'base64'));
    else
      action := jsonb_build_object('id',command_id,'command',user_command);
    end if;
  else
    key_name$new$),
    (relay,$old$        update public.biometric_device_enrollments set is_present=true,enabled=true,disabled_reason=null,fingerprint_status='enrolled',$old$,
     $new$        if backup.card_ciphertext is not null and job.card_step is distinct from 'verified' then return null; end if;
        update public.biometric_device_enrollments set is_present=true,enabled=true,disabled_reason=null,fingerprint_status='enrolled',
          card_status=case when job.card_step='verified' then 'enrolled' else card_status end,
          card_enrolled_at=case when job.card_step='verified' then backup.card_enrollment_version else card_enrolled_at end,$new$)
  ) edits(signature,before_text,after_text)
  loop
    definition:=pg_get_functiondef(patch.signature);
    if length(definition)-length(replace(definition,patch.before_text,''))<>length(patch.before_text) then
      raise exception 'Expected one RFID patch point in %: %',patch.signature,left(patch.before_text,60);
    end if;
    execute replace(definition,patch.before_text,patch.after_text);
  end loop;
end;
$migration$;

commit;
