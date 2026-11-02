-- 0162: restore face/fingerprint hand-back authorization after 0161.
--
-- 0161 copied the typed hand-back function with E'\\tNO=' (a literal backslash and t)
-- instead of E'\tNO=' (a tab). Device commands contain real tab separators, so no face or
-- fingerprint capture could match its outstanding command. The relay therefore received HTTP
-- 403, acknowledged the device upload, and the device never stored the captured credential.
--
-- Keep every authorization condition from 0161; only the slot delimiter is corrected.

create or replace function public.prepare_biometric_handback_for_type(
  p_serial text, p_pin text, p_bio_type integer, p_no integer)
returns jsonb language plpgsql security definer set search_path to 'public', 'app', 'pg_temp' as $function$
declare v_cmd public.biometric_device_commands%rowtype;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  if p_pin is null or p_pin !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' or p_bio_type is null or p_bio_type not in (1,9)
      or p_no is null or p_no not between 0 and 9 or (p_bio_type=9 and p_no<>0) then return null; end if;
  select q.* into v_cmd from public.biometric_device_commands q
    join public.biometric_devices d on d.serial=q.device_serial and d.organization_id=q.organization_id and d.integration_id=q.integration_id
    join public.biometric_device_enrollments e on e.id=q.device_enrollment_id and e.device_id=d.id
      and e.member_id is not distinct from q.member_id and e.enrollment_id=q.enrollment_id and e.enabled
    where d.serial=upper(btrim(coalesce(p_serial,''))) and d.status='active' and d.push_dialect='acc'
      and d.writes_quarantined_at is null and app.smart_access_active(d.organization_id)
      and app.biometric_holder_active(e.member_id, e.staff_membership_id, e.organization_id)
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
end $function$;

revoke all on function public.prepare_biometric_handback_for_type(text,text,integer,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.prepare_biometric_handback_for_type(text,text,integer,integer)
  to service_role;

notify pgrst, 'reload schema';
