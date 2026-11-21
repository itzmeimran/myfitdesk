-- 0171: enrollment-ID replacement is a proven device removal followed by a new link.
-- Requires 0138 (scoped removal proof), 0134 (device identities) and 0155 (ungated
-- archived-member removal). A legacy mapping update/unlink can no longer strand a
-- usable face, fingerprint, card, password or date window on a terminal.

-- The gym-wide ID is a legacy/preferred reference, not a mutable device identity.
-- Device IDs are replaced from the device-scoped enrollment panel after the old
-- terminal row has been removed and a complete inventory read proves the result.
create or replace function app.member_biometric_enrollments_immutable_keys()
returns trigger
language plpgsql
set search_path = public, app, pg_temp
as $$
begin
  if new.member_id is distinct from old.member_id
     or new.organization_id is distinct from old.organization_id
     or new.integration_id is distinct from old.integration_id
     or new.essl_enrollment_id is distinct from old.essl_enrollment_id then
    raise exception 'A saved enrollment ID cannot be edited. Remove the old ID from each device, wait for confirmation, then link the replacement.'
      using errcode = '22023';
  end if;
  return new;
end;
$$;

-- Deleting the legacy mapping previously disabled attribution but deliberately left
-- the physical users untouched. Refuse that shortcut while any device can still hold
-- or use the identity. Once every scoped removal is proven, the mapping may be deleted.
create or replace function app.biometric_unlink_device_identities()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
begin
  if exists (
    select 1
      from public.biometric_device_enrollments e
     where e.integration_id = old.integration_id
       and e.member_id = old.member_id
       and (e.enabled or e.is_present)
  ) then
    raise exception 'Remove this member from each device and wait for confirmation before unlinking the saved ID.'
      using errcode = '22023';
  end if;

  update public.biometric_device_commands
     set status = 'cancelled', completed_at = now(), result_detail = 'The member was unlinked.'
   where integration_id = old.integration_id
     and member_id = old.member_id
     and status = 'queued'
     and kind <> 'delete_user';
  return old;
end;
$$;
drop trigger if exists biometric_unlink_device_identities on public.member_biometric_enrollments;
create trigger biometric_unlink_device_identities
  before delete on public.member_biometric_enrollments
  for each row execute function app.biometric_unlink_device_identities();

-- Keep an explicit replacement marker after 0138 turns a verified removal into
-- disabled_reason='removed'. This is the only state the relink RPC may clean up.
create or replace function app.preserve_biometric_replacement_reason()
returns trigger
language plpgsql
set search_path = public, app, pg_temp
as $$
begin
  if old.disabled_reason = 'replacement_requested'
     and new.disabled_reason = 'removed'
     and not new.is_present then
    new.disabled_reason := 'replacement_removed';
  end if;
  return new;
end;
$$;
drop trigger if exists preserve_biometric_replacement_reason on public.biometric_device_enrollments;
create trigger preserve_biometric_replacement_reason
  before update of disabled_reason, is_present on public.biometric_device_enrollments
  for each row execute function app.preserve_biometric_replacement_reason();

create or replace function app.queue_member_identity_replacement_removal(p_enrollment uuid)
returns void
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  r record;
begin
  select e.*, d.push_dialect
    into r
    from public.biometric_device_enrollments e
    join public.biometric_devices d on d.id = e.device_id
   where e.id = p_enrollment
     and e.member_id is not null
     and d.status = 'active'
     and app.smart_access_active(e.organization_id);
  if not found then return; end if;

  -- Stop attribution and new writes immediately. The old physical identity is not
  -- considered removed until 0138's complete after-read proves the exact ID vanished.
  update public.biometric_device_enrollments
     set enabled = false, disabled_reason = 'replacement_requested'
   where id = r.id;
  update public.biometric_device_commands
     set status = 'cancelled', completed_at = now(), result_detail = 'The member requested a replacement device ID.'
   where device_enrollment_id = r.id
     and status = 'queued'
     and kind <> 'delete_user';

  insert into public.biometric_device_commands
    (organization_id, integration_id, device_serial, device_enrollment_id, kind,
     enrollment_id, member_id, command_text, requested_by, expires_at)
  values
    (r.organization_id, r.integration_id, r.device_serial, r.id, 'delete_user',
     r.enrollment_id, r.member_id,
     app.biometric_command_text_for(r.push_dialect, 'delete_user', r.enrollment_id),
     auth.uid(), now() + interval '30 days')
  on conflict do nothing;

end;
$$;

create or replace function public.remove_member_device_enrollment(p_member_id uuid, p_device_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_member public.members%rowtype;
  v_device public.biometric_devices%rowtype;
  v_identity public.biometric_device_enrollments%rowtype;
begin
  select * into v_member from public.members where id = p_member_id and deleted_at is null;
  select * into v_device from public.biometric_devices where id = p_device_id;
  if v_member.id is null or v_device.id is null
     or v_member.organization_id <> v_device.organization_id
     or v_device.status <> 'active'
     or auth.uid() is null
     or not (v_device.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_device.organization_id)
     or not app.smart_access_active(v_device.organization_id)
     or not (v_member.branch_id = any (app.current_user_branch_ids()))
     or (not app.is_owner(v_device.organization_id)
       and not (v_device.branch_id = any (app.current_user_branch_ids()))) then
    raise exception 'You cannot remove this member from this device.' using errcode = '42501';
  end if;
  if v_device.writes_quarantined_at is not null then
    raise exception 'Device updates are paused for review. Contact MyFitDesk support.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('essl-identity:' || v_device.id::text, 0));
  select * into v_identity
    from public.biometric_device_enrollments
   where device_id = v_device.id
     and member_id = v_member.id
     and (enabled or disabled_reason = 'replacement_requested')
   for update;
  if not found then
    raise exception 'This member is not linked to that device.' using errcode = 'P0002';
  end if;
  if v_identity.disabled_reason = 'replacement_requested' then
    return 0;
  end if;

  if v_identity.is_present then
    perform app.queue_member_identity_replacement_removal(v_identity.id);
    return 1;
  end if;

  -- A never-installed reservation has nothing physical to prove or delete.
  update public.biometric_device_enrollments
     set enabled = false, disabled_reason = 'replacement_removed'
   where id = v_identity.id;
  return 0;
end;
$$;

-- Same authorization and ownership rules as 0134, with one addition: a member
-- may receive a different ID on this device only after the old delete_user is
-- succeeded (which means the complete after-read verified it, or the complete
-- before-read already proved it absent). Other devices are never touched.
create or replace function public.link_member_device_enrollment(p_member_id uuid, p_device_id uuid, p_enrollment_id text)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_member public.members%rowtype;
  v_dev public.biometric_devices%rowtype;
  v_id uuid;
  v_existing public.biometric_device_enrollments%rowtype;
begin
  select * into v_member from public.members where id = p_member_id and deleted_at is null;
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if v_member.id is null or v_dev.id is null or v_member.organization_id <> v_dev.organization_id
    or v_dev.status <> 'active' or auth.uid() is null
    or not (v_dev.organization_id = any (app.current_user_org_ids()))
    or not app.is_owner_or_staff(v_dev.organization_id) or not app.smart_access_active(v_dev.organization_id)
    or not (v_member.branch_id = any (app.current_user_branch_ids()))
    or (not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids()))) then
    raise exception 'You cannot link this member to this device.' using errcode = '42501';
  end if;
  if p_enrollment_id is null or p_enrollment_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
    or not exists (
      select 1 from public.biometric_device_users u
       where u.integration_id = v_dev.integration_id
         and u.organization_id = v_dev.organization_id
         and u.device_serial = v_dev.serial
         and u.enrollment_id = p_enrollment_id
    ) then
    raise exception 'That ID has not been read from this device.' using errcode = '22023';
  end if;
  if not app.biometric_inventory_ready(v_dev.id) then
    raise exception 'MyFitDesk needs a complete current user list before linking this ID.' using errcode = '55000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('essl-identity:' || v_dev.id::text, 0));
  if exists (
    select 1 from public.biometric_device_enrollments e
     where e.device_id = v_dev.id and e.member_id = p_member_id
       and e.disabled_reason = 'replacement_requested'
  ) or exists (
    select 1 from app.biometric_removal_checks r
     where r.device_id = v_dev.id and r.status in ('awaiting_result', 'awaiting_read')
  ) then
    raise exception 'The old device ID is still being removed. Wait for the complete device check before linking another ID.'
      using errcode = '22023';
  end if;

  -- Delete only the retired identity whose scoped device removal is proven.
  -- Command rows keep their enrollment_id snapshot; their FK becomes null.
  delete from public.biometric_device_enrollments e
   where e.device_id = v_dev.id
     and e.member_id = p_member_id
     and not e.enabled and not e.is_present
     and e.disabled_reason = 'replacement_removed'
     and (
       e.source = 'allocated' and not exists (
         select 1 from public.biometric_device_commands c
          where c.device_enrollment_id = e.id and c.kind = 'delete_user'
       )
       or exists (
         select 1 from public.biometric_device_commands c
          where c.device_enrollment_id = e.id and c.kind = 'delete_user' and c.status = 'succeeded'
       )
     );

  select * into v_existing
    from public.biometric_device_enrollments
   where device_id = v_dev.id and enrollment_id = p_enrollment_id
   for update;
  if found then
    if v_existing.member_id is distinct from p_member_id then
      raise exception 'That ID belongs to someone else on this device.' using errcode = '23505';
    end if;
    update public.biometric_device_enrollments
       set enabled = true, is_present = true, disabled_reason = null,
           confirmed_at = now(), confirmed_by = auth.uid()
     where id = v_existing.id
     returning id into v_id;
  else
    if exists (
      select 1 from public.biometric_device_enrollments e
       where e.device_id = v_dev.id and e.member_id = p_member_id
    ) then
      raise exception 'The old device ID has not completed its verified removal.' using errcode = '22023';
    end if;
    insert into public.biometric_device_enrollments
      (device_id, device_serial, organization_id, integration_id, enrollment_id,
       member_id, source, is_present, confirmed_by)
    values
      (v_dev.id, v_dev.serial, v_dev.organization_id, v_dev.integration_id,
       p_enrollment_id, p_member_id, 'manual', true, auth.uid())
    returning id into v_id;
  end if;

  if not exists (
    select 1 from public.member_biometric_enrollments
     where member_id = p_member_id and integration_id = v_dev.integration_id
  ) then
    perform public.allocate_biometric_enrollment(p_member_id, p_device_id);
  end if;
  return v_id;
end;
$$;

revoke all on function app.biometric_unlink_device_identities() from public, anon, authenticated, service_role;
revoke all on function app.preserve_biometric_replacement_reason() from public, anon, authenticated, service_role;
revoke all on function app.queue_member_identity_replacement_removal(uuid) from public, anon, authenticated, service_role;
revoke all on function public.remove_member_device_enrollment(uuid, uuid) from public, anon;
grant execute on function public.remove_member_device_enrollment(uuid, uuid) to authenticated;
revoke all on function public.link_member_device_enrollment(uuid, uuid, text) from public, anon;
grant execute on function public.link_member_device_enrollment(uuid, uuid, text) to authenticated;
