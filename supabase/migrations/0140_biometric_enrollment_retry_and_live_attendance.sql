-- Smart Access: an owner-visible, bounded enrollment retry and live attendance.
-- Requires 0139. Applied only after the owner approves the dev rollout.

create or replace function public.retry_stale_biometric_enrollment(
  p_kind text,
  p_device_id uuid,
  p_member_id uuid,
  p_finger_id integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_identity public.biometric_device_enrollments%rowtype;
  v_command public.biometric_device_commands%rowtype;
begin
  if p_kind not in ('enroll_face', 'enroll_fingerprint') then
    raise exception 'Only a face or fingerprint scan can be retried.' using errcode = '22023';
  end if;
  select * into v_dev from public.biometric_devices where id = p_device_id and status = 'active';
  if not found or v_dev.writes_quarantined_at is not null then
    raise exception 'Device updates are paused or this device is unavailable.' using errcode = '22023';
  end if;
  if auth.uid() is null or not (v_dev.organization_id = any (app.current_user_org_ids()))
    or not app.is_owner_or_staff(v_dev.organization_id) or not app.smart_access_active(v_dev.organization_id)
    or (not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids()))) then
    raise exception 'You cannot retry enrollments on this device.' using errcode = '42501';
  end if;
  select * into v_member from public.members where id = p_member_id and organization_id = v_dev.organization_id and deleted_at is null;
  if not found or not (v_member.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot retry this member.' using errcode = '42501';
  end if;
  select * into v_identity from public.biometric_device_enrollments
    where device_id = p_device_id and member_id = p_member_id and enabled = true;
  if not found then
    raise exception 'This member is not linked to the device.' using errcode = 'P0002';
  end if;

  -- Serialize with the device's claim. A live scan, including its hand-back, is never interrupted.
  perform pg_advisory_xact_lock(hashtextextended('essl-claim:' || v_dev.serial, 0));
  select * into v_command from public.biometric_device_commands
    where device_enrollment_id = v_identity.id and device_serial = v_dev.serial
      and member_id = p_member_id and kind = p_kind and status = 'sent'
    order by sent_at desc limit 1 for update;
  if not found or greatest(v_command.sent_at, v_command.capture_completed_at, v_command.handback_authorized_at)
       >= clock_timestamp() - interval '2 minutes' then
    raise exception 'That scan is still waiting for the device.' using errcode = '23505';
  end if;
  update public.biometric_device_commands
    set status = 'failed', completed_at = clock_timestamp(),
        result_detail = 'The device did not finish the scan within two minutes. Retried by the user.'
    where id = v_command.id and status = 'sent';
  perform app.biometric_set_device_credential(p_device_id, v_identity.enrollment_id,
    app.biometric_credential_of(p_kind), 'failed');
  return public.queue_biometric_command(p_kind, p_device_id, p_member_id, p_finger_id);
end;
$$;

revoke all on function public.retry_stale_biometric_enrollment(text, uuid, uuid, integer) from public, anon;
grant execute on function public.retry_stale_biometric_enrollment(text, uuid, uuid, integer) to authenticated;

-- RLS on member_attendance_events already restricts each event to visible members.
-- One insert notification refreshes the open member calendar, with a slow fallback when offline.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public'
                       and tablename = 'member_attendance_events') then
    alter publication supabase_realtime add table public.member_attendance_events;
  end if;
end;
$$;
