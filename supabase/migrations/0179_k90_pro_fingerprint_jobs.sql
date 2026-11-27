-- 0179: Opt-in K90 Pro fingerprint backup and manual restore. No expiry or delete commands.
create table app.k90_fingerprint_relays (
  device_id uuid primary key references public.biometric_devices(id) on delete cascade,
  source_ip inet not null check (masklen(source_ip) in (32, 128)),
  token_hash bytea not null check (octet_length(token_hash) = 32),
  enabled_at timestamptz
);

create sequence app.k90_fingerprint_job_ids maxvalue 10000000;

create table app.k90_fingerprint_jobs (
  id bigint primary key default nextval('app.k90_fingerprint_job_ids'),
  device_id uuid not null references public.biometric_devices(id) on delete cascade,
  enrollment_id uuid not null references public.biometric_device_enrollments(id) on delete cascade,
  enrollment_command_id uuid unique references public.biometric_device_commands(id) on delete set null,
  phase text not null check (phase in ('backup','restore_user','restore_fingerprint','verify_restore')),
  status text not null default 'queued' check (status in ('queued','sent','done','failed')),
  fingerprint_enrolled_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  sent_at timestamptz,
  error_code text,
  requested_by uuid references auth.users(id) on delete set null
);

create index on app.k90_fingerprint_jobs(device_id, id);
create index on app.k90_fingerprint_jobs(enrollment_id, id desc);
create index on app.k90_fingerprint_jobs(requested_by) where requested_by is not null;
create unique index on app.k90_fingerprint_jobs(device_id) where status='sent';
create unique index on app.k90_fingerprint_jobs(enrollment_id) where status in ('queued','sent');

alter table app.k90_fingerprint_relays enable row level security;
alter table app.k90_fingerprint_relays force row level security;
alter table app.k90_fingerprint_jobs enable row level security;
alter table app.k90_fingerprint_jobs force row level security;
revoke all on app.k90_fingerprint_relays, app.k90_fingerprint_jobs from public, anon, authenticated, service_role;
revoke all on sequence app.k90_fingerprint_job_ids from public, anon, authenticated, service_role;

create function app.queue_k90_fingerprint_backup_on_enrollment()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
begin
  if new.kind <> 'enroll_fingerprint' or new.status <> 'succeeded' or old.status = 'succeeded' then
    return null;
  end if;

  -- Do not let an in-flight backup certify a different enrollment after a fresh scan.
  update app.k90_fingerprint_jobs j set status='failed', error_code='enrollment_changed'
  where j.enrollment_id=new.device_enrollment_id and j.status in ('queued','sent')
    and exists (select 1 from app.k90_fingerprint_relays r where r.device_id=j.device_id);

  insert into app.k90_fingerprint_jobs (device_id,enrollment_id,enrollment_command_id,phase,fingerprint_enrolled_at)
  select d.id,e.id,new.id,'backup',e.fingerprint_enrolled_at
  from public.biometric_device_enrollments e
  join public.biometric_devices d on d.id=e.device_id
  join app.k90_fingerprint_relays r on r.device_id=d.id and r.enabled_at is not null
  where e.id=new.device_enrollment_id and e.organization_id=new.organization_id
    and d.serial=new.device_serial and e.member_id is not null and e.enabled and e.is_present
    and e.fingerprint_status='enrolled' and e.fingerprint_enrolled_at is not null
    and d.device_model='eSSL K90 Pro' and d.push_dialect='tna' and d.status='active'
    and d.firmware='Ver 6.60 Apr 13 2022' and d.writes_quarantined_at is null
    and new.command_text ~ ('^ENROLL_FP PIN=' || e.enrollment_id || E'\\tFID=0(\\t|$)')
  on conflict do nothing;
  return null;
end;
$$;
revoke all on function app.queue_k90_fingerprint_backup_on_enrollment() from public, anon, authenticated, service_role;

create constraint trigger queue_k90_fingerprint_backup_on_enrollment
after update on public.biometric_device_commands
deferrable initially deferred for each row
when (old.status is distinct from new.status and new.status='succeeded' and new.kind='enroll_fingerprint')
execute function app.queue_k90_fingerprint_backup_on_enrollment();

create function public.enable_k90_fingerprint_backup(p_member_id uuid,p_device_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog as $$
begin
  update app.k90_fingerprint_relays r set enabled_at=coalesce(r.enabled_at,clock_timestamp())
  from public.biometric_devices d, public.biometric_device_enrollments e
  where d.id=r.device_id and e.device_id=d.id and e.organization_id=d.organization_id
    and d.id=p_device_id and e.member_id=p_member_id and e.enabled and d.status='active'
    and d.device_model='eSSL K90 Pro' and d.push_dialect='tna' and d.firmware='Ver 6.60 Apr 13 2022'
    and d.writes_quarantined_at is null and auth.uid() is not null and app.is_owner(d.organization_id)
    and app.smart_access_active(d.organization_id);
  if not found then raise exception 'Backup is unavailable on this device.' using errcode='42501'; end if;
end;
$$;

create function public.refresh_k90_fingerprint_inventory(p_member_id uuid,p_device_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog as $$
begin
  if not exists (
    select 1 from public.biometric_device_enrollments e
    join public.biometric_devices d on d.id=e.device_id
    join app.k90_fingerprint_relays r on r.device_id=d.id and r.enabled_at is not null
    where e.member_id=p_member_id and d.id=p_device_id and d.organization_id=e.organization_id
      and (e.enabled or e.disabled_reason='missing') and auth.uid() is not null and app.is_owner(d.organization_id)
      and app.smart_access_active(d.organization_id) and d.status='active' and d.writes_quarantined_at is null
      and d.device_model='eSSL K90 Pro' and d.push_dialect='tna' and d.firmware='Ver 6.60 Apr 13 2022'
  ) then raise exception 'Device status is unavailable.' using errcode='42501'; end if;
  perform app.ensure_biometric_inventory_read(p_device_id);
end;
$$;

create function public.k90_fingerprint_panel(p_member_id uuid, p_device_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
select jsonb_build_object(
  'enabled',r.enabled_at is not null,
  'ready',coalesce(b.fingerprint_ciphertext is not null and b.source_firmware=d.firmware
    and b.captured_at >= coalesce(e.fingerprint_enrolled_at,'-infinity'::timestamptz),false),
  'present',e.is_present,
  'status',j.status,
  'operation',case when j.phase='backup' then 'backup' when j.phase is not null then 'restore' end
)
from public.biometric_device_enrollments e
join public.biometric_devices d on d.id=e.device_id
join app.k90_fingerprint_relays r on r.device_id=d.id
left join app.biometric_k90_pro_backups b on b.device_enrollment_id=e.id
left join lateral (select j.status,j.phase from app.k90_fingerprint_jobs j where j.enrollment_id=e.id order by j.id desc limit 1) j on true
where auth.uid() is not null and app.is_owner(e.organization_id) and app.smart_access_active(e.organization_id)
  and e.member_id=p_member_id and e.device_id=p_device_id and (e.enabled or e.disabled_reason='missing');
$$;

create function public.queue_k90_fingerprint_operation(p_member_id uuid,p_device_id uuid,p_restore boolean)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare
  target public.biometric_device_enrollments%rowtype;
  device public.biometric_devices%rowtype;
  backup app.biometric_k90_pro_backups%rowtype;
begin
  select e.* into target from public.biometric_device_enrollments e where e.member_id=p_member_id and e.device_id=p_device_id
    and (e.enabled or (p_restore and e.disabled_reason='missing' and not e.is_present));
  if not found or auth.uid() is null or not app.is_owner(target.organization_id)
     or not app.smart_access_active(target.organization_id) then
    raise exception 'Fingerprint backup is unavailable for this member.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('k90-fingerprint:' || target.device_id::text,0));
  select * into device from public.biometric_devices d where d.id=target.device_id;
  if device.device_model is distinct from 'eSSL K90 Pro' or device.push_dialect is distinct from 'tna'
    or device.firmware is distinct from 'Ver 6.60 Apr 13 2022' or device.status <> 'active'
    or device.writes_quarantined_at is not null
    or not exists(select 1 from app.k90_fingerprint_relays r where r.device_id=device.id and r.enabled_at is not null)
    or not exists(select 1 from public.members m where m.id=target.member_id
       and m.organization_id=target.organization_id and m.branch_id=device.branch_id and m.deleted_at is null) then
    raise exception 'Fingerprint backup is unavailable on this device.' using errcode='55000';
  end if;
  if p_restore is null then raise exception 'Choose a fingerprint operation.' using errcode='22023'; end if;
  if p_restore then
    select * into backup from app.biometric_k90_pro_backups b where b.device_enrollment_id=target.id;
    if target.is_present or exists(select 1 from public.biometric_device_users u where
         u.integration_id=device.integration_id and u.device_serial=device.serial and u.enrollment_id=target.enrollment_id)
       or device.users_synced_at is null or device.users_synced_at < now()-interval '5 minutes'
       or not exists(select 1 from app.biometric_inventory_reads i where i.device_id=device.id
          and i.status='complete' and i.completed_at>=device.users_synced_at)
       or target.card_status <> 'none' or target.face_status <> 'none'
       or backup.fingerprint_ciphertext is null or backup.source_firmware is distinct from device.firmware
       or backup.captured_at < coalesce(target.fingerprint_enrolled_at,'-infinity'::timestamptz)
       or not exists(select 1 from app.member_door_window(target.member_id) w where
          (now() at time zone 'Asia/Kolkata')::date between w.start_date and w.end_date) then
      raise exception 'Restore requires an active membership, a current fingerprint backup, and a fresh device read confirming this ID is absent.' using errcode='55000';
    end if;
  elsif not target.is_present or target.fingerprint_status <> 'enrolled' or target.fingerprint_enrolled_at is null then
    raise exception 'The device must hold an enrolled fingerprint before backing it up.' using errcode='55000';
  end if;
  if exists(select 1 from app.k90_fingerprint_jobs j where j.enrollment_id=target.id and j.status in ('queued','sent')) then
    return;
  end if;
  insert into app.k90_fingerprint_jobs(device_id,enrollment_id,phase,fingerprint_enrolled_at,requested_by)
  values (device.id,target.id,case when p_restore then 'restore_user' else 'backup' end,
         coalesce(target.fingerprint_enrolled_at,backup.captured_at),auth.uid());
end;
$$;

-- Only the scoped production Worker uses this endpoint. The router's pinned source IP
-- is taken from Cloudflare metadata and an independently generated bearer authenticates the Worker.
create function public.k90_fingerprint_relay(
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
    and m.organization_id=e.organization_id and m.branch_id=device.branch_id and m.deleted_at is null;
  if not found or (job.phase='backup' and (not enrollment.is_present
     or enrollment.fingerprint_status<>'enrolled' or enrollment.fingerprint_enrolled_at is distinct from job.fingerprint_enrolled_at)) then
    update app.k90_fingerprint_jobs set status='failed',error_code='identity_changed' where id=job.id;
    return null;
  end if;
  if job.phase<>'backup' and not exists(select 1 from app.member_door_window(enrollment.member_id) w
      where (now() at time zone 'Asia/Kolkata')::date between w.start_date and w.end_date) then
    update app.k90_fingerprint_jobs set status='failed',error_code='membership_changed' where id=job.id;
    return null;
  end if;
  command_id := (1800000000 + job.id*4 + case job.phase when 'backup' then 0 when 'restore_user' then 1
                 when 'restore_fingerprint' then 2 else 3 end)::integer;

  if p_operation='result' and p_device_command_id=command_id and p_result is not null then
    if p_result<>0 then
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

revoke all on function public.enable_k90_fingerprint_backup(uuid,uuid),
 public.refresh_k90_fingerprint_inventory(uuid,uuid), public.k90_fingerprint_panel(uuid,uuid),
 public.queue_k90_fingerprint_operation(uuid,uuid,boolean),
 public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)
from public, anon, authenticated, service_role;
grant execute on function public.enable_k90_fingerprint_backup(uuid,uuid),
 public.refresh_k90_fingerprint_inventory(uuid,uuid), public.k90_fingerprint_panel(uuid,uuid),
 public.queue_k90_fingerprint_operation(uuid,uuid,boolean) to authenticated;
grant execute on function public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text) to anon;
