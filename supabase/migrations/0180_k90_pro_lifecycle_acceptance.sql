-- 0180: Lifecycle acceptance for explicitly armed K90 Pro members.
-- No target is armed by this migration. Existing Smart Access archive flows keep their scope.
create table app.k90_lifecycle_targets (
  device_id uuid not null references public.biometric_devices(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  enrollment_id uuid references public.biometric_device_enrollments(id) on delete set null,
  expiry_enabled boolean not null default false,
  state text not null default 'watching'
    check (state in ('watching','waiting_backup','waiting_inventory','removal_queued','removal_sent','verifying_removal','removed','restoring','review')),
  removal_job_id bigint references app.k90_fingerprint_jobs(id) on delete set null,
  reason text check (reason in ('archive','expiry')),
  expected_ids text[],
  verify_after timestamptz,
  removed_at timestamptz,
  review_reason text,
  primary key(device_id,member_id)
);
create index on app.k90_lifecycle_targets(member_id);
create index on app.k90_lifecycle_targets(enrollment_id) where enrollment_id is not null;
create index on app.k90_lifecycle_targets(removal_job_id) where removal_job_id is not null;
alter table app.k90_lifecycle_targets enable row level security;
alter table app.k90_lifecycle_targets force row level security;
revoke all on app.k90_lifecycle_targets from public, anon, authenticated, service_role;

alter table app.k90_fingerprint_jobs drop constraint k90_fingerprint_jobs_phase_check;
alter table app.k90_fingerprint_jobs add constraint k90_fingerprint_jobs_phase_check
  check (phase in ('backup','restore_user','restore_fingerprint','verify_restore','remove_user'));

create function app.k90_membership_current(p_member_id uuid,p_now timestamptz)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
select exists(select 1 from app.member_door_window_at(p_member_id,(p_now at time zone 'Asia/Kolkata')::date) w
 where (p_now at time zone 'Asia/Kolkata')::date between w.start_date and w.end_date);
$$;

create function app.k90_lifecycle_desired_removal(p_device_id uuid,p_member_id uuid,p_now timestamptz)
returns text language sql stable security definer set search_path=pg_catalog as $$
select case when m.deleted_at is not null then 'archive'
 when t.expiry_enabled and not app.k90_membership_current(t.member_id,p_now)
   and exists(select 1 from public.member_subscriptions s where s.member_id=m.id and s.organization_id=m.organization_id
       and s.deleted_at is null and s.status in ('active','expired')) then 'expiry' end
from app.k90_lifecycle_targets t
join public.members m on m.id=t.member_id
join public.biometric_devices d on d.id=t.device_id and d.organization_id=m.organization_id and d.branch_id=m.branch_id
join app.k90_fingerprint_relays r on r.device_id=d.id and r.enabled_at is not null
where t.device_id=p_device_id and t.member_id=p_member_id
  and d.device_model='eSSL K90 Pro' and d.push_dialect='tna' and d.firmware='Ver 6.60 Apr 13 2022'
  and d.status='active' and d.writes_quarantined_at is null and d.validity_command_profile is null
  and app.smart_access_active(d.organization_id);
$$;

create function app.k90_inventory_snapshot(p_device_id uuid,p_after timestamptz)
returns text[] language sql stable security definer set search_path=pg_catalog as $$
select coalesce(array_agg(i.enrollment_id order by i.enrollment_id collate "C") filter (where i.enrollment_id is not null),'{}'::text[])
from app.biometric_inventory_reads r
left join app.biometric_inventory_read_ids i on i.command_id=r.command_id
where r.device_id=p_device_id and r.status='complete' and r.completed_at>=p_after
group by r.command_id
having count(i.enrollment_id)=max(r.expected_count);
$$;

create function app.k90_reconcile_lifecycle(p_device_id uuid,p_now timestamptz default clock_timestamp())
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare
  target app.k90_lifecycle_targets%rowtype;
  e public.biometric_device_enrollments%rowtype;
  b app.biometric_k90_pro_backups%rowtype;
  job app.k90_fingerprint_jobs%rowtype;
  d public.biometric_devices%rowtype;
  wanted text;
  inventory text[];
  queued_id bigint;
  backup_ready boolean;
begin
  if not exists(select 1 from app.k90_lifecycle_targets t where t.device_id=p_device_id) then return; end if;
  select d0.* into d from public.biometric_devices d0
  join app.k90_fingerprint_relays r on r.device_id=d0.id and r.enabled_at is not null
  where d0.id=p_device_id and d0.device_model='eSSL K90 Pro' and d0.push_dialect='tna'
    and d0.firmware='Ver 6.60 Apr 13 2022' and d0.status='active' and d0.writes_quarantined_at is null
    and d0.validity_command_profile is null and app.smart_access_active(d0.organization_id);
  if not found then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('k90-fingerprint:'||p_device_id::text,0));
  for target in select * from app.k90_lifecycle_targets t where t.device_id=p_device_id for update loop
    if target.state='review' then continue; end if;
    select candidate.* into e from public.biometric_device_enrollments candidate
      join public.members m on m.id=candidate.member_id and m.organization_id=d.organization_id and m.branch_id=d.branch_id
      where candidate.device_id=d.id and candidate.member_id=target.member_id and candidate.organization_id=d.organization_id
        and (target.enrollment_id=candidate.id or (target.enrollment_id is null and candidate.enabled))
      order by candidate.enabled desc, candidate.created_at desc limit 1;
    if not found then continue; end if;
    if target.enrollment_id is null then
      update app.k90_lifecycle_targets set enrollment_id=e.id where device_id=d.id and member_id=target.member_id;
    end if;
    wanted:=app.k90_lifecycle_desired_removal(d.id,target.member_id,p_now);
    select * into b from app.biometric_k90_pro_backups where device_enrollment_id=e.id;
    backup_ready:=coalesce(b.fingerprint_ciphertext is not null and b.card_ciphertext is null and b.source_firmware=d.firmware
        and b.captured_at>=coalesce(e.fingerprint_enrolled_at,'-infinity'::timestamptz)
        and e.face_status='none' and e.card_status='none',false);

    if target.removal_job_id is not null then
      select * into job from app.k90_fingerprint_jobs where id=target.removal_job_id;
      if job.status='queued' and wanted is null then
        update app.k90_fingerprint_jobs set status='failed',error_code='access_became_valid' where id=job.id;
        update app.k90_lifecycle_targets set state='watching',removal_job_id=null,reason=null,expected_ids=null
        where device_id=d.id and member_id=target.member_id;
        continue;
      end if;
      if job.status='queued' or (job.status='sent' and job.sent_at>p_now-interval '90 seconds') then continue; end if;
      if job.sent_at is null then
        update app.k90_lifecycle_targets set state='watching',removal_job_id=null,expected_ids=null
        where device_id=d.id and member_id=target.member_id;
        continue;
      end if;
      if target.verify_after is null then
        update app.k90_fingerprint_jobs set status='done' where id=job.id and status='sent';
        update app.biometric_inventory_reads set status='stale',error_code='k90_removal_readback' where device_id=d.id;
        perform app.ensure_biometric_inventory_read(d.id);
        update app.k90_lifecycle_targets set state='verifying_removal',verify_after=p_now
        where device_id=d.id and member_id=target.member_id;
        continue;
      end if;
      inventory:=app.k90_inventory_snapshot(d.id,target.verify_after);
      if inventory is null then
        if target.verify_after<p_now-interval '5 minutes' then
          update app.k90_lifecycle_targets set state='review',review_reason='removal_readback_unavailable'
          where device_id=d.id and member_id=target.member_id;
        end if;
        continue;
      end if;
      if inventory is distinct from target.expected_ids or e.is_present or e.disabled_reason is distinct from 'missing' then
        update app.k90_lifecycle_targets set state='review',review_reason='unexpected_device_inventory'
        where device_id=d.id and member_id=target.member_id;
        continue;
      end if;
      update app.k90_lifecycle_targets set state='removed',removed_at=p_now,removal_job_id=null,verify_after=null,expected_ids=null
      where device_id=d.id and member_id=target.member_id;
      continue;
    end if;

    if target.removed_at is not null then
      if wanted is not null or not app.k90_membership_current(target.member_id,p_now) then continue; end if;
      if e.is_present and e.enabled and target.state='restoring' then
        update app.k90_lifecycle_targets set state='watching',removed_at=null,reason=null
        where device_id=d.id and member_id=target.member_id;
        continue;
      end if;
      if target.state='restoring' then
        if not exists(select 1 from app.k90_fingerprint_jobs j where j.enrollment_id=e.id and j.status in ('queued','sent')) then
          update app.k90_lifecycle_targets set state='review',review_reason='restore_not_verified'
          where device_id=d.id and member_id=target.member_id;
        end if;
        continue;
      end if;
      if not backup_ready or e.is_present or e.disabled_reason is distinct from 'missing' then
        update app.k90_lifecycle_targets set state='review',review_reason='restore_identity_changed'
        where device_id=d.id and member_id=target.member_id;
        continue;
      end if;
      inventory:=app.k90_inventory_snapshot(d.id,p_now-interval '5 minutes');
      if inventory is null then
        perform app.ensure_biometric_inventory_read(d.id);
        continue;
      end if;
      if e.enrollment_id=any(inventory) then
        update app.k90_lifecycle_targets set state='review',review_reason='restore_id_taken'
        where device_id=d.id and member_id=target.member_id;
        continue;
      end if;
      insert into app.k90_fingerprint_jobs(device_id,enrollment_id,phase,fingerprint_enrolled_at)
      values(d.id,e.id,'restore_user',coalesce(e.fingerprint_enrolled_at,b.captured_at)) on conflict do nothing;
      update app.k90_lifecycle_targets set state='restoring' where device_id=d.id and member_id=target.member_id;
      continue;
    end if;

    if wanted is null or not e.enabled or not e.is_present then
      update app.k90_lifecycle_targets set state='watching' where device_id=d.id and member_id=target.member_id and state<>'watching';
      continue;
    end if;
    if not backup_ready then
      if e.fingerprint_status='enrolled' and e.fingerprint_enrolled_at is not null and e.face_status='none' and e.card_status='none'
         and not exists(select 1 from app.k90_fingerprint_jobs j where j.enrollment_id=e.id and j.phase='backup'
           and j.fingerprint_enrolled_at=e.fingerprint_enrolled_at and j.status='failed') then
        insert into app.k90_fingerprint_jobs(device_id,enrollment_id,phase,fingerprint_enrolled_at)
        values(d.id,e.id,'backup',e.fingerprint_enrolled_at) on conflict do nothing;
      end if;
      update app.k90_lifecycle_targets set state='waiting_backup',reason=wanted where device_id=d.id and member_id=target.member_id;
      continue;
    end if;
    inventory:=app.k90_inventory_snapshot(d.id,p_now-interval '5 minutes');
    if inventory is null then
      perform app.ensure_biometric_inventory_read(d.id);
      update app.k90_lifecycle_targets set state='waiting_inventory',reason=wanted where device_id=d.id and member_id=target.member_id;
      continue;
    end if;
    if not e.enrollment_id=any(inventory) then
      update app.k90_lifecycle_targets set state='review',review_reason='identity_missing_before_removal'
      where device_id=d.id and member_id=target.member_id;
      continue;
    end if;
    queued_id:=null;
    insert into app.k90_fingerprint_jobs(device_id,enrollment_id,phase,fingerprint_enrolled_at)
    values(d.id,e.id,'remove_user',coalesce(e.fingerprint_enrolled_at,b.captured_at))
    on conflict do nothing returning id into queued_id;
    if queued_id is not null then
      update app.k90_lifecycle_targets set state='removal_queued',reason=wanted,
        removal_job_id=queued_id,expected_ids=array_remove(inventory,e.enrollment_id),verify_after=null
      where device_id=d.id and member_id=target.member_id;
    end if;
  end loop;
end;
$$;

revoke all on function app.k90_membership_current(uuid,timestamptz),
 app.k90_lifecycle_desired_removal(uuid,uuid,timestamptz),app.k90_inventory_snapshot(uuid,timestamptz),
 app.k90_reconcile_lifecycle(uuid,timestamptz) from public,anon,authenticated,service_role;

create or replace function public.k90_fingerprint_relay(
  p_token text,p_serial text,p_peer inet,p_operation text,
  p_pin text default null,p_device_command_id integer default null,p_result integer default null,p_ciphertext text default null
)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  device public.biometric_devices%rowtype;
  enrollment public.biometric_device_enrollments%rowtype;
  job app.k90_fingerprint_jobs%rowtype;
  backup app.biometric_k90_pro_backups%rowtype;
  key_ref uuid;
  key_hex text;
  command_id integer;
  action jsonb;
  envelope bytea;
  key_name text;
  user_command text;
begin
  if p_operation is null or p_token is null or p_token !~ '^[0-9a-f]{64}$' then return null; end if;
  select d.* into device from public.biometric_devices d join app.k90_fingerprint_relays r on r.device_id=d.id
  where d.serial=p_serial and r.source_ip=p_peer and r.enabled_at is not null and r.token_hash=extensions.digest(p_token,'sha256')
    and d.device_model='eSSL K90 Pro' and d.push_dialect='tna' and d.firmware='Ver 6.60 Apr 13 2022'
    and d.status='active' and d.writes_quarantined_at is null and app.smart_access_active(d.organization_id);
  if not found then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('k90-fingerprint:' || device.id::text,0));

  update app.k90_fingerprint_jobs j set status='failed',error_code='timeout'
    where j.device_id=device.id and ((j.status='sent' and j.sent_at<clock_timestamp()-interval '90 seconds')
      or (j.status='queued' and j.created_at<clock_timestamp()-interval '30 minutes'));

  if p_operation='claim' then
    perform app.k90_reconcile_lifecycle(device.id,clock_timestamp());
    if exists (select 1 from app.k90_fingerprint_jobs where device_id=device.id and status='sent')
       or exists (select 1 from public.biometric_device_commands c where c.device_serial=device.serial
          and c.status in ('queued','sent') and c.expires_at>now()) then return null; end if;
    select * into job from app.k90_fingerprint_jobs where device_id=device.id and status='queued' order by id limit 1 for update;
  else
    select * into job from app.k90_fingerprint_jobs where device_id=device.id and status='sent' for update;
  end if;
  if not found then return null; end if;
  select e.* into enrollment from public.biometric_device_enrollments e join public.members m on m.id=e.member_id
  where e.id=job.enrollment_id and e.device_id=device.id and e.organization_id=device.organization_id
    and (e.enabled or (job.phase<>'backup' and e.disabled_reason='missing' and not e.is_present))
    and m.organization_id=e.organization_id and m.branch_id=device.branch_id
    and (m.deleted_at is null or (job.phase in ('backup','remove_user')
          and exists(select 1 from app.k90_lifecycle_targets t where t.device_id=device.id
            and t.member_id=m.id and t.enrollment_id=e.id)));
  if not found or (job.phase='backup' and (not enrollment.is_present
     or enrollment.fingerprint_status<>'enrolled' or enrollment.fingerprint_enrolled_at is distinct from job.fingerprint_enrolled_at)) then
    update app.k90_fingerprint_jobs set status='failed',error_code='identity_changed' where id=job.id;
    return null;
  end if;
  if job.phase in ('restore_user','restore_fingerprint','verify_restore') and not exists(select 1 from app.member_door_window(enrollment.member_id) w
      where (now() at time zone 'Asia/Kolkata')::date between w.start_date and w.end_date) then
    update app.k90_fingerprint_jobs set status='failed',error_code='membership_changed' where id=job.id;
    return null;
  end if;
  command_id := case when job.phase='remove_user' then (1850000000+job.id)::integer else
    (1800000000 + job.id*4 + case job.phase when 'backup' then 0 when 'restore_user' then 1
     when 'restore_fingerprint' then 2 else 3 end)::integer end;

  if p_operation='result' and p_device_command_id=command_id and p_result is not null then
    if job.phase='remove_user' then
      -- Acknowledgements only trigger inventory readback. They do not certify removal.
      update app.k90_fingerprint_jobs set status=case when p_result=0 then 'done' else 'failed' end,
        error_code=case when p_result<>0 then 'device_'||p_result::text end where id=job.id;
    elsif p_result<>0 then
      update app.k90_fingerprint_jobs set status='failed',error_code='device_'||p_result::text where id=job.id;
    elsif job.phase in ('restore_user','restore_fingerprint') then
      update app.k90_fingerprint_jobs set status='queued',sent_at=null,
        phase=case job.phase when 'restore_user' then 'restore_fingerprint' else 'verify_restore' end where id=job.id;
    end if;
    return jsonb_build_object('handled',true);
  end if;
  if p_operation in ('prepare_upload','commit_upload') and
     (job.phase not in ('backup','verify_restore') or p_pin is distinct from enrollment.enrollment_id
       or (p_operation='commit_upload' and p_device_command_id is distinct from command_id)) then return null; end if;
  if p_operation not in ('claim','prepare_upload','commit_upload') then return null; end if;

  select * into backup from app.biometric_k90_pro_backups where device_enrollment_id=enrollment.id;
  if job.phase<>'backup' and (backup.fingerprint_ciphertext is null or backup.source_firmware is distinct from device.firmware
     or backup.captured_at<coalesce(enrollment.fingerprint_enrolled_at,'-infinity'::timestamptz)) then
    update app.k90_fingerprint_jobs set status='failed',error_code='backup_changed' where id=job.id;
    return null;
  end if;

  if p_operation='claim' and job.phase in ('backup','verify_restore') then
    action := jsonb_build_object('id',command_id,'command','DATA QUERY FINGERTMP PIN='||enrollment.enrollment_id);
  elsif p_operation='claim' and job.phase='remove_user' then
    if not enrollment.enabled or not enrollment.is_present or enrollment.card_status<>'none' or enrollment.face_status<>'none'
       or backup.card_ciphertext is not null
       or app.k90_lifecycle_desired_removal(device.id,enrollment.member_id,clock_timestamp()) is null
       or not exists(select 1 from app.k90_lifecycle_targets t where t.device_id=device.id
           and t.member_id=enrollment.member_id and t.enrollment_id=enrollment.id and t.removal_job_id=job.id
           and t.state='removal_queued' and app.k90_inventory_snapshot(device.id,clock_timestamp()-interval '5 minutes')
               = (select array_agg(x order by x collate "C") from unnest(t.expected_ids || array[enrollment.enrollment_id]) x))
    then
      update app.k90_fingerprint_jobs set status='failed',error_code='removal_preflight_changed' where id=job.id;
      return null;
    end if;
    update app.k90_lifecycle_targets set state='removal_sent' where removal_job_id=job.id;
    action:=jsonb_build_object('id',command_id,'command','DATA DELETE USERINFO PIN='||enrollment.enrollment_id);
  elsif p_operation='claim' and job.phase='restore_user' then
    if enrollment.is_present or exists(select 1 from public.biometric_device_users u where
         u.integration_id=device.integration_id and u.device_serial=device.serial and u.enrollment_id=enrollment.enrollment_id)
       or device.users_synced_at is null or device.users_synced_at<now()-interval '10 minutes' then
      update app.k90_fingerprint_jobs set status='failed',error_code='device_inventory_changed' where id=job.id;
      return null;
    end if;
    user_command := app.biometric_command_text_for('tna','upsert_user',enrollment.enrollment_id,
                      app.biometric_member_device_name(device.id,enrollment.member_id));
    action := jsonb_build_object('id',command_id,'command',user_command);
  else
    key_name := 'mfd_k90_fp_v1_' || enrollment.id::text;
    select v.id,v.decrypted_secret into key_ref,key_hex from vault.decrypted_secrets v where v.name=key_name;
    if key_ref is null and job.phase='backup' and p_operation='prepare_upload' then
      key_ref := vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),key_name,'Device-enrollment fingerprint key');
      select v.decrypted_secret into key_hex from vault.decrypted_secrets v where v.id=key_ref;
    end if;
    if key_ref is null or key_hex !~ '^[0-9a-f]{64}$'
      or (backup.encryption_key_id is not null and backup.encryption_key_id<>key_ref::text) then return null; end if;
    if p_operation='commit_upload' then
      if job.phase='backup' then
        if p_ciphertext is null or length(p_ciphertext) not between 40 and 6000 or p_ciphertext !~ '^[A-Za-z0-9+/=]+$' then return null; end if;
        envelope:=decode(p_ciphertext,'base64');
        insert into app.biometric_k90_pro_backups(device_enrollment_id,source_firmware,encryption_key_id,fingerprint_ciphertext,captured_at)
        values (enrollment.id,device.firmware,key_ref::text,envelope,clock_timestamp())
        on conflict (device_enrollment_id) do update set fingerprint_ciphertext=excluded.fingerprint_ciphertext,
          source_firmware=excluded.source_firmware, captured_at=excluded.captured_at;
      elsif p_ciphertext is distinct from replace(encode(backup.fingerprint_ciphertext,'base64'),chr(10),'') then
        return null;
      else
        update public.biometric_device_enrollments set is_present=true,enabled=true,disabled_reason=null,fingerprint_status='enrolled',
          fingerprint_enrolled_at=coalesce(fingerprint_enrolled_at,backup.captured_at) where id=enrollment.id;
        insert into public.biometric_device_users(organization_id,integration_id,device_serial,enrollment_id)
        values(device.organization_id,device.integration_id,device.serial,enrollment.enrollment_id)
        on conflict do nothing;
      end if;
      update app.k90_fingerprint_jobs set status='done' where id=job.id;
      return jsonb_build_object('handled',true);
    end if;
    action := jsonb_build_object('id',command_id,'phase',job.phase,'pin',enrollment.enrollment_id,
      'enrollmentId',enrollment.id,'keyHex',key_hex,
      'ciphertext',case when job.phase<>'backup' then replace(encode(backup.fingerprint_ciphertext,'base64'),chr(10),'') end);
  end if;
  if p_operation='claim' then
    update app.k90_fingerprint_jobs set status='sent',sent_at=clock_timestamp() where id=job.id;
  end if;
  return action;
end;
$$;

create or replace function app.biometric_member_archive_sync()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_identity record; v_cancel record;
begin
  begin
    if old.deleted_at is null and new.deleted_at is not null then
      for v_cancel in update public.biometric_device_commands c
          set status='cancelled',completed_at=now(),result_detail='The member was archived.'
          where c.member_id=new.id and c.organization_id=new.organization_id and c.status='queued'
            and c.kind not in ('delete_user','delete_authorization')
          returning c.device_enrollment_id,c.enrollment_id,c.kind
      loop
        if app.biometric_credential_of(v_cancel.kind) is not null then
          perform app.biometric_revert_device_credential(
            (select device_id from public.biometric_device_enrollments where id=v_cancel.device_enrollment_id),
            v_cancel.enrollment_id,app.biometric_credential_of(v_cancel.kind));
        end if;
      end loop;
      if not app.smart_access_active(new.organization_id) then return null; end if;
      for v_identity in
        select e.*,d.push_dialect from public.biometric_device_enrollments e join public.biometric_devices d on d.id=e.device_id
         where e.member_id=new.id and e.organization_id=new.organization_id and d.status='active'
           and not exists(select 1 from app.k90_lifecycle_targets t
             join app.k90_fingerprint_relays r on r.device_id=t.device_id and r.enabled_at is not null
             where t.device_id=d.id and t.member_id=new.id
               and d.device_model='eSSL K90 Pro' and d.push_dialect='tna'
               and d.firmware='Ver 6.60 Apr 13 2022' and d.validity_command_profile is null
               and (t.enrollment_id is null or t.enrollment_id=e.id))
           and (e.is_present or exists(select 1 from public.biometric_device_commands c
             where c.device_enrollment_id=e.id and c.kind='upsert_user' and c.status='sent'))
      loop
        begin
          insert into public.biometric_device_commands
            (organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at)
          values(new.organization_id,v_identity.integration_id,v_identity.device_serial,v_identity.id,'delete_user',
            v_identity.enrollment_id,new.id,app.biometric_command_text_for(v_identity.push_dialect,'delete_user',v_identity.enrollment_id),
            auth.uid(),now()+interval '30 days');
        exception when unique_violation then null; end;
        if v_identity.push_dialect='acc' then
          begin
            insert into public.biometric_device_commands
              (organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at)
            values(new.organization_id,v_identity.integration_id,v_identity.device_serial,v_identity.id,'delete_authorization',
              v_identity.enrollment_id,new.id,app.biometric_command_text_for('acc','delete_authorization',v_identity.enrollment_id),
              auth.uid(),now()+interval '30 days');
          exception when unique_violation then null; end;
        end if;
      end loop;
    elsif old.deleted_at is not null and new.deleted_at is null then
      update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The member was restored.'
        where member_id=new.id and organization_id=new.organization_id and kind in ('delete_user','delete_authorization') and status='queued';
    end if;
  exception when others then
    raise warning 'biometric_member_archive_sync could not queue the device cleanup: %',sqlerrm;
  end;
  return null;
end $$;
