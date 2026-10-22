begin;
-- ═══════════════════════════════════════════════════════════════════════
-- 0127 — Smart Access: read a device's users in the background, before anyone presses enroll.
--
-- REQUIRES 0126 (sync_users, users_synced_at).
--
-- The first enrollment on a device had to wait for MyFitDesk to read the device's users
-- (a minute or two) before it could pick a number. This lets the member page ask for that
-- read the moment it opens, so by the time someone presses enroll it is already done, and
-- keeps the read from going stale (a read older than 12 hours is refreshed).
--
-- prepare_device_for_enrollment(device): for the owner or staff of the device's branch. Queues
-- one sync_users command unless the device was read in the last 12 hours or a read is already
-- waiting. Returns true when it queued one. Everything else is unchanged: allocation still
-- needs the device to have been read at least once.

create or replace function public.prepare_device_for_enrollment(p_device_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_dev public.biometric_devices%rowtype;
begin
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    return false;
  end if;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_dev.organization_id)
     or not app.smart_access_active(v_dev.organization_id) then
    return false;
  end if;
  -- Staff reach only the devices of their own branches.
  if not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids())) then
    return false;
  end if;
  if v_dev.users_synced_at is not null and v_dev.users_synced_at > now() - interval '12 hours' then
    return false;
  end if;
  if exists (
    select 1 from public.biometric_device_commands c
     where c.integration_id = v_dev.integration_id and c.device_serial = v_dev.serial
       and c.kind = 'sync_users' and c.status in ('queued', 'sent')) then
    return false;
  end if;

  insert into public.biometric_device_commands
    (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
  values (v_dev.organization_id, v_dev.integration_id, v_dev.serial, 'sync_users', null, null,
          app.biometric_command_text('sync_users', null), auth.uid());
  return true;
exception when unique_violation then
  return false;
end;
$$;

-- Both revokes (PUBLIC and the explicit anon/authenticated default grants).
revoke execute on function public.prepare_device_for_enrollment(uuid) from public, anon;
grant execute on function public.prepare_device_for_enrollment(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
