-- 0139: AC Push remote fingerprint capture and acknowledged template installation.
-- Requires 0138. The template remains in the relay desk memory only; no database template storage.
-- The existing face-only RPC is retained for rolling deployments.

create or replace function app.biometric_command_text_for(
  p_dialect text,
  p_kind text,
  p_enrollment_id text,
  p_name text default null,
  p_finger_id integer default 0
)
returns text
language plpgsql
immutable
set search_path = pg_catalog, app, pg_temp
as $$
begin
  if coalesce(p_dialect, 'tna') <> 'acc' then
    return app.biometric_command_text(p_kind, p_enrollment_id, p_name, p_finger_id);
  end if;

  if p_kind = 'info' then
    return 'INFO';
  end if;
  if p_kind = 'sync_users' then
    -- Read-only. The rows arrive on /iclock/querydata; the command's Return is how many there are.
    return 'DATA QUERY tablename=user,fielddesc=*,filter=*';
  end if;
  if p_enrollment_id is null or p_enrollment_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then
    raise exception 'Invalid enrollment ID' using errcode = '22023';
  end if;
  if p_kind = 'query_user' then
    return 'DATA QUERY tablename=user,fielddesc=*,filter=Pin=' || p_enrollment_id;
  elsif p_kind = 'upsert_user' then
    -- Group 1 is what ties a person to the door rules (group 0 is refused, event 48). No end date
    -- (0 = none). Only ever queued for IDs MyFitDesk allocated itself.
    return 'DATA UPDATE user CardNo=' || E'\tPin=' || p_enrollment_id
      || E'\tPassword=\tGroup=1\tStartTime=0\tEndTime=0\tName=' || app.biometric_safe_name(p_name)
      || E'\tPrivilege=0';
  elsif p_kind = 'authorize_user' then
    -- Time zone 1 and door 1: the one door of this hardware. Without this row a recognised face is refused.
    return 'DATA UPDATE userauthorize Pin=' || p_enrollment_id || E'\tAuthorizeTimezoneId=1\tAuthorizeDoorId=1';
  elsif p_kind = 'delete_user' then
    return 'DATA DELETE user Pin=' || p_enrollment_id;
  elsif p_kind = 'delete_authorization' then
    return 'DATA DELETE userauthorize Pin=' || p_enrollment_id;
  elsif p_kind = 'enroll_face' then
    return 'ENROLL_BIO TYPE=9' || E'\tNO=0\tPIN=' || p_enrollment_id || E'\tRETRY=3\tOVERWRITE=1';
  elsif p_kind = 'enroll_fingerprint' then
    if p_finger_id not between 0 and 9 then raise exception 'Invalid finger number' using errcode='22023'; end if;
    return 'ENROLL_BIO TYPE=1' || E'\tNO=' || p_finger_id || E'\tPIN=' || p_enrollment_id || E'\tRETRY=3\tOVERWRITE=1';
  end if;
  raise exception 'Unsupported command' using errcode = '22023';
end;
$$;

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
      result_detail=case when c.kind='enroll_face' then 'The device did not confirm saving the face. Try enrolling again.' else 'The device did not confirm saving the fingerprint. Try enrolling again.' end
    where c.device_serial=v_serial and c.organization_id=v_dev.organization_id and c.kind in ('enroll_face','enroll_fingerprint') and c.status='sent'
      and c.handback_authorized_at<now()-interval '2 minutes' and c.handback_completed_at is null
    returning c.enrollment_id,c.kind
  loop
    perform app.biometric_set_device_credential(v_dev.id,v_stale.enrollment_id,app.biometric_credential_of(v_stale.kind),'failed');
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
      and c.kind in ('enroll_face','enroll_fingerprint') and c.status='sent' and c.handback_device_cmd_id=p_device_cmd_id
      and c.handback_authorized_at>=clock_timestamp()-interval '2 minutes'
      and c.sent_at>=clock_timestamp()-interval '10 minutes');
end $$;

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
        result_detail=case when v_cmd.kind='enroll_face' then 'Face installation could not be confirmed. Try enrolling again.' else 'Fingerprint installation could not be confirmed. Try enrolling again.' end where id=v_cmd.id;
      -- A disabled identity must not regain credential state after unlink or replacement.
      if exists(select 1 from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id and enabled) then
        perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,app.biometric_credential_of(v_cmd.kind),'failed');
      end if;
      return jsonb_build_object('found',true,'changed',true,'status','failed');
    end if;
    update public.biometric_device_commands set handback_completed_at=clock_timestamp(),handback_result_code=p_return_code,
      status=case when p_return_code=0 then 'succeeded' else 'failed' end,completed_at=now(),
      result_detail=case when p_return_code=0 then 'The device confirmed the credential was saved.' else 'The device did not save the credential. Try enrolling again.' end
      where id=v_cmd.id;
    perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,app.biometric_credential_of(v_cmd.kind),case when p_return_code=0 then 'enrolled' else 'failed' end,p_return_code=0);
    return jsonb_build_object('found',true,'changed',true,'status',case when p_return_code=0 then 'succeeded' else 'failed' end);
  end if;
  select * into v_cmd from public.biometric_device_commands where device_serial=v_dev.serial
    and integration_id=v_dev.integration_id and organization_id=v_dev.organization_id and device_cmd_id=p_device_cmd_id for update;
  if found and v_dev.push_dialect='acc' and v_cmd.kind in ('enroll_face','enroll_fingerprint') and v_cmd.status='sent' and p_return_code=0 then
    update public.biometric_device_commands set capture_completed_at=clock_timestamp(),result_code=0,
      result_detail=case when v_cmd.kind='enroll_face' then 'Face captured. Waiting for the device to confirm it is saved.' else 'Fingerprint captured. Waiting for the device to confirm it is saved.' end where id=v_cmd.id;
    if v_cmd.handback_authorized_at is not null then
      perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,app.biometric_credential_of(v_cmd.kind),'installing');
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

create or replace function public.prepare_biometric_handback_for_type(p_serial text,p_pin text,p_bio_type integer,p_no integer)
returns jsonb language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_cmd public.biometric_device_commands%rowtype;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  if p_pin is null or p_pin !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' or p_bio_type is null or p_bio_type not in (1,9)
      or p_no is null or p_no not between 0 and 9 or (p_bio_type=9 and p_no<>0) then return null; end if;
  select q.* into v_cmd from public.biometric_device_commands q
    join public.biometric_devices d on d.serial=q.device_serial and d.organization_id=q.organization_id and d.integration_id=q.integration_id
    join public.biometric_device_enrollments e on e.id=q.device_enrollment_id and e.device_id=d.id
      and e.member_id=q.member_id and e.enrollment_id=q.enrollment_id and e.enabled
    join public.members m on m.id=e.member_id and m.organization_id=e.organization_id
    where d.serial=upper(btrim(coalesce(p_serial,''))) and d.status='active' and d.push_dialect='acc'
      and d.writes_quarantined_at is null and app.smart_access_active(d.organization_id) and m.deleted_at is null
      and q.kind=case when p_bio_type=9 then 'enroll_face' else 'enroll_fingerprint' end and q.enrollment_id=p_pin and q.status='sent'
      and position(E'\tNO='||p_no||E'\t' in q.command_text)>0
      and q.sent_at>=clock_timestamp()-interval '10 minutes' and q.handback_authorized_at is null
    order by q.sent_at desc limit 1 for update of q;
  if not found then return null; end if;
  update public.biometric_device_commands set handback_authorized_at=clock_timestamp(),
    handback_device_cmd_id=nextval('app.biometric_handback_command_ids'),
    result_detail=case when p_bio_type=9 then 'Face captured. Waiting for the device to confirm it is saved.' else 'Fingerprint captured. Waiting for the device to confirm it is saved.' end
    where id=v_cmd.id returning * into v_cmd;
  perform app.biometric_set_device_credential((select id from biometric_devices where serial=v_cmd.device_serial),v_cmd.enrollment_id,app.biometric_credential_of(v_cmd.kind),'installing');
  return jsonb_build_object('command_id',v_cmd.id,'device_cmd_id',v_cmd.handback_device_cmd_id);
end $$;

revoke all on function public.prepare_biometric_handback_for_type(text,text,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.prepare_biometric_handback_for_type(text,text,integer,integer) to service_role;
drop function if exists public.prepare_biometric_handback_for_type(text,text,integer);
