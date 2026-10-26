-- 0138: scoped removal proof and lifecycle isolation. Requires 0137.
-- Physical deletion stays gated until exact-firmware scope acceptance.
alter table public.biometric_devices add column if not exists scoped_removal_firmware text,
 add column if not exists scoped_removal_verified_at timestamptz,
 add column if not exists writes_quarantined_at timestamptz,add column if not exists writes_quarantine_reason text;
alter table public.biometric_device_enrollments add column if not exists disabled_reason text;
create table if not exists app.biometric_removal_checks(
 command_id uuid primary key references public.biometric_device_commands(id) on delete cascade,
 device_id uuid not null references public.biometric_devices(id) on delete cascade,
 target_pin text not null,before_ids text[] not null,expected_ids text[] not null,
 status text not null default 'awaiting_result' check(status in('awaiting_result','awaiting_read','verified','not_removed','mismatch','cancelled')),
 reported_success boolean,observed_read_id uuid references public.biometric_device_commands(id) on delete set null,
 created_at timestamptz not null default clock_timestamp(),checked_at timestamptz
);
alter table app.biometric_removal_checks enable row level security;
alter table app.biometric_removal_checks force row level security;
revoke all on app.biometric_removal_checks from public,anon,authenticated,service_role;
create index if not exists biometric_removal_pending_idx on app.biometric_removal_checks(device_id) where status in('awaiting_result','awaiting_read');
create or replace function app.biometric_removal_supported(p_device uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
 select exists(select 1 from public.biometric_devices where id=p_device and status='active'
  and scoped_removal_verified_at is not null and nullif(firmware,'') is not null and scoped_removal_firmware=firmware and writes_quarantined_at is null);
$$;

create or replace function app.biometric_write_inventory_before_removal(p_command uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
  select exists(select 1 from public.biometric_device_commands c join public.biometric_device_enrollments e on e.id=c.device_enrollment_id
    where c.id=p_command and ((app.biometric_inventory_ready(e.device_id) and exists(
      select 1 from app.biometric_inventory_reads current_read where current_read.device_id=e.device_id
        and ((e.is_present and exists(select 1 from app.biometric_inventory_read_ids i
          where i.command_id=current_read.command_id and i.enrollment_id=e.enrollment_id))
          or (not e.is_present and c.kind in ('upsert_user','delete_user','delete_authorization')
            and not exists(select 1 from app.biometric_inventory_read_ids i
              where i.command_id=current_read.command_id and i.enrollment_id=e.enrollment_id))))) or exists(
      select 1 from app.biometric_inventory_reads r join public.biometric_device_commands previous on previous.id=r.invalidated_by
      where r.device_id=e.device_id and r.status='stale' and r.error_code='owned_user_write'
        and r.command_id=c.inventory_read_command_id and r.completed_at=c.inventory_verified_at
        and previous.device_enrollment_id=c.device_enrollment_id and previous.status='succeeded'
        and previous.completed_at>=now()-interval '2 minutes' and c.created_at<=previous.sent_at
        and ((previous.kind='upsert_user' and c.kind in ('authorize_user','enroll_face','enroll_fingerprint'))
          or (previous.kind='delete_user' and c.kind='delete_authorization')))));
$$;

create or replace function app.biometric_write_inventory_allowed(p_command uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
 select app.biometric_write_inventory_before_removal(p_command) and exists(
  select 1 from public.biometric_device_commands c join public.biometric_device_enrollments e on e.id=c.device_enrollment_id
   join public.biometric_devices d on d.id=e.device_id where c.id=p_command and d.writes_quarantined_at is null
   and (c.kind not in('delete_user','delete_authorization') or app.biometric_removal_supported(d.id))
   and not exists(select 1 from app.biometric_removal_checks r where r.device_id=d.id and r.status in('awaiting_result','awaiting_read')));
$$;
create or replace function app.finish_biometric_inventory_before_removal(p_command uuid,p_return integer)
returns boolean language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_read app.biometric_inventory_reads%rowtype; v_dev public.biometric_devices%rowtype;
  v_expected integer; v_count integer; v_completed timestamptz;
begin
  select d.* into v_dev from public.biometric_devices d join app.biometric_inventory_reads r on r.device_id=d.id
    where r.command_id=p_command for key share of d;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('essl-inventory:'||v_dev.id::text,0));
  select * into v_read from app.biometric_inventory_reads where command_id=p_command for update;
  if not found or v_read.status<>'collecting' then return false; end if;
  v_expected:=case when v_dev.push_dialect='acc' and p_return>=0 then p_return
    when v_dev.push_dialect='tna' and p_return=0 then v_read.expected_count end;
  select count(*) into v_count from app.biometric_inventory_read_ids where command_id=p_command;
  if v_expected is null or v_expected>100000 or v_expected<>v_count
    or (v_dev.push_dialect='acc' and v_dev.reported_user_count_at>=v_read.started_at-interval '2 minutes'
      and v_dev.reported_user_count<>v_expected) then
    update app.biometric_inventory_reads set status='failed',received_count=v_count,
      expected_count=case when v_expected between 0 and 100000 then v_expected end,
      error_code='incomplete_or_count_mismatch' where command_id=p_command;
    return false;
  end if;
  -- Promote only the complete snapshot, in this same transaction. No partial read becomes authoritative.
  delete from public.biometric_device_users u where u.integration_id=v_dev.integration_id
    and u.organization_id=v_dev.organization_id and u.device_serial=v_dev.serial
    and not exists(select 1 from app.biometric_inventory_read_ids i where i.command_id=p_command and i.enrollment_id=u.enrollment_id);
  insert into public.biometric_device_users(organization_id,integration_id,device_serial,enrollment_id)
    select v_dev.organization_id,v_dev.integration_id,v_dev.serial,i.enrollment_id from app.biometric_inventory_read_ids i where i.command_id=p_command
    on conflict(integration_id,device_serial,enrollment_id) do update set confirmed_at=clock_timestamp();
  insert into public.biometric_enrollment_ids(organization_id,integration_id,enrollment_id,holder,source,origin_device_serial)
    select v_dev.organization_id,v_dev.integration_id,i.enrollment_id,'unassigned','synced',v_dev.serial
      from app.biometric_inventory_read_ids i where i.command_id=p_command on conflict(integration_id,enrollment_id) do nothing;
  -- Absence revokes stale ownership for writes/attendance. A later reappearance cannot silently reactivate it.
  update public.biometric_device_enrollments e set enabled=false,is_present=false,disabled_reason='missing',
    face_status='none',face_enrolled_at=null,face_retry_failed_at=null,
    fingerprint_status='none',fingerprint_enrolled_at=null,fingerprint_retry_failed_at=null,card_status='none',card_enrolled_at=null
    where e.device_id=v_dev.id and e.is_present and not exists(select 1 from app.biometric_inventory_read_ids i
      where i.command_id=p_command and i.enrollment_id=e.enrollment_id);
  v_completed:=clock_timestamp();
  update app.biometric_inventory_reads set status='complete',received_count=v_count,expected_count=v_expected,
    completed_at=v_completed,error_code=null where command_id=p_command;
  update public.biometric_devices set users_synced_at=v_completed where id=v_dev.id;
  return true;
end $$;

create or replace function app.finish_biometric_inventory_read(p_command uuid,p_return integer)
returns boolean language plpgsql security definer set search_path=public,app,pg_temp as $$
declare r record; v_ids text[];
begin
 if not app.finish_biometric_inventory_before_removal(p_command,p_return) then return false; end if;
 select coalesce(array_agg(enrollment_id order by enrollment_id),'{}') into v_ids from app.biometric_inventory_read_ids where command_id=p_command;
 for r in select c.* from app.biometric_removal_checks c join app.biometric_inventory_reads i on i.device_id=c.device_id
   where i.command_id=p_command and c.status in('awaiting_result','awaiting_read') for update of c
 loop
  if v_ids=r.expected_ids then
   update app.biometric_removal_checks set status='verified',observed_read_id=p_command,checked_at=clock_timestamp() where command_id=r.command_id;
   update public.biometric_device_commands set status='succeeded',completed_at=now(),result_detail='A complete read confirmed only the intended user was removed.' where id=r.command_id;
   update public.biometric_device_enrollments e set is_present=false,disabled_reason='removed',face_status='none',face_enrolled_at=null,face_retry_failed_at=null,
    fingerprint_status='none',fingerprint_enrolled_at=null,fingerprint_retry_failed_at=null,card_status='none',card_enrolled_at=null,validity_confirmed_at=null,confirmed_validity_revision=0
    from public.biometric_device_commands c where c.id=r.command_id and e.id=c.device_enrollment_id and e.device_id=r.device_id;
  elsif v_ids=r.before_ids and not coalesce(r.reported_success,false) then
   update app.biometric_removal_checks set status='not_removed',observed_read_id=p_command,checked_at=clock_timestamp() where command_id=r.command_id;
   update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='The device still holds this user. Removal can retry after a fresh check.' where id=r.command_id and status in('queued','sent');
  else
   update app.biometric_removal_checks set status='mismatch',observed_read_id=p_command,checked_at=clock_timestamp() where command_id=r.command_id;
   update public.biometric_devices set writes_quarantined_at=clock_timestamp(),writes_quarantine_reason='The user list changed unexpectedly after removal. Review the device before sending more updates.' where id=r.device_id;
   update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='Removal could not be verified. Device updates are paused for review.' where id=r.command_id;
  end if;
 end loop;
 return true;
end $$;
create or replace function app.queue_archived_device_removals(p_device uuid)
returns void language plpgsql security definer set search_path=public,app,pg_temp as $$
declare r record;
begin
 for r in select e.*,d.push_dialect from public.biometric_device_enrollments e
   join public.biometric_devices d on d.id=e.device_id join public.members m on m.id=e.member_id and m.organization_id=e.organization_id
   where d.id=p_device and d.status='active' and m.deleted_at is not null and e.is_present and app.smart_access_active(e.organization_id)
     and not exists(select 1 from public.biometric_device_commands c where c.device_enrollment_id=e.id and c.kind='delete_user'
       and (c.status in('queued','sent') or (c.status in('failed','expired') and c.completed_at>now()-interval '5 minutes')))
     and (select count(*) from public.biometric_device_commands c where c.device_enrollment_id=e.id and c.kind='delete_user' and c.status in('failed','expired') and c.completed_at>now()-interval '1 day')<5
   order by e.id limit 100
 loop
  insert into public.biometric_device_commands(organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at)
   values(r.organization_id,r.integration_id,r.device_serial,r.id,'delete_user',r.enrollment_id,r.member_id,app.biometric_command_text_for(r.push_dialect,'delete_user',r.enrollment_id),auth.uid(),now()+interval '30 days') on conflict do nothing;
 end loop;
end $$;

create or replace function public.claim_next_biometric_command(p_serial text)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_stale record;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found or v_dev.status <> 'active' or not app.smart_access_active(v_dev.organization_id) then
    return null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('essl-claim:'||v_serial,0));

  -- A lost in-memory handback or missing installation acknowledgement needs a retry, not success.
  for v_stale in update public.biometric_device_commands c set status='failed',completed_at=now(),
      result_detail='The device did not confirm saving the face. Try enrolling again.'
    where c.device_serial=v_serial and c.organization_id=v_dev.organization_id and c.kind='enroll_face' and c.status='sent'
      and c.handback_authorized_at<now()-interval '2 minutes' and c.handback_completed_at is null
    returning c.enrollment_id
  loop
    perform app.biometric_set_device_credential(v_dev.id,v_stale.enrollment_id,'face','failed');
  end loop;

  perform app.reconcile_biometric_validity(v_dev.id);
  perform app.queue_archived_device_removals(v_dev.id);

  -- A device unlink, a disabled/unlinked identity, or an archived member cannot leave stale writes.
  update public.biometric_device_commands c set status='cancelled',completed_at=now(),
    result_detail='The device identity is no longer authorized.'
    where c.device_serial=v_serial and c.organization_id=v_dev.organization_id and c.status in ('queued','sent')
      and c.kind not in ('info','sync_users') and not exists(
        select 1 from public.biometric_device_enrollments e join public.members m on m.id=e.member_id
          and m.organization_id=e.organization_id
        where e.id=c.device_enrollment_id and e.device_id=v_dev.id and e.integration_id=c.integration_id
          and e.member_id=c.member_id and e.enrollment_id=c.enrollment_id
          and (e.enabled or c.kind in ('delete_user','delete_authorization'))
          and (m.deleted_at is null or c.kind in ('delete_user','delete_authorization')));

  -- A delete, or a change of dates, must not quietly lapse: ask again rather than expire it.
  -- (If a newer update is already waiting, the old one is simply dropped.)
  update public.biometric_device_commands c
     set status = 'cancelled', completed_at = now(), result_detail = 'A newer update replaced it.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind = 'set_validity' and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes'
     and exists (select 1 from public.biometric_device_commands n
                  where n.integration_id = c.integration_id and n.device_serial = c.device_serial
                    and n.enrollment_id is not distinct from c.enrollment_id
                    and n.kind = 'set_validity' and n.status = 'queued');
  update public.biometric_device_commands c
     set status = 'queued', sent_at = null, result_detail = 'The device did not answer; trying again.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind in ('delete_user', 'set_validity') and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes' and c.attempts < 5;

  for v_stale in
    update public.biometric_device_commands c
       set status = 'expired', completed_at = now(),
           result_detail = case when c.status = 'sent' then 'The device did not answer in time.' else 'Expired before the device picked it up.' end
     where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
       and ((c.status = 'queued' and c.expires_at < now())
         or (c.status = 'sent' and c.sent_at < now() - (case when c.kind in ('enroll_face', 'enroll_fingerprint')
                                                          then interval '10 minutes' else interval '2 minutes' end)))
    returning c.integration_id, c.enrollment_id, c.kind, c.sent_at
  loop
    if app.biometric_credential_of(v_stale.kind) is not null then
      if v_stale.sent_at is not null then
        perform app.biometric_set_device_credential(v_dev.id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind), 'failed');
      else
        perform app.biometric_revert_device_credential(v_dev.id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind));
      end if;
    end if;
  end loop;

  if exists (select 1 from public.biometric_device_commands
              where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'sent') then
    return null;
  end if;

  if exists(select 1 from app.biometric_removal_checks where device_id=v_dev.id and status in('awaiting_result','awaiting_read')) then
    perform app.ensure_biometric_inventory_read(v_dev.id);
  end if;
  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'queued'
     and (kind<>'set_validity' or app.biometric_validity_supported(v_dev.id))
     and (kind not in('delete_user','delete_authorization') or app.biometric_removal_supported(v_dev.id))
     and (kind in('info','sync_users','query_user') or (v_dev.writes_quarantined_at is null and not exists(
       select 1 from app.biometric_removal_checks r where r.device_id=v_dev.id and r.status in('awaiting_result','awaiting_read'))))
   order by created_at, device_cmd_id
   limit 1
   for update skip locked;
  if not found then
    return null;
  end if;

  -- Recompute the chosen write immediately, even if a trigger failed or this identity
  -- was evaluated recently. Offline queue text must never send an obsolete access window.
  if v_cmd.kind in ('upsert_user','set_validity') and v_dev.push_dialect='acc' then
    perform app.queue_member_validity(v_cmd.member_id,v_serial);
    select * into v_cmd from public.biometric_device_commands where id=v_cmd.id;
    if v_cmd.kind='set_validity' and exists(select 1 from public.biometric_device_enrollments e
      where e.id=v_cmd.device_enrollment_id and e.validity_confirmed_at is not null
        and e.confirmed_validity_revision=e.desired_validity_revision) then
      update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='These access dates are already confirmed.' where id=v_cmd.id;
      return null;
    end if;
  end if;
  -- A previously-created user must never be overwritten by a queued full-row creation.
  if v_cmd.kind='upsert_user' and exists(select 1 from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id and is_present) then
    update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='This user already exists. Update access without replacing saved details.' where id=v_cmd.id;
    return null;
  end if;
  if v_cmd.kind not in ('info','sync_users','query_user') then
    -- A previously free reservation appearing in the fresh inventory is a collision, not ownership.
    if app.biometric_inventory_ready(v_dev.id) and exists(
      select 1 from public.biometric_device_enrollments e join app.biometric_inventory_reads r on r.device_id=e.device_id
      join app.biometric_inventory_read_ids i on i.command_id=r.command_id and i.enrollment_id=e.enrollment_id
      where e.id=v_cmd.device_enrollment_id and not e.is_present) then
      update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='This device ID now exists. Confirm who it belongs to before trying again.' where id=v_cmd.id;
      update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='Device ID ownership needs confirmation.'
        where device_enrollment_id=v_cmd.device_enrollment_id and status='queued';
      if not exists(select 1 from public.biometric_device_commands where device_enrollment_id=v_cmd.device_enrollment_id
          and kind not in ('info','sync_users','query_user') and attempts>0) then
        delete from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id and source='allocated' and not is_present;
      end if;
      return null;
    end if;
    if not app.biometric_write_inventory_allowed(v_cmd.id) then
      perform app.ensure_biometric_inventory_read(v_dev.id);
      select * into v_cmd from public.biometric_device_commands
        where device_serial=v_serial and organization_id=v_dev.organization_id and status='queued' and kind in ('info','sync_users')
        order by created_at,device_cmd_id limit 1 for update skip locked;
      if not found then return null; end if;
    elsif app.biometric_inventory_ready(v_dev.id) then
      update public.biometric_device_commands c set inventory_verified_at=r.completed_at,inventory_read_command_id=r.command_id
        from app.biometric_inventory_reads r where c.id=v_cmd.id and r.device_id=v_dev.id;
      if v_cmd.kind in ('upsert_user','delete_user') then
        update public.biometric_device_commands c set inventory_verified_at=r.completed_at,inventory_read_command_id=r.command_id
          from app.biometric_inventory_reads r where c.device_enrollment_id=v_cmd.device_enrollment_id and c.status='queued'
            and r.device_id=v_dev.id and c.kind in ('authorize_user','enroll_face','enroll_fingerprint','delete_authorization');
      end if;
    end if;
  end if;

  if v_cmd.kind in('delete_user','delete_authorization') and v_cmd.command_text is distinct from app.biometric_command_text_for(v_dev.push_dialect,v_cmd.kind,v_cmd.enrollment_id) then
    update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='The scoped removal command needs review.' where id=v_cmd.id;
    return null;
  end if;
  if v_cmd.kind='delete_user' then
    if not exists(select 1 from app.biometric_inventory_reads r join app.biometric_inventory_read_ids i on i.command_id=r.command_id
      where r.device_id=v_dev.id and i.enrollment_id=v_cmd.enrollment_id) then
      update public.biometric_device_commands set status='succeeded',completed_at=now(),result_detail='The device already has no such user.' where id=v_cmd.id;
      update public.biometric_device_enrollments set is_present=false,disabled_reason='removed',face_status='none',face_enrolled_at=null,
        fingerprint_status='none',fingerprint_enrolled_at=null,card_status='none',card_enrolled_at=null,validity_confirmed_at=null,confirmed_validity_revision=0 where id=v_cmd.device_enrollment_id;
      return null;
    end if;
    insert into app.biometric_removal_checks(command_id,device_id,target_pin,before_ids,expected_ids)
      select v_cmd.id,v_dev.id,v_cmd.enrollment_id,array_agg(i.enrollment_id order by i.enrollment_id),
        coalesce(array_agg(i.enrollment_id order by i.enrollment_id) filter(where i.enrollment_id<>v_cmd.enrollment_id),'{}')
        from app.biometric_inventory_reads r join app.biometric_inventory_read_ids i on i.command_id=r.command_id where r.device_id=v_dev.id
      on conflict(command_id) do update set before_ids=excluded.before_ids,expected_ids=excluded.expected_ids,status='awaiting_result',reported_success=null,checked_at=null;
  end if;
  update public.biometric_device_commands
     set status = 'sent', sent_at = now(), attempts = attempts + 1
   where id = v_cmd.id;
  if v_cmd.kind='sync_users' then perform app.begin_biometric_inventory_read(v_cmd.id); end if;
  if v_cmd.kind='delete_user' then perform app.invalidate_biometric_inventory(v_dev.id); end if;
  if app.biometric_credential_of(v_cmd.kind) is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id,
      app.biometric_credential_of(v_cmd.kind), 'awaiting_device');
  end if;

  return jsonb_build_object('id', v_cmd.id, 'device_cmd_id', v_cmd.device_cmd_id, 'command', v_cmd.command_text);
end;
$$;

create or replace function public.complete_biometric_command(p_serial text,p_device_cmd_id bigint,p_return_code integer,p_detail text default null)
returns jsonb language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_cmd public.biometric_device_commands%rowtype; v_dev public.biometric_devices%rowtype; v_result jsonb;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  select * into v_dev from public.biometric_devices where serial=upper(btrim(coalesce(p_serial,'')));
  if not found then return jsonb_build_object('found',false); end if;
  -- A relay installation ID is globally allocated, never inferred from a PIN or a timestamp.
  if p_device_cmd_id between 2000000000 and 2147483646 then
    select * into v_cmd from public.biometric_device_commands where handback_device_cmd_id=p_device_cmd_id
      and device_serial=v_dev.serial and integration_id=v_dev.integration_id and organization_id=v_dev.organization_id for update;
    if not found then return jsonb_build_object('found',false); end if;
    if v_cmd.status<>'sent' or v_cmd.handback_completed_at is not null then
      return jsonb_build_object('found',true,'changed',false,'status',v_cmd.status);
    end if;
    if not public.validate_biometric_handback(p_serial,p_device_cmd_id) then
      update public.biometric_device_commands set status='failed',completed_at=now(),
        result_detail='Face installation could not be confirmed. Try enrolling again.' where id=v_cmd.id;
      -- A disabled identity must not regain credential state after unlink or replacement.
      if exists(select 1 from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id and enabled) then
        perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,'face','failed');
      end if;
      return jsonb_build_object('found',true,'changed',true,'status','failed');
    end if;
    update public.biometric_device_commands set handback_completed_at=clock_timestamp(),handback_result_code=p_return_code,
      status=case when p_return_code=0 then 'succeeded' else 'failed' end,completed_at=now(),
      result_detail=case when p_return_code=0 then 'The device confirmed the face was saved.' else 'The device did not save the face. Try enrolling again.' end
      where id=v_cmd.id;
    perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,'face',case when p_return_code=0 then 'enrolled' else 'failed' end,p_return_code=0);
    return jsonb_build_object('found',true,'changed',true,'status',case when p_return_code=0 then 'succeeded' else 'failed' end);
  end if;
  select * into v_cmd from public.biometric_device_commands where device_serial=v_dev.serial
    and integration_id=v_dev.integration_id and organization_id=v_dev.organization_id and device_cmd_id=p_device_cmd_id for update;
  if found and v_dev.push_dialect='acc' and v_cmd.kind='enroll_face' and v_cmd.status='sent' and p_return_code=0 then
    update public.biometric_device_commands set capture_completed_at=clock_timestamp(),result_code=0,
      result_detail='Face captured. Waiting for the device to confirm it is saved.' where id=v_cmd.id;
    if v_cmd.handback_authorized_at is not null then
      perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,'face','installing');
    end if;
    return jsonb_build_object('found',true,'changed',true,'status','sent');
  end if;
  v_result:=app.complete_biometric_command_before_install(p_serial,p_device_cmd_id,p_return_code,p_detail);
  if coalesce((v_result->>'changed')::boolean,false) and v_cmd.kind in ('set_validity','upsert_user') and v_cmd.validity_revision is not null then
    if v_result->>'status'='succeeded' then
      update public.biometric_device_enrollments set confirmed_valid_from=v_cmd.validity_start_date,confirmed_valid_until=v_cmd.validity_end_date,
        confirmed_validity_revision=v_cmd.validity_revision,validity_confirmed_at=clock_timestamp(),validity_last_error=null
        where id=v_cmd.device_enrollment_id and device_id=v_dev.id;
    else
      update public.biometric_device_enrollments set validity_last_error='The device did not confirm the access update.',validity_evaluated_at=null where id=v_cmd.device_enrollment_id;
    end if;
  end if;
  if coalesce((v_result->>'changed')::boolean,false) and v_cmd.kind='delete_user' then
    update app.biometric_removal_checks set status='awaiting_read',reported_success=(p_return_code=0) where command_id=v_cmd.id;
    perform app.invalidate_biometric_inventory(v_dev.id);
    perform app.ensure_biometric_inventory_read(v_dev.id);
  end if;
  return v_result;
end $$;

create or replace function public.prepare_biometric_handback(p_serial text,p_pin text)
returns jsonb language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_cmd public.biometric_device_commands%rowtype;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  if p_pin is null or p_pin !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then return null; end if;
  select q.* into v_cmd from public.biometric_device_commands q
    join public.biometric_devices d on d.serial=q.device_serial and d.organization_id=q.organization_id and d.integration_id=q.integration_id
    join public.biometric_device_enrollments e on e.id=q.device_enrollment_id and e.device_id=d.id
      and e.member_id=q.member_id and e.enrollment_id=q.enrollment_id and e.enabled
    join public.members m on m.id=e.member_id and m.organization_id=e.organization_id
    where d.serial=upper(btrim(coalesce(p_serial,''))) and d.status='active' and d.push_dialect='acc'
      and d.writes_quarantined_at is null and app.smart_access_active(d.organization_id) and m.deleted_at is null
      and q.kind='enroll_face' and q.enrollment_id=p_pin and q.status='sent'
      and q.sent_at>=clock_timestamp()-interval '10 minutes' and q.handback_authorized_at is null
    order by q.sent_at desc limit 1 for update of q;
  if not found then return null; end if;
  update public.biometric_device_commands set handback_authorized_at=clock_timestamp(),
    handback_device_cmd_id=nextval('app.biometric_handback_command_ids'),
    result_detail='Face captured. Waiting for the device to confirm it is saved.'
    where id=v_cmd.id returning * into v_cmd;
  perform app.biometric_set_device_credential((select id from biometric_devices where serial=v_cmd.device_serial),v_cmd.enrollment_id,'face','installing');
  return jsonb_build_object('command_id',v_cmd.id,'device_cmd_id',v_cmd.handback_device_cmd_id);
end $$;

create or replace function public.validate_biometric_handback(p_serial text,p_device_cmd_id bigint)
returns boolean language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  return exists(select 1 from public.biometric_device_commands c
    join public.biometric_devices d on d.serial=c.device_serial and d.integration_id=c.integration_id and d.organization_id=c.organization_id
    join public.biometric_device_enrollments e on e.id=c.device_enrollment_id and e.device_id=d.id
      and e.member_id=c.member_id and e.enrollment_id=c.enrollment_id and e.enabled
    join public.members m on m.id=e.member_id and m.organization_id=e.organization_id
    where d.serial=upper(btrim(coalesce(p_serial,''))) and d.status='active' and d.push_dialect='acc'
      and d.writes_quarantined_at is null and app.smart_access_active(d.organization_id) and m.deleted_at is null
      and c.kind='enroll_face' and c.status='sent' and c.handback_device_cmd_id=p_device_cmd_id
      and c.handback_authorized_at>=clock_timestamp()-interval '2 minutes'
      and c.sent_at>=clock_timestamp()-interval '10 minutes');
end $$;

create or replace function public.queue_biometric_command(
  p_kind text,
  p_device_id uuid,
  p_member_id uuid default null,
  p_finger_id integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text;
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_ledger public.biometric_device_enrollments%rowtype;
  v_preferred_source text;
  v_number bigint;
  v_enrollment text;
  v_text text;
  v_id uuid;
  v_credential text := app.biometric_credential_of(p_kind);
begin
  if p_kind not in ('info', 'sync_users', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint') then
    raise exception 'Unsupported command' using errcode = '22023';
  end if;
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  v_serial := v_dev.serial;
  if p_kind not in('info','sync_users','query_user') and v_dev.writes_quarantined_at is not null then
    raise exception 'Device updates are paused for review. Contact MyFitDesk support.' using errcode='22023';
  end if;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_dev.organization_id) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  -- Staff reach only the devices of their own branches.
  if not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;

  if p_kind in ('upsert_user','enroll_face','enroll_fingerprint') and not app.biometric_inventory_ready(v_dev.id) then
    raise exception 'MyFitDesk is reading the complete user list on this device. Try again in a minute.' using errcode='55000';
  end if;
  if p_kind = 'info' then
    if not app.is_owner(v_dev.organization_id) then
      raise exception 'Only the owner can read device information.' using errcode = '42501';
    end if;
    v_text := app.biometric_command_text_for(v_dev.push_dialect, 'info', null);
  elsif p_kind = 'sync_users' then
    return app.ensure_biometric_inventory_read(v_dev.id);
  else
    select * into v_member from public.members where id = p_member_id;
    if not found or v_member.deleted_at is not null or v_member.organization_id <> v_dev.organization_id then
      raise exception 'Member not found.' using errcode = 'P0002';
    end if;
    if not (v_member.branch_id = any (app.current_user_branch_ids())) then
      raise exception 'You cannot enroll this member.' using errcode = '42501';
    end if;

    -- Ownership is local to this device; a preferred gym ID is only a starting number.
    perform pg_advisory_xact_lock(hashtextextended('essl-identity:'||v_dev.id::text,0));
    select * into v_ledger from public.biometric_device_enrollments
      where device_id=v_dev.id and member_id=p_member_id for update;
    if found then
      if exists(select 1 from public.biometric_device_commands c where c.device_enrollment_id=v_ledger.id
        and c.kind in('delete_user','delete_authorization') and c.status in('queued','sent'))
        or exists(select 1 from app.biometric_removal_checks where device_id=v_dev.id and status in('awaiting_result','awaiting_read')) then
        raise exception 'Device removal is still finishing. Wait for confirmation before enrolling again.' using errcode='22023';
      end if;
      if not v_ledger.is_present and v_ledger.disabled_reason in('removed','missing') and v_dev.branch_id=v_member.branch_id
        and not exists(select 1 from public.biometric_device_users where device_serial=v_serial and integration_id=v_dev.integration_id and enrollment_id=v_ledger.enrollment_id) then
        update public.biometric_device_enrollments set enabled=true,source='allocated',disabled_reason=null,
          validity_confirmed_at=null,confirmed_validity_revision=0 where id=v_ledger.id returning * into v_ledger;
      end if;
      if not v_ledger.enabled then
        raise exception 'Link this member to this device again before enrolling.' using errcode='22023';
      end if;
      v_enrollment:=v_ledger.enrollment_id;
    else
      -- A known gym ID never bypasses reading a different device first.
      if v_dev.users_synced_at is null or v_dev.users_synced_at<now()-interval '12 hours'
        or exists(select 1 from public.biometric_device_commands c where c.integration_id=v_dev.integration_id
          and c.device_serial=v_serial and c.kind='sync_users' and c.status in ('queued','sent')) then
        raise exception 'MyFitDesk is reading the users on this device. Try again in a minute.' using errcode='55000';
      end if;
      select e.essl_enrollment_id,l.source into v_enrollment,v_preferred_source
        from public.member_biometric_enrollments e join public.biometric_enrollment_ids l
          on l.integration_id=e.integration_id and l.enrollment_id=e.essl_enrollment_id
        where e.integration_id=v_dev.integration_id and e.member_id=p_member_id;
      if v_enrollment is null then
        v_enrollment:=(public.allocate_biometric_enrollment(p_member_id,p_device_id)->>'enrollment_id');
        v_preferred_source:='allocated';
      end if;
      if v_preferred_source<>'allocated' then
        raise exception 'Link the member to their ID on this device before enrolling.' using errcode='22023';
      end if;
      if exists(select 1 from public.biometric_device_users u where u.integration_id=v_dev.integration_id
          and u.device_serial=v_serial and u.enrollment_id=v_enrollment)
        or exists(select 1 from public.biometric_device_enrollments e where e.device_id=v_dev.id and e.enrollment_id=v_enrollment) then
        -- The preferred number belongs to somebody on this device. Reserve a different free PIN.
        with taken as (
          select u.enrollment_id as pin from public.biometric_device_users u
            where u.integration_id=v_dev.integration_id and u.device_serial=v_serial
          union select e.enrollment_id from public.biometric_device_enrollments e where e.device_id=v_dev.id
        ), candidates as (
          select 1::bigint n union select pin::bigint+1 from taken where pin ~ '^[0-9]{1,9}$'
        ) select min(n) into v_number from candidates where n between 1 and 999999999
            and not exists(select 1 from taken where pin=n::text);
        if v_number is null then raise exception 'No free device IDs are left.' using errcode='53400'; end if;
        v_enrollment:=v_number::text;
      end if;
      insert into public.biometric_device_enrollments
        (device_id,device_serial,organization_id,integration_id,enrollment_id,member_id,source,confirmed_by)
        values(v_dev.id,v_serial,v_dev.organization_id,v_dev.integration_id,v_enrollment,p_member_id,'allocated',auth.uid())
        returning * into v_ledger;
    end if;

    -- upsert_user blanks the card, password and validity of an existing user, so it is only for IDs
    -- MyFitDesk created. Biometric enrollment only changes the biometrics of the person who holds the ID.
    if p_kind = 'upsert_user' and v_ledger.source <> 'allocated' then
      raise exception 'That ID already exists on the device, so MyFitDesk will not overwrite its details.' using errcode = '22023';
    end if;
    if p_kind = 'upsert_user' then
      v_text := app.biometric_upsert_text(v_dev.push_dialect, v_enrollment,
        concat_ws(' ', v_member.first_name, v_member.last_name), p_member_id);
    else
      v_text := app.biometric_command_text_for(
        v_dev.push_dialect, p_kind, v_enrollment,
        concat_ws(' ', v_member.first_name, v_member.last_name), p_finger_id);
    end if;

    -- A user MyFitDesk created has to exist on the device before it can be enrolled, so the first
    -- enrollment on a device queues the user first (and, on a door-control device, the permission to
    -- open the door). The queue runs them in order, one at a time.
    if p_kind in ('enroll_face', 'enroll_fingerprint') and v_ledger.source = 'allocated'
       and not v_ledger.is_present
       and not exists (
         select 1 from public.biometric_device_commands c
          where c.integration_id = v_dev.integration_id and c.device_serial = v_serial
            and c.kind = 'upsert_user' and c.enrollment_id = v_enrollment and c.status in ('queued', 'sent')) then
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'upsert_user', v_enrollment, p_member_id,
              app.biometric_upsert_text(v_dev.push_dialect, v_enrollment, concat_ws(' ', v_member.first_name, v_member.last_name), p_member_id),
              auth.uid());
      if v_dev.push_dialect = 'acc' then
        begin
          insert into public.biometric_device_commands
            (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
          values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
                  app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
        exception when unique_violation then
          null; -- already waiting
        end;
      end if;
    end if;
  end if;

  begin
    insert into public.biometric_device_commands
      (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
    values (v_dev.organization_id, v_dev.integration_id, v_serial, p_kind, v_enrollment, p_member_id, v_text, auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'That is already waiting for the device.' using errcode = '23505';
  end;

  -- Creating a person on its own (no enrollment after it) still needs the door permission.
  if p_kind = 'upsert_user' and v_dev.push_dialect = 'acc' then
    begin
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
              app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
    exception when unique_violation then
      null;
    end;
  end if;

  if v_credential is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_enrollment, v_credential, 'pending');
  end if;
  return v_id;
end;
$$;


create or replace function app.biometric_device_identity_lifecycle()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
 if tg_op='DELETE' or new.serial is distinct from old.serial or new.branch_id is distinct from old.branch_id
   or new.status is distinct from old.status or new.organization_id is distinct from old.organization_id or new.integration_id is distinct from old.integration_id then
  if tg_op='UPDATE' and (new.organization_id is distinct from old.organization_id or new.integration_id is distinct from old.integration_id)
    and exists(select 1 from public.biometric_device_enrollments where device_id=old.id) then
    raise exception 'Unlink the old registration before assigning this device to another gym.' using errcode='22023';
  end if;
  update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The device registration changed.'
    where organization_id=old.organization_id and integration_id=old.integration_id and device_serial=old.serial and status in('queued','sent');
  update app.biometric_removal_checks set status='cancelled',checked_at=clock_timestamp() where device_id=old.id and status in('awaiting_result','awaiting_read');
  delete from public.biometric_device_users where organization_id=old.organization_id and integration_id=old.integration_id and device_serial=old.serial;
  if tg_op='UPDATE' then
    update public.biometric_device_enrollments set enabled=false,disabled_reason='device_registration_changed',is_present=false,
      face_status='none',face_enrolled_at=null,face_retry_failed_at=null,fingerprint_status='none',fingerprint_enrolled_at=null,fingerprint_retry_failed_at=null,
      card_status='none',card_enrolled_at=null,validity_confirmed_at=null,confirmed_validity_revision=0 where device_id=old.id;
    new.validity_update_verified_at:=null;new.validity_update_firmware:=null;
    new.scoped_removal_verified_at:=null;new.scoped_removal_firmware:=null;
  end if;
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
drop trigger if exists biometric_device_identity_lifecycle on public.biometric_devices;
create trigger biometric_device_identity_lifecycle before delete or update of serial,branch_id,status,organization_id,integration_id on public.biometric_devices
 for each row execute function app.biometric_device_identity_lifecycle();
create or replace function app.reset_biometric_inventory_registration()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
 if new.serial is distinct from old.serial or new.status is distinct from old.status or new.branch_id is distinct from old.branch_id
   or new.organization_id is distinct from old.organization_id or new.integration_id is distinct from old.integration_id then
  perform pg_advisory_xact_lock(hashtextextended('essl-inventory:'||old.id::text,0));
  delete from app.biometric_inventory_reads where device_id=old.id;
  new.users_synced_at:=null;new.reported_user_count_at:=null;
 end if;
 return new;
end $$;
drop trigger if exists reset_biometric_inventory_registration on public.biometric_devices;
create trigger reset_biometric_inventory_registration before update of serial,status,branch_id,organization_id,integration_id on public.biometric_devices
 for each row execute function app.reset_biometric_inventory_registration();
create or replace function app.biometric_member_branch_sync()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
declare e record;
begin
 if new.branch_id is not distinct from old.branch_id then return null; end if;
 for e in select i.*,d.push_dialect from public.biometric_device_enrollments i join public.biometric_devices d on d.id=i.device_id
    where i.member_id=new.id and i.organization_id=new.organization_id and d.status='active' and d.branch_id is distinct from new.branch_id and i.enabled
 loop
  update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The member moved to another branch.'
    where device_enrollment_id=e.id and status in('queued','sent');
  update public.biometric_device_enrollments set enabled=false,disabled_reason='member_branch_changed' where id=e.id;
  if e.is_present and e.push_dialect='acc' then
   insert into public.biometric_device_commands(organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at)
    values(e.organization_id,e.integration_id,e.device_serial,e.id,'delete_authorization',e.enrollment_id,new.id,
      app.biometric_command_text_for('acc','delete_authorization',e.enrollment_id),auth.uid(),now()+interval '30 days') on conflict do nothing;
  end if;
 end loop;
 return null;
end $$;
drop trigger if exists biometric_member_branch_sync on public.members;
create trigger biometric_member_branch_sync after update of branch_id on public.members for each row execute function app.biometric_member_branch_sync();

create or replace function app.biometric_unlink_device_identities()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  update public.biometric_device_enrollments set enabled=false,disabled_reason='unlinked'
   where integration_id=old.integration_id and member_id=old.member_id;
  update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The member was unlinked.'
   where integration_id=old.integration_id and member_id=old.member_id and status='queued'
     and kind not in ('delete_user','delete_authorization');
  return null;
end $$;

create or replace function app.biometric_unlink_staff_device_identities()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  update public.biometric_device_enrollments set enabled=false,disabled_reason='unlinked'
    where integration_id=old.integration_id and staff_membership_id=old.staff_membership_id;
  return null;
end $$;
do $permissions$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='app' and p.proname in('biometric_removal_supported','biometric_write_inventory_before_removal','biometric_write_inventory_allowed',
   'finish_biometric_inventory_before_removal','finish_biometric_inventory_read','queue_archived_device_removals','biometric_device_identity_lifecycle',
   'reset_biometric_inventory_registration','biometric_member_branch_sync','biometric_unlink_device_identities','biometric_unlink_staff_device_identities')
 loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature); end loop;
end $permissions$;
