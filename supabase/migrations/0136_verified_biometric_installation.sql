-- 0136: AC face capture is not installation. No template or photo is stored here.
-- Requires 0135. Does not queue device writes.
alter table public.biometric_device_commands
  add column if not exists capture_completed_at timestamptz,
  add column if not exists handback_device_cmd_id bigint unique,
  add column if not exists handback_result_code integer,
  add column if not exists handback_completed_at timestamptz;
create sequence if not exists app.biometric_handback_command_ids as bigint
  start with 2000000000 minvalue 2000000000 maxvalue 2147483646 no cycle;
-- Ordinary queue IDs must never enter the relay installation-ID range.
do $range$ begin
  execute format('alter sequence %s maxvalue 1999999999',pg_get_serial_sequence('public.biometric_device_commands','device_cmd_id'));
end $range$;
revoke all on sequence app.biometric_handback_command_ids from public,anon,authenticated,service_role;
alter table public.biometric_device_enrollments
  add column if not exists face_preverification_reported_at timestamptz;
alter table public.biometric_device_enrollments drop constraint if exists biometric_device_enrollments_face_status_check;
alter table public.biometric_device_enrollments add constraint biometric_device_enrollments_face_status_check
  check(face_status in ('none','pending','awaiting_device','installing','unverified','enrolled','failed'));
-- Historical AC capture responses did not prove installation. Keep the reported date for audit,
-- but never describe it as verified. Existing physical credentials are untouched.
update public.biometric_device_enrollments e set face_preverification_reported_at=e.face_enrolled_at,
  face_enrolled_at=null,face_status=case when e.face_status='enrolled' then 'unverified' else e.face_status end
  from public.biometric_devices d where d.id=e.device_id and d.push_dialect='acc' and e.face_enrolled_at is not null;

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
      and app.smart_access_active(d.organization_id) and m.deleted_at is null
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
      and app.smart_access_active(d.organization_id) and m.deleted_at is null
      and c.kind='enroll_face' and c.status='sent' and c.handback_device_cmd_id=p_device_cmd_id
      and c.handback_authorized_at>=clock_timestamp()-interval '2 minutes'
      and c.sent_at>=clock_timestamp()-interval '10 minutes');
end $$;

create or replace function app.complete_biometric_command_before_install(
  p_serial text,
  p_device_cmd_id bigint,
  p_return_code integer,
  p_detail text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_ok boolean;
  v_credential text;
  v_detail text := p_detail;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and device_cmd_id = p_device_cmd_id
   for update;
  if not found then
    return jsonb_build_object('found', false);
  end if;
  if v_cmd.status <> 'sent' then
    -- A repeat report, or one that arrived after the command expired.
    return jsonb_build_object('found', true, 'status', v_cmd.status, 'changed', false);
  end if;

  -- A read answers with how many rows it found (0 or more); everything else answers 0 for success.
  v_ok := case when v_cmd.kind in ('sync_users', 'query_user') then p_return_code >= 0 else p_return_code = 0 end;

  -- A face enrolment the device refused because it had only just reconnected is simply asked again,
  -- a few seconds later (the device checks in every few seconds), up to 4 tries in all.
  if v_cmd.kind = 'enroll_face' and p_return_code = -12 and v_cmd.attempts < 4 then
    update public.biometric_device_commands
       set status = 'queued', sent_at = null, result_code = p_return_code,
           result_detail = 'The device was busy; trying again.'
     where id = v_cmd.id;
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id, 'face', 'pending');
    return jsonb_build_object('found', true, 'status', 'queued', 'changed', true);
  end if;

  if v_cmd.kind = 'enroll_face' and not v_ok then
    v_detail := coalesce(
      case p_return_code
        when 5 then 'This face is already on the device under another ID.'
        when 6 then 'Nobody presented a face in time. Ask the member to look at the device and try again.'
        when -12 then 'The device was busy. Try again in a moment.'
      end,
      p_detail);
  end if;

  update public.biometric_device_commands
     set status = case when v_ok then 'succeeded' else 'failed' end,
         result_code = p_return_code,
         result_detail = left(v_detail, 1000),
         completed_at = now()
   where id = v_cmd.id;

  v_credential := app.biometric_credential_of(v_cmd.kind);
  if v_credential is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id, v_credential,
      case when v_ok then 'enrolled' else 'failed' end, v_ok);
  end if;
  if v_ok and v_cmd.kind = 'upsert_user' then
    update public.biometric_device_enrollments set is_present=true
      where id=v_cmd.device_enrollment_id and device_id=v_dev.id and member_id=v_cmd.member_id;
    insert into public.biometric_device_users (organization_id, integration_id, device_serial, enrollment_id)
    values (v_cmd.organization_id, v_cmd.integration_id, v_serial, v_cmd.enrollment_id)
    on conflict (integration_id, device_serial, enrollment_id) do update set confirmed_at = now();
  end if;

  -- The device no longer holds this ID. Once no device does, the biometrics are gone too. The ID
  -- itself stays with the member.
  if v_ok and v_cmd.kind = 'delete_user' then
    delete from public.biometric_device_users
     where integration_id = v_cmd.integration_id and device_serial = v_serial and enrollment_id = v_cmd.enrollment_id;
    update public.biometric_device_enrollments
       set is_present=false,face_status='none',face_enrolled_at=null,face_retry_failed_at=null,
           fingerprint_status='none',fingerprint_enrolled_at=null,fingerprint_retry_failed_at=null,
           card_status='none',card_enrolled_at=null
     where id=v_cmd.device_enrollment_id and device_id=v_dev.id and member_id=v_cmd.member_id;
  end if;

  -- The users arrive in uploads BEFORE the device reports the command done, so by now the
  -- ledger holds them: the device's list has been read.
  if v_ok and v_cmd.kind = 'sync_users' then
    v_ok:=app.finish_biometric_inventory_read(v_cmd.id,p_return_code);
    if not v_ok then
      update public.biometric_device_commands set status='failed',result_detail='The complete device user list was not saved. MyFitDesk will read it again.' where id=v_cmd.id;
    end if;
  end if;
  if not v_ok and v_cmd.kind='upsert_user' then
    update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The device did not finish creating the user.'
      where device_enrollment_id=v_cmd.device_enrollment_id and status='queued' and kind in ('authorize_user','enroll_face','enroll_fingerprint','set_validity');
    perform app.biometric_revert_device_credential(v_dev.id,v_cmd.enrollment_id,'face');
    perform app.biometric_revert_device_credential(v_dev.id,v_cmd.enrollment_id,'fingerprint');
  end if;
  if v_cmd.kind in ('upsert_user','delete_user') then
    perform app.invalidate_biometric_inventory(v_dev.id,case when v_ok then v_cmd.id end);
  end if;

  return jsonb_build_object('found', true, 'status', case when v_ok then 'succeeded' else 'failed' end, 'changed', true);
end;
$$;

create or replace function public.complete_biometric_command(p_serial text,p_device_cmd_id bigint,p_return_code integer,p_detail text default null)
returns jsonb language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_cmd public.biometric_device_commands%rowtype; v_dev public.biometric_devices%rowtype;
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
  return app.complete_biometric_command_before_install(p_serial,p_device_cmd_id,p_return_code,p_detail);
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

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'queued'
   order by created_at, device_cmd_id
   limit 1
   for update skip locked;
  if not found then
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

  update public.biometric_device_commands
     set status = 'sent', sent_at = now(), attempts = attempts + 1
   where id = v_cmd.id;
  if v_cmd.kind='sync_users' then perform app.begin_biometric_inventory_read(v_cmd.id); end if;
  if app.biometric_credential_of(v_cmd.kind) is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id,
      app.biometric_credential_of(v_cmd.kind), 'awaiting_device');
  end if;

  return jsonb_build_object('id', v_cmd.id, 'device_cmd_id', v_cmd.device_cmd_id, 'command', v_cmd.command_text);
end;
$$;

-- Disable the old one-use authorization API: all installs need a tracked installation ID.
revoke all on function public.authorize_biometric_handback(text,text) from public,anon,authenticated,service_role;
revoke all on function app.complete_biometric_command_before_install(text,bigint,integer,text) from public,anon,authenticated,service_role;
revoke all on function public.prepare_biometric_handback(text,text),public.validate_biometric_handback(text,bigint) from public,anon,authenticated;
grant execute on function public.prepare_biometric_handback(text,text),public.validate_biometric_handback(text,bigint) to service_role;
