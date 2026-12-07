-- 0184: Restore a verified archived K90 Pro identity when the member is restored.
-- This uses the existing backup and restore queue, independently of expiry trials.
create table app.k90_archive_restore_requests (
  enrollment_id uuid primary key references public.biometric_device_enrollments(id) on delete cascade,
  removal_command_id uuid not null unique references public.biometric_device_commands(id) on delete cascade
);
alter table app.k90_archive_restore_requests enable row level security;
alter table app.k90_archive_restore_requests force row level security;
revoke all on app.k90_archive_restore_requests from public,anon,authenticated,service_role;

create function app.queue_k90_archive_restore(p_member_id uuid,p_archived_at timestamptz)
returns void language sql security definer set search_path=pg_catalog as $$
  insert into app.k90_archive_restore_requests(enrollment_id,removal_command_id)
  select e.id,removal.id
  from public.members m
  join public.biometric_device_enrollments e on e.member_id=m.id and e.organization_id=m.organization_id
  join public.biometric_devices d on d.id=e.device_id and d.branch_id=m.branch_id and d.organization_id=m.organization_id
  join app.k90_fingerprint_relays relay on relay.device_id=d.id and relay.enabled_at is not null
  join app.biometric_k90_pro_backups b on b.device_enrollment_id=e.id
  join lateral (
    select c.id from public.biometric_device_commands c
    left join app.biometric_removal_checks proof on proof.command_id=c.id and proof.device_id=d.id and proof.target_pin=e.enrollment_id
    where c.device_enrollment_id=e.id and c.member_id=m.id and c.organization_id=m.organization_id
      and c.device_serial=d.serial and c.enrollment_id=e.enrollment_id and c.kind='delete_user'
      and c.created_at>=p_archived_at and c.sent_at is not null
      and (c.status='sent' or (c.status='succeeded' and proof.status='verified' and proof.observed_read_id is not null))
    order by c.created_at desc limit 1
  ) removal on true
  where m.id=p_member_id and m.deleted_at is null
    and d.device_model='eSSL K90 Pro' and d.push_dialect='tna' and d.firmware='Ver 6.60 Apr 13 2022'
    and d.status='active' and d.writes_quarantined_at is null and d.validity_command_profile is null
    and e.face_status='none' and e.card_status='none' and b.card_ciphertext is null
    and b.fingerprint_ciphertext is not null and b.source_firmware=d.firmware
    and b.captured_at>=coalesce(e.fingerprint_enrolled_at,'-infinity'::timestamptz)
    and app.smart_access_active(d.organization_id)
  on conflict (enrollment_id) do update set removal_command_id=excluded.removal_command_id;
$$;

create function app.k90_member_restored_from_archive()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  perform app.queue_k90_archive_restore(new.id,old.deleted_at);
  return null;
end;
$$;

create trigger k90_member_restored_from_archive
after update of deleted_at on public.members
for each row when (old.deleted_at is not null and new.deleted_at is null)
execute function app.k90_member_restored_from_archive();

create function app.k90_process_archive_restores(p_device_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare
  target record;
  inventory text[];
begin
  for target in
    select q.enrollment_id,e.enrollment_id as pin,e.member_id,m.deleted_at,e.is_present,e.enabled,e.disabled_reason,
      e.face_status,e.card_status,e.fingerprint_enrolled_at,b.captured_at,
      coalesce(b.fingerprint_ciphertext is not null and b.card_ciphertext is null and b.source_firmware=d.firmware
        and b.captured_at>=coalesce(e.fingerprint_enrolled_at,'-infinity'::timestamptz),false) as backup_ready,
      c.status as removal_status,r.status as proof_status,r.observed_read_id,r.checked_at
    from public.biometric_device_enrollments e
    join app.k90_archive_restore_requests q on q.enrollment_id=e.id
    join public.biometric_devices d on d.id=e.device_id
    join public.members m on m.id=e.member_id and m.organization_id=d.organization_id and m.branch_id=d.branch_id
    join public.biometric_device_commands c on c.id=q.removal_command_id and c.device_enrollment_id=e.id
      and c.member_id=m.id and c.organization_id=m.organization_id and c.device_serial=d.serial
      and c.enrollment_id=e.enrollment_id and c.kind='delete_user'
    left join app.biometric_removal_checks r on r.command_id=c.id and r.device_id=d.id and r.target_pin=e.enrollment_id
    left join app.biometric_k90_pro_backups b on b.device_enrollment_id=e.id
    where e.device_id=p_device_id
    for update of q skip locked
  loop
    if target.deleted_at is not null or target.removal_status in ('cancelled','failed') then
      delete from app.k90_archive_restore_requests where enrollment_id=target.enrollment_id;
      continue;
    end if;
    if target.removal_status<>'succeeded' or target.proof_status is distinct from 'verified' or target.observed_read_id is null then
      continue;
    end if;
    if target.is_present or target.disabled_reason is distinct from 'removed'
      or not target.backup_ready or target.face_status<>'none' or target.card_status<>'none' then
      delete from app.k90_archive_restore_requests where enrollment_id=target.enrollment_id;
      continue;
    end if;
    if not app.k90_membership_current(target.member_id,clock_timestamp()) or exists (
      select 1 from app.k90_fingerprint_jobs j where j.enrollment_id=target.enrollment_id and j.status in ('queued','sent')
    ) then continue; end if;

    inventory:=app.k90_inventory_snapshot(p_device_id,greatest(target.checked_at,clock_timestamp()-interval '5 minutes'));
    if inventory is null then
      perform app.ensure_biometric_inventory_read(p_device_id);
      continue;
    end if;
    if target.pin=any(inventory) then
      delete from app.k90_archive_restore_requests where enrollment_id=target.enrollment_id;
      continue;
    end if;

    insert into app.k90_fingerprint_jobs(device_id,enrollment_id,phase,fingerprint_enrolled_at)
    values(p_device_id,target.enrollment_id,'restore_user',coalesce(target.fingerprint_enrolled_at,target.captured_at))
    on conflict do nothing;
    if found then
      delete from app.k90_archive_restore_requests where enrollment_id=target.enrollment_id;
    end if;
  end loop;
end;
$$;

revoke all on function app.queue_k90_archive_restore(uuid,timestamptz),
 app.k90_member_restored_from_archive(),app.k90_process_archive_restores(uuid) from public,anon,authenticated,service_role;

-- Preserve expiry handling and the wire protocol. Process confirmed archive restores on the same authenticated poll.
do $migration$
declare
  v_definition text:=pg_get_functiondef('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)'::regprocedure);
  v_poll text:='    perform app.k90_reconcile_lifecycle(device.id,clock_timestamp());';
  v_absent text:='e.disabled_reason=''missing'' and not e.is_present';
begin
  if (length(v_definition)-length(replace(v_definition,v_poll,'')))<>length(v_poll)
    or (length(v_definition)-length(replace(v_definition,v_absent,'')))<>length(v_absent) then
    raise exception 'Expected the protected K90 lifecycle relay';
  end if;
  v_definition:=replace(v_definition,v_poll,v_poll||chr(10)||'    perform app.k90_process_archive_restores(device.id);');
  v_definition:=replace(v_definition,v_absent,'e.disabled_reason in (''missing'',''removed'') and not e.is_present');
  execute v_definition;
end;
$migration$;

