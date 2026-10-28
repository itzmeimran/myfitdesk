-- 0151 combined: run once in the dev SQL Editor (pgedlnxuuelmtpmbkdwm). Safe to run again.
begin;
-- 0151: a fingerprint enrolment the device refuses as busy (-12) is asked again automatically, like a face.
-- Requires 0139 (the current app.complete_biometric_command_before_install).
--
-- Seen on dev 28 Oct: a first fingerprint scan sent right after a new member was created and authorized
-- came back Return=-12 within a second (17:33, 18:07 IST). The face path has re-queued -12 since 0131;
-- the fingerprint path marked the scan failed, so staff had to press Retry. Now both re-queue at the
-- next check-in (a few seconds), up to 4 tries in all, and fingerprint failures get plain-language
-- details like faces do. Only this function body changes. Grants are unchanged.
-- Copied from the live dev definition on 28 Oct, not from an older migration file.

create or replace function app.complete_biometric_command_before_install(p_serial text, p_device_cmd_id bigint, p_return_code integer, p_detail text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $$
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

  -- A face or fingerprint enrolment the device refused because it was still busy (it had only just
  -- reconnected, or was still applying the user it was given a moment ago) is simply asked again at
  -- the next check-in, a few seconds later, up to 4 tries in all. Fingerprint was left out until 0151,
  -- so the first scan after a new member was created often failed with -12 and needed a manual retry.
  if v_cmd.kind in ('enroll_face', 'enroll_fingerprint') and p_return_code = -12 and v_cmd.attempts < 4 then
    update public.biometric_device_commands
       set status = 'queued', sent_at = null, result_code = p_return_code,
           result_detail = 'The device was busy; trying again.'
     where id = v_cmd.id;
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id, app.biometric_credential_of(v_cmd.kind), 'pending');
    return jsonb_build_object('found', true, 'status', 'queued', 'changed', true);
  end if;

  if v_cmd.kind = 'enroll_fingerprint' and not v_ok then
    v_detail := coalesce(
      case p_return_code
        when 5 then 'This fingerprint is already on the device under another ID.'
        when 6 then 'No finger was placed in time. Ask the member to place their finger and try again.'
        when -12 then 'The device was busy. Try again in a moment.'
      end,
      p_detail);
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
commit;
