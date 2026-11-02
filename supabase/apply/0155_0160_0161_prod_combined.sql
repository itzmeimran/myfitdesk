-- PROD delivery: migrations 0155, 0160 and 0161 in ONE transaction, in order.
-- Prod already has 0121-0154 and 0157-0159 (checked read-only 2026-11-02): this is everything the staff door-access
-- feature still needs. 0155 lets removals dispatch without a per-firmware approval; 0160 removes a disabled team
-- member from the door; 0161 enrols a team member's face and fingerprint. Safe to re-run (create or replace).
-- Prod has no team member with a device ID yet, so nothing existing changes behaviour when this lands.
-- Afterwards run supabase/apply/0160_verify.sql and supabase/apply/0161_verify.sql.
begin;

-- ===== 0155_archive_removal_for_all_devices =====
-- 0155: a gym can always remove its archived members from its own devices. Requires 0138.
-- Owner decision 2026-10-29: removal is the gym's right, so it no longer waits for a per-device,
-- per-firmware acceptance. What stays: the device must be active and not quarantined, a removal
-- targets one scoped ID, and a complete before/after user read must prove only that ID went
-- (otherwise the device is quarantined for review, see app.finish_biometric_inventory_read).
create or replace function app.biometric_removal_supported(p_device uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
 select exists(select 1 from public.biometric_devices where id=p_device and status='active' and writes_quarantined_at is null);
$$;
revoke all on function app.biometric_removal_supported(uuid) from public,anon,authenticated,service_role;

-- ===== 0160_staff_door_access_removal =====
-- 0160: remove a team member's door access when they are disabled, and let them be deleted.
-- Requires 0134 (device identities), 0138 (guarded removal) and 0155. Owner decisions 2026-11-02:
-- disabling a team member queues the guarded device removal at once; re-enabling never restores door
-- access silently (the owner enables it again); a person still on a device cannot be deleted until the
-- device confirms the removal.
--
-- Why this is more than a button: the command queue was member-only. A delete command for a staff
-- identity has member_id null, and the cleanup inside claim_next_biometric_command cancelled every
-- command whose holder was not a non-deleted member ("The device identity is no longer authorized").
-- The insert guard on biometric_device_commands had the same member-only rule. Both functions are
-- copied below from the live dev definition (2026-11-02); the only edits are the marked holder-aware
-- conditions and one extra catch-up call. Member behaviour is unchanged.

-- Queue the guarded removal of one staff identity. Same commands the member archive path sends:
-- delete_user, plus delete_authorization in AC Push mode. The partial unique index on outstanding
-- commands makes a repeat harmless.
create or replace function app.queue_staff_identity_removal(p_enrollment uuid)
returns void language plpgsql security definer set search_path=public,app,pg_temp as $$
declare r record;
begin
  select e.*,d.push_dialect into r
    from public.biometric_device_enrollments e join public.biometric_devices d on d.id=e.device_id
   where e.id=p_enrollment and e.staff_membership_id is not null and e.is_present and d.status='active'
     and app.smart_access_active(e.organization_id);
  if not found then return; end if;
  -- Stop counting this person's punches now; the face stays on the device until the delete is proven.
  update public.biometric_device_enrollments set enabled=false,disabled_reason='access_disabled'
    where id=r.id and enabled;
  insert into public.biometric_device_commands
    (organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at)
  values(r.organization_id,r.integration_id,r.device_serial,r.id,'delete_user',r.enrollment_id,null,
    app.biometric_command_text_for(r.push_dialect,'delete_user',r.enrollment_id),auth.uid(),now()+interval '30 days')
  on conflict do nothing;
  if r.push_dialect='acc' then
    insert into public.biometric_device_commands
      (organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at)
    values(r.organization_id,r.integration_id,r.device_serial,r.id,'delete_authorization',r.enrollment_id,null,
      app.biometric_command_text_for('acc','delete_authorization',r.enrollment_id),auth.uid(),now()+interval '30 days')
    on conflict do nothing;
  end if;
end $$;

-- Disabling a team member: take every identity of theirs out of service and queue the removals.
-- It never blocks the disable itself; claim_next_biometric_command retries anything missed.
create or replace function app.biometric_staff_access_sync()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_id uuid;
begin
  begin
    if new.access_status='disabled' and old.access_status is distinct from 'disabled' then
      update public.biometric_device_enrollments set enabled=false,disabled_reason='access_disabled'
        where staff_membership_id=new.id and organization_id=new.organization_id and enabled;
      for v_id in select id from public.biometric_device_enrollments
        where staff_membership_id=new.id and organization_id=new.organization_id and is_present
      loop
        perform app.queue_staff_identity_removal(v_id);
      end loop;
    end if;
  exception when others then
    raise warning 'biometric_staff_access_sync could not queue the device removal: %',sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists biometric_staff_access_sync on public.staff_memberships;
create trigger biometric_staff_access_sync after update of access_status on public.staff_memberships
  for each row execute function app.biometric_staff_access_sync();

-- Catch-up for a device that was offline, quarantined or not yet read when the person was disabled.
-- Same bounds as app.queue_archived_device_removals: not while one is outstanding or just failed,
-- and not more than 5 failures a day.
create or replace function app.queue_disabled_staff_device_removals(p_device uuid)
returns void language plpgsql security definer set search_path=public,app,pg_temp as $$
declare r record;
begin
  for r in select e.id from public.biometric_device_enrollments e
     join public.biometric_devices d on d.id=e.device_id
     join public.staff_memberships s on s.id=e.staff_membership_id and s.organization_id=e.organization_id
    where d.id=p_device and d.status='active' and s.access_status='disabled' and e.is_present
      and app.smart_access_active(e.organization_id)
      and not exists(select 1 from public.biometric_device_commands c where c.device_enrollment_id=e.id and c.kind='delete_user'
        and (c.status in('queued','sent') or (c.status in('failed','expired') and c.completed_at>now()-interval '5 minutes')))
      and (select count(*) from public.biometric_device_commands c where c.device_enrollment_id=e.id and c.kind='delete_user'
        and c.status in('failed','expired') and c.completed_at>now()-interval '1 day')<5
    order by e.id limit 100
  loop
    perform app.queue_staff_identity_removal(r.id);
  end loop;
end $$;

-- Deleting a team member. A person still on an active door device must be removed from it first;
-- otherwise their face would keep opening the door with nobody left to take it off. Once the device
-- has confirmed (or the gym or device is out of service) their identity rows are cleared so the
-- restrict reference from the identity ledger no longer blocks the delete. A gym purge
-- (public.purge_gym_database sets app.gym_purge_id for its own organization) deletes everything and
-- is not blocked, the same exemption the audit triggers use.
create or replace function app.biometric_staff_removal_guard()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  if current_setting('app.gym_purge_id', true) is distinct from old.organization_id::text
     and exists(select 1 from public.organizations o where o.id=old.organization_id)
     and app.smart_access_active(old.organization_id)
     and exists(select 1 from public.biometric_device_enrollments e join public.biometric_devices d on d.id=e.device_id
       where e.staff_membership_id=old.id and e.is_present and d.status='active') then
    raise exception 'This person is still registered on a door device. Disable them first, then remove them once the device confirms.'
      using errcode='23503';
  end if;
  delete from public.biometric_device_enrollments where staff_membership_id=old.id;
  return old;
end $$;
drop trigger if exists biometric_staff_removal_guard on public.staff_memberships;
create trigger biometric_staff_removal_guard before delete on public.staff_memberships
  for each row execute function app.biometric_staff_removal_guard();

-- The insert guard on the command table. It only accepted an identity held by the command's member, so
-- a staff delete was refused at insert (and the sync trigger above would have swallowed that as a
-- warning, leaving the door open). Copied from the live definition; the only edit is the marked
-- holder condition, which admits a team member's identity for the two removal kinds and nothing else.
create or replace function app.biometric_command_identity_guard()
returns trigger language plpgsql security definer set search_path to 'public', 'app', 'pg_temp' as $function$
declare v_identity public.biometric_device_enrollments%rowtype; w record; v_name text;
begin
  if new.kind in ('info', 'sync_users') then return new; end if;
  select e.* into v_identity from public.biometric_device_enrollments e
    join public.biometric_devices d on d.id = e.device_id and d.serial = new.device_serial
   where e.organization_id = new.organization_id and e.integration_id = new.integration_id
     and e.enrollment_id = new.enrollment_id
     -- 0160: the holder is the command's member, or a team member for a removal.
     and ((e.member_id is not null and e.member_id = new.member_id)
       or (e.staff_membership_id is not null and new.member_id is null
         and new.kind in ('delete_user', 'delete_authorization')))
     and (e.enabled or new.kind in ('delete_user', 'delete_authorization'))
     and d.status = 'active';
  if not found or (new.device_enrollment_id is not null and new.device_enrollment_id <> v_identity.id) then
    raise exception 'Confirm this member''s ID on this device before sending a command.' using errcode = '22023';
  end if;
  new.device_enrollment_id := v_identity.id;
  if app.biometric_inventory_ready(v_identity.device_id) then
    select r.completed_at, r.command_id into new.inventory_verified_at, new.inventory_read_command_id
      from app.biometric_inventory_reads r where r.device_id = v_identity.device_id;
  end if;
  if new.kind in ('upsert_user', 'set_validity') then
    if new.kind = 'upsert_user' and v_identity.is_present then
      raise exception 'This user already exists. Update access without replacing their saved details.' using errcode = '22023';
    end if;
    select * into w from app.member_door_window(new.member_id);
    v_name := case when new.kind = 'set_validity' then app.biometric_member_device_name(v_identity.device_id, new.member_id) end;
    update public.biometric_device_enrollments set desired_valid_from = w.start_date, desired_valid_until = w.end_date,
      desired_validity_revision = desired_validity_revision + case
        when desired_valid_from is distinct from w.start_date or desired_valid_until is distinct from w.end_date or desired_validity_revision = 0 then 1
        when v_name is not null and desired_name is distinct from v_name then 1
        else 0 end,
      desired_name = coalesce(v_name, desired_name),
      validity_evaluated_at = clock_timestamp() where id = v_identity.id returning * into v_identity;
    new.validity_start_date := w.start_date; new.validity_end_date := w.end_date; new.validity_revision := v_identity.desired_validity_revision;
    if new.kind = 'set_validity' then
      new.device_name := v_name;
      new.command_text := app.biometric_validity_text(new.enrollment_id, w.start_date, w.end_date, v_name);
    end if;
  end if;
  return new;
end $function$;

-- The dispatcher. Copied from the live definition; the two edits are marked "0160".
create or replace function public.claim_next_biometric_command(p_serial text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'app', 'pg_temp'
as $function$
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
  -- 0160: a disabled team member's identity is removed the same way an archived member's is.
  perform app.queue_disabled_staff_device_removals(v_dev.id);

  -- A device unlink, a disabled/unlinked identity, or an archived member cannot leave stale writes.
  -- 0160: the holder is a member, or a team member (staff identities only ever carry removals).
  update public.biometric_device_commands c set status='cancelled',completed_at=now(),
    result_detail='The device identity is no longer authorized.'
    where c.device_serial=v_serial and c.organization_id=v_dev.organization_id and c.status in ('queued','sent')
      and c.kind not in ('info','sync_users') and not exists(
        select 1 from public.biometric_device_enrollments e
        where e.id=c.device_enrollment_id and e.device_id=v_dev.id and e.integration_id=c.integration_id
          and e.enrollment_id=c.enrollment_id
          and ((e.member_id is not null and e.member_id=c.member_id
              and exists(select 1 from public.members m where m.id=e.member_id and m.organization_id=e.organization_id
                and (m.deleted_at is null or c.kind in ('delete_user','delete_authorization')))
              and (e.enabled or c.kind in ('delete_user','delete_authorization')))
            or (e.staff_membership_id is not null and c.member_id is null
              and c.kind in ('delete_user','delete_authorization')
              and exists(select 1 from public.staff_memberships s where s.id=e.staff_membership_id and s.organization_id=e.organization_id))));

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
     and (kind<>'set_validity' or app.biometric_validity_supported(v_dev.id) or app.biometric_validity_trial_allowed(id))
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
$function$;

-- Both revokes on the new private helpers (revoke from public alone is not enough on Supabase).
do $permissions$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='app' and p.proname in('queue_staff_identity_removal','biometric_staff_access_sync',
   'queue_disabled_staff_device_removals','biometric_staff_removal_guard')
 loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature); end loop;
end $permissions$;

-- ===== 0161_staff_door_enrollment =====
-- 0161: enrol a team member's face or fingerprint on the door device. Requires 0160 (and so 0134, 0138, 0155).
-- Owner decisions 2026-11-02: owner-only; every active device of the person's branch by default (an owner,
-- who has no branch, sees every active device of the gym); face and fingerprint only; no expiry, so a team
-- member is never sent a date window (set_validity stays member-only and the reconcile/backfill functions
-- already join members, so they skip staff).
--
-- 0160 made the removal half of the queue holder-aware. This does the same for the rest, by changing the
-- smallest possible thing in each function: wherever a function required a *member* to hold the device ID,
-- it now accepts either a member (exactly as before) or a team member, through one helper,
-- app.biometric_holder_active. The member branch of every condition is unchanged. Each replaced function is
-- copied from the live dev definition (2026-11-02); edits are marked "0161".

-- A member who is not archived, or a team member who is not disabled.
create or replace function app.biometric_holder_active(p_member uuid, p_staff uuid, p_org uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
  select case
    when p_member is not null then exists(select 1 from public.members m
      where m.id=p_member and m.organization_id=p_org and m.deleted_at is null)
    when p_staff is not null then exists(select 1 from public.staff_memberships s
      where s.id=p_staff and s.organization_id=p_org and s.access_status<>'disabled')
    else false end;
$$;

-- Team members are never part of the combined new-member reply, whatever the device has verified.
create or replace function app.biometric_batch_allowed(p_device uuid, p_member uuid)
returns boolean language sql stable security definer set search_path to 'public','app','pg_temp' as $function$
  select p_member is not null and exists(select 1 from public.biometric_devices d
    where d.id = p_device and d.status = 'active' and d.push_dialect = 'acc' and d.writes_quarantined_at is null
      and nullif(d.firmware, '') is not null
      and ((d.batch_commands_verified_at is not null and d.batch_commands_firmware = d.firmware)
        or exists(select 1 from app.biometric_batch_trials t where t.device_id = d.id and t.member_id = p_member
          and t.firmware = d.firmware and t.outcome is null and t.expires_at > clock_timestamp())));
$function$;

-- The team-member twin of app.biometric_existing_credential_target_ready: a person already on this device,
-- read recently and complete, can have a face or fingerprint added without re-reading the whole device.
create or replace function app.biometric_existing_staff_credential_target_ready(p_device uuid, p_staff uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
  select exists (
    select 1 from public.biometric_devices d
    join public.biometric_device_enrollments e on e.device_id=d.id
    join public.biometric_device_users u on u.device_serial=d.serial
      and u.integration_id=d.integration_id and u.enrollment_id=e.enrollment_id
    join app.biometric_inventory_reads r on r.device_id=d.id
    where d.id=p_device and d.status='active' and d.writes_quarantined_at is null
      and e.staff_membership_id=p_staff and e.organization_id=d.organization_id
      and e.integration_id=d.integration_id and e.enabled and e.is_present
      and e.source='allocated' and r.status='complete'
      and r.completed_at=d.users_synced_at
      and r.completed_at>=now()-interval '24 hours'
      and u.confirmed_at>=r.completed_at-interval '1 minute'
      and not exists(select 1 from public.biometric_device_commands c
        where c.device_enrollment_id=e.id and c.kind in ('delete_user','delete_authorization')
          and c.status in ('queued','sent'))
      and not exists(select 1 from app.biometric_removal_checks c
        where c.device_id=d.id and c.status in ('awaiting_result','awaiting_read'))
  );
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Queue a team member's enrolment on one device. Owner only. Mirrors public.queue_biometric_command: the
-- person's ID on this device is theirs alone, a user MyFitDesk creates is created first, and a door
-- permission follows in door-control mode. Their ID is "T" and four digits, which cannot be mistaken for
-- a member's code; a person keeps the same ID on a second device when it is free there.
create or replace function public.queue_staff_biometric_command(
  p_kind text, p_device_id uuid, p_staff_membership_id uuid, p_finger_id integer default 0)
returns uuid language plpgsql security definer set search_path to 'public','app','pg_temp' as $function$
declare
  v_dev public.biometric_devices%rowtype;
  v_staff public.staff_memberships%rowtype;
  v_ledger public.biometric_device_enrollments%rowtype;
  v_serial text;
  v_enrollment text;
  v_pref text;
  v_name text;
  v_text text;
  v_id uuid;
  v_credential text := app.biometric_credential_of(p_kind);
begin
  if p_kind not in ('upsert_user','enroll_face','enroll_fingerprint') then
    raise exception 'Unsupported command' using errcode = '22023';
  end if;
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  v_serial := v_dev.serial;
  if v_dev.writes_quarantined_at is not null then
    raise exception 'Device updates are paused for review. Contact MyFitDesk support.' using errcode='22023';
  end if;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner(v_dev.organization_id) then
    raise exception 'Only an owner can enrol a team member on a door device.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;

  select * into v_staff from public.staff_memberships
    where id = p_staff_membership_id and organization_id = v_dev.organization_id;
  if not found then
    raise exception 'Team member not found.' using errcode = 'P0002';
  end if;
  if v_staff.access_status = 'disabled' then
    raise exception 'This person''s access is disabled. Reactivate them before enrolling.' using errcode = '22023';
  end if;
  if v_staff.branch_id is not null and v_staff.branch_id <> v_dev.branch_id then
    raise exception 'This person works at a different branch than this device.' using errcode = '42501';
  end if;

  if not app.biometric_inventory_ready(v_dev.id)
     and not (p_kind in ('enroll_face','enroll_fingerprint')
       and app.biometric_existing_staff_credential_target_ready(v_dev.id, p_staff_membership_id)) then
    raise exception 'MyFitDesk is reading the complete user list on this device. Try again in a minute.' using errcode='55000';
  end if;

  v_name := coalesce(nullif(btrim(concat_ws(' ', v_staff.first_name, v_staff.last_name)), ''), 'Team member');

  perform pg_advisory_xact_lock(hashtextextended('essl-identity:'||v_dev.id::text,0));
  select * into v_ledger from public.biometric_device_enrollments
    where device_id=v_dev.id and staff_membership_id=p_staff_membership_id for update;
  if found then
    if exists(select 1 from public.biometric_device_commands c where c.device_enrollment_id=v_ledger.id
        and c.kind in('delete_user','delete_authorization') and c.status in('queued','sent'))
       or exists(select 1 from app.biometric_removal_checks where device_id=v_dev.id and status in('awaiting_result','awaiting_read')) then
      raise exception 'Device removal is still finishing. Wait for confirmation before enrolling again.' using errcode='22023';
    end if;
    if not v_ledger.is_present and v_ledger.disabled_reason in('removed','missing','access_disabled')
       and not exists(select 1 from public.biometric_device_users where device_serial=v_serial
         and integration_id=v_dev.integration_id and enrollment_id=v_ledger.enrollment_id) then
      update public.biometric_device_enrollments set enabled=true,source='allocated',disabled_reason=null,
        validity_confirmed_at=null,confirmed_validity_revision=0 where id=v_ledger.id returning * into v_ledger;
    end if;
    if not v_ledger.enabled then
      raise exception 'Enable door access for this person again before enrolling.' using errcode='22023';
    end if;
    v_enrollment := v_ledger.enrollment_id;
  else
    if v_dev.users_synced_at is null or v_dev.users_synced_at<now()-interval '12 hours'
       or exists(select 1 from public.biometric_device_commands c where c.integration_id=v_dev.integration_id
         and c.device_serial=v_serial and c.kind='sync_users' and c.status in ('queued','sent')) then
      raise exception 'MyFitDesk is reading the users on this device. Try again in a minute.' using errcode='55000';
    end if;
    -- The same ID as on another device of this gym when it is free here, otherwise the next free T-number.
    select e.enrollment_id into v_pref from public.biometric_device_enrollments e
      where e.integration_id=v_dev.integration_id and e.staff_membership_id=p_staff_membership_id
        and e.source='allocated' and e.enrollment_id ~ '^T[0-9]{4}$' order by e.created_at limit 1;
    if v_pref is not null and not exists(select 1 from public.biometric_device_users u
         where u.integration_id=v_dev.integration_id and u.device_serial=v_serial and u.enrollment_id=v_pref)
       and not exists(select 1 from public.biometric_device_enrollments e
         where e.device_id=v_dev.id and e.enrollment_id=v_pref) then
      v_enrollment := v_pref;
    else
      select 'T'||lpad(n::text,4,'0') into v_enrollment from generate_series(1,9999) n
        where not exists(select 1 from public.biometric_device_users u
            where u.integration_id=v_dev.integration_id and u.device_serial=v_serial and u.enrollment_id='T'||lpad(n::text,4,'0'))
          and not exists(select 1 from public.biometric_device_enrollments e
            where e.device_id=v_dev.id and e.enrollment_id='T'||lpad(n::text,4,'0'))
        order by n limit 1;
      if v_enrollment is null then raise exception 'No free device IDs are left.' using errcode='53400'; end if;
    end if;
    insert into public.biometric_device_enrollments
      (device_id,device_serial,organization_id,integration_id,enrollment_id,staff_membership_id,source,confirmed_by)
      values(v_dev.id,v_serial,v_dev.organization_id,v_dev.integration_id,v_enrollment,p_staff_membership_id,'allocated',auth.uid())
      returning * into v_ledger;
  end if;

  -- No dates: a team member's door access has no expiry. (0 = none on the device.)
  if p_kind = 'upsert_user' and v_ledger.source <> 'allocated' then
    raise exception 'That ID already exists on the device, so MyFitDesk will not overwrite its details.' using errcode = '22023';
  end if;
  if p_kind = 'upsert_user' then
    v_text := case when v_dev.push_dialect='acc'
      then app.biometric_user_row_text(v_enrollment, v_name, null, null)
      else app.biometric_command_text_for(v_dev.push_dialect,'upsert_user',v_enrollment,v_name) end;
  else
    v_text := app.biometric_command_text_for(v_dev.push_dialect, p_kind, v_enrollment, v_name, p_finger_id);
  end if;

  if p_kind in ('enroll_face','enroll_fingerprint') and v_ledger.source = 'allocated' and not v_ledger.is_present
     and not exists(select 1 from public.biometric_device_commands c
       where c.integration_id=v_dev.integration_id and c.device_serial=v_serial
         and c.kind='upsert_user' and c.enrollment_id=v_enrollment and c.status in ('queued','sent')) then
    insert into public.biometric_device_commands
      (organization_id,integration_id,device_serial,kind,enrollment_id,member_id,command_text,requested_by)
    values(v_dev.organization_id,v_dev.integration_id,v_serial,'upsert_user',v_enrollment,null,
      case when v_dev.push_dialect='acc' then app.biometric_user_row_text(v_enrollment, v_name, null, null)
           else app.biometric_command_text_for(v_dev.push_dialect,'upsert_user',v_enrollment,v_name) end,
      auth.uid());
    if v_dev.push_dialect = 'acc' then
      begin
        insert into public.biometric_device_commands
          (organization_id,integration_id,device_serial,kind,enrollment_id,member_id,command_text,requested_by)
        values(v_dev.organization_id,v_dev.integration_id,v_serial,'authorize_user',v_enrollment,null,
          app.biometric_command_text_for('acc','authorize_user',v_enrollment),auth.uid());
      exception when unique_violation then null; end;
    end if;
  end if;

  begin
    insert into public.biometric_device_commands
      (organization_id,integration_id,device_serial,kind,enrollment_id,member_id,command_text,requested_by)
    values(v_dev.organization_id,v_dev.integration_id,v_serial,p_kind,v_enrollment,null,v_text,auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'That is already waiting for the device.' using errcode = '23505';
  end;

  if p_kind = 'upsert_user' and v_dev.push_dialect = 'acc' then
    begin
      insert into public.biometric_device_commands
        (organization_id,integration_id,device_serial,kind,enrollment_id,member_id,command_text,requested_by)
      values(v_dev.organization_id,v_dev.integration_id,v_serial,'authorize_user',v_enrollment,null,
        app.biometric_command_text_for('acc','authorize_user',v_enrollment),auth.uid());
    exception when unique_violation then null; end;
  end if;

  if v_credential is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_enrollment, v_credential, 'pending');
  end if;
  return v_id;
end $function$;

-- The devices a team member can be enrolled on, with what each one holds. Owner only.
create or replace function public.list_staff_devices(p_staff_membership_id uuid)
returns table(device_id uuid, label text, branch_name text, online boolean, enrollment_id text,
  enabled boolean, is_present boolean, face_status text, fingerprint_status text, removal_pending boolean)
language plpgsql stable security definer set search_path to 'public','app','pg_temp' as $function$
declare
  v_staff public.staff_memberships%rowtype;
begin
  select * into v_staff from public.staff_memberships where id = p_staff_membership_id;
  if not found then return; end if;
  if auth.uid() is null
     or not (v_staff.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner(v_staff.organization_id)
     or not app.smart_access_active(v_staff.organization_id) then
    return;
  end if;
  return query
  select d.id,
         coalesce(d.label, 'Device ' || right(d.serial, 4)),
         b.name,
         coalesce(d.last_seen_at > now() - interval '3 minutes' and d.offline_reported_at is null, false),
         e.enrollment_id, e.enabled, e.is_present,
         coalesce(e.face_status,'none'), coalesce(e.fingerprint_status,'none'),
         exists(select 1 from public.biometric_device_commands c where c.device_enrollment_id = e.id
           and c.kind in ('delete_user','delete_authorization') and c.status in ('queued','sent'))
    from public.biometric_devices d
    join public.branches b on b.id = d.branch_id
    left join public.biometric_device_enrollments e
      on e.device_id = d.id and e.staff_membership_id = v_staff.id
   where d.organization_id = v_staff.organization_id
     and d.status = 'active'
     and (v_staff.branch_id is null or d.branch_id = v_staff.branch_id)
   order by d.created_at;
end $function$;

-- Take a team member off one device (or every device) without disabling them: the guarded removal from 0160.
create or replace function public.remove_staff_door_access(p_staff_membership_id uuid, p_device_id uuid default null)
returns integer language plpgsql security definer set search_path to 'public','app','pg_temp' as $function$
declare
  v_staff public.staff_memberships%rowtype;
  v_row record;
  v_n integer := 0;
begin
  select * into v_staff from public.staff_memberships where id = p_staff_membership_id;
  if not found then raise exception 'Team member not found.' using errcode = 'P0002'; end if;
  if auth.uid() is null
     or not (v_staff.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner(v_staff.organization_id) then
    raise exception 'Only an owner can change door access.' using errcode = '42501';
  end if;
  for v_row in select e.id, e.is_present from public.biometric_device_enrollments e
      where e.staff_membership_id = v_staff.id and e.organization_id = v_staff.organization_id
        and (p_device_id is null or e.device_id = p_device_id) and e.enabled
  loop
    if v_row.is_present then
      perform app.queue_staff_identity_removal(v_row.id);
      v_n := v_n + 1;
    else
      -- Nothing on the device to remove: just stop the identity being used.
      update public.biometric_device_enrollments set enabled=false, disabled_reason='access_disabled' where id = v_row.id;
    end if;
  end loop;
  return v_n;
end $function$;

-- ---------------------------------------------------------------------------------------------------------
-- The insert guard on the command table. Admits a team member's identity for the commands a staff
-- enrolment needs (never set_validity), skips the date window for them, and keeps a disabled person out.
create or replace function app.biometric_command_identity_guard()
returns trigger language plpgsql security definer set search_path to 'public', 'app', 'pg_temp' as $function$
declare v_identity public.biometric_device_enrollments%rowtype; w record; v_name text;
begin
  if new.kind in ('info', 'sync_users') then return new; end if;
  select e.* into v_identity from public.biometric_device_enrollments e
    join public.biometric_devices d on d.id = e.device_id and d.serial = new.device_serial
   where e.organization_id = new.organization_id and e.integration_id = new.integration_id
     and e.enrollment_id = new.enrollment_id
     -- 0161: the holder is the command's member, or a team member for the commands a staff enrolment needs.
     and ((e.member_id is not null and e.member_id = new.member_id)
       or (e.staff_membership_id is not null and new.member_id is null
         and (new.kind in ('delete_user', 'delete_authorization')
           or (new.kind in ('upsert_user', 'authorize_user', 'enroll_face', 'enroll_fingerprint')
             and app.biometric_holder_active(null, e.staff_membership_id, e.organization_id)))))
     and (e.enabled or new.kind in ('delete_user', 'delete_authorization'))
     and d.status = 'active';
  if not found or (new.device_enrollment_id is not null and new.device_enrollment_id <> v_identity.id) then
    raise exception 'Confirm this member''s ID on this device before sending a command.' using errcode = '22023';
  end if;
  new.device_enrollment_id := v_identity.id;
  if app.biometric_inventory_ready(v_identity.device_id) then
    select r.completed_at, r.command_id into new.inventory_verified_at, new.inventory_read_command_id
      from app.biometric_inventory_reads r where r.device_id = v_identity.device_id;
  end if;
  if new.kind = 'upsert_user' and v_identity.is_present then
    raise exception 'This user already exists. Update access without replacing their saved details.' using errcode = '22023';
  end if;
  -- 0161: the date window is a member's membership; a team member has none.
  if new.kind in ('upsert_user', 'set_validity') and new.member_id is not null then
    select * into w from app.member_door_window(new.member_id);
    v_name := case when new.kind = 'set_validity' then app.biometric_member_device_name(v_identity.device_id, new.member_id) end;
    update public.biometric_device_enrollments set desired_valid_from = w.start_date, desired_valid_until = w.end_date,
      desired_validity_revision = desired_validity_revision + case
        when desired_valid_from is distinct from w.start_date or desired_valid_until is distinct from w.end_date or desired_validity_revision = 0 then 1
        when v_name is not null and desired_name is distinct from v_name then 1
        else 0 end,
      desired_name = coalesce(v_name, desired_name),
      validity_evaluated_at = clock_timestamp() where id = v_identity.id returning * into v_identity;
    new.validity_start_date := w.start_date; new.validity_end_date := w.end_date; new.validity_revision := v_identity.desired_validity_revision;
    if new.kind = 'set_validity' then
      new.device_name := v_name;
      new.command_text := app.biometric_validity_text(new.enrollment_id, w.start_date, w.end_date, v_name);
    end if;
  end if;
  return new;
end $function$;

-- The dispatcher. Copied from the 0160 definition; the two edits are marked "0161".
create or replace function public.claim_next_biometric_command(p_serial text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'app', 'pg_temp'
as $function$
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
  perform app.queue_disabled_staff_device_removals(v_dev.id);

  -- A device unlink, a disabled/unlinked identity, or an archived member cannot leave stale writes.
  -- 0161: a team member's identity also carries the commands of a staff enrolment, while enabled and not disabled.
  update public.biometric_device_commands c set status='cancelled',completed_at=now(),
    result_detail='The device identity is no longer authorized.'
    where c.device_serial=v_serial and c.organization_id=v_dev.organization_id and c.status in ('queued','sent')
      and c.kind not in ('info','sync_users') and not exists(
        select 1 from public.biometric_device_enrollments e
        where e.id=c.device_enrollment_id and e.device_id=v_dev.id and e.integration_id=c.integration_id
          and e.enrollment_id=c.enrollment_id
          and ((e.member_id is not null and e.member_id=c.member_id
              and exists(select 1 from public.members m where m.id=e.member_id and m.organization_id=e.organization_id
                and (m.deleted_at is null or c.kind in ('delete_user','delete_authorization')))
              and (e.enabled or c.kind in ('delete_user','delete_authorization')))
            or (e.staff_membership_id is not null and c.member_id is null
              and exists(select 1 from public.staff_memberships s where s.id=e.staff_membership_id and s.organization_id=e.organization_id)
              and (c.kind in ('delete_user','delete_authorization')
                or (c.kind in ('upsert_user','authorize_user','enroll_face','enroll_fingerprint')
                  and e.enabled and app.biometric_holder_active(null,e.staff_membership_id,e.organization_id))))));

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
     and (kind<>'set_validity' or app.biometric_validity_supported(v_dev.id) or app.biometric_validity_trial_allowed(id))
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
  -- 0161: only a member has a window to recompute.
  if v_cmd.kind in ('upsert_user','set_validity') and v_dev.push_dialect='acc' and v_cmd.member_id is not null then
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
$function$;

-- ---------------------------------------------------------------------------------------------------------
-- Face and fingerprint hand-back. Each of these four joined members; they now ask whether the holder is
-- active, which is the same test for a member (not archived) and a sensible one for a team member (not disabled).
create or replace function public.authorize_biometric_handback(p_serial text, p_pin text)
returns uuid language plpgsql security definer set search_path to 'public', 'app', 'pg_temp' as $function$
declare
  v_id uuid;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_pin is null or p_pin !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then return null; end if;
  -- Capture may be posted just before or just after its command result. Both are allowed, but
  -- only for the exact linked device/PIN/holder and once for that attempt. Failed/cancelled,
  -- old, archived-member, disabled-team-member and inactive-device attempts cannot authorize a template write.
  update public.biometric_device_commands c
     set handback_authorized_at = clock_timestamp()
   where c.id = (
     select q.id from public.biometric_device_commands q
       join public.biometric_devices d on d.serial = q.device_serial
         and d.integration_id = q.integration_id and d.organization_id = q.organization_id
       join public.biometric_device_enrollments l on l.id=q.device_enrollment_id and l.device_id=d.id
         and l.integration_id=q.integration_id and l.enrollment_id=q.enrollment_id
         and l.member_id is not distinct from q.member_id and l.enabled
      where d.serial = upper(btrim(coalesce(p_serial, ''))) and d.status = 'active' and d.push_dialect = 'acc'
        and app.smart_access_active(d.organization_id)
        and app.biometric_holder_active(l.member_id, l.staff_membership_id, l.organization_id)
        and q.kind = 'enroll_face' and q.enrollment_id = p_pin
        and q.status in ('sent', 'succeeded')
        and q.sent_at >= clock_timestamp() - interval '10 minutes'
        and q.handback_authorized_at is null
      order by q.sent_at desc, q.device_cmd_id desc
      limit 1
      for update of q
   ) and c.handback_authorized_at is null
   returning c.id into v_id;
  return v_id;
end;
$function$;

create or replace function public.prepare_biometric_handback_for_type(p_serial text, p_pin text, p_bio_type integer, p_no integer)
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
      and position(E'\\tNO='||p_no||E'\\t' in q.command_text)>0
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

create or replace function public.prepare_biometric_handback(p_serial text, p_pin text)
returns jsonb language plpgsql security definer set search_path to 'public', 'app', 'pg_temp' as $function$
declare v_cmd public.biometric_device_commands%rowtype;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  if p_pin is null or p_pin !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then return null; end if;
  select q.* into v_cmd from public.biometric_device_commands q
    join public.biometric_devices d on d.serial=q.device_serial and d.organization_id=q.organization_id and d.integration_id=q.integration_id
    join public.biometric_device_enrollments e on e.id=q.device_enrollment_id and e.device_id=d.id
      and e.member_id is not distinct from q.member_id and e.enrollment_id=q.enrollment_id and e.enabled
    where d.serial=upper(btrim(coalesce(p_serial,''))) and d.status='active' and d.push_dialect='acc'
      and d.writes_quarantined_at is null and app.smart_access_active(d.organization_id)
      and app.biometric_holder_active(e.member_id, e.staff_membership_id, e.organization_id)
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
end $function$;

create or replace function public.validate_biometric_handback(p_serial text, p_device_cmd_id bigint)
returns boolean language plpgsql security definer set search_path to 'public', 'app', 'pg_temp' as $function$
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  return exists(select 1 from public.biometric_device_commands c
    join public.biometric_devices d on d.serial=c.device_serial and d.integration_id=c.integration_id and d.organization_id=c.organization_id
    join public.biometric_device_enrollments e on e.id=c.device_enrollment_id and e.device_id=d.id
      and e.member_id is not distinct from c.member_id and e.enrollment_id=c.enrollment_id and e.enabled
    where d.serial=upper(btrim(coalesce(p_serial,''))) and d.status='active' and d.push_dialect='acc'
      and d.writes_quarantined_at is null and app.smart_access_active(d.organization_id)
      and app.biometric_holder_active(e.member_id, e.staff_membership_id, e.organization_id)
      and c.kind in ('enroll_face','enroll_fingerprint') and c.status='sent' and c.handback_device_cmd_id=p_device_cmd_id
      and c.handback_authorized_at>=clock_timestamp()-interval '2 minutes'
      and c.sent_at>=clock_timestamp()-interval '10 minutes');
end $function$;

-- ---------------------------------------------------------------------------------------------------------
-- Completion. Two updates located the identity by the command's member; for a team member that is null and
-- never equal to anything, so a created user was never marked present and a delete never reset the
-- credentials. They now compare with `is not distinct from`; for a member nothing changes.
create or replace function app.complete_biometric_command_before_install(p_serial text, p_device_cmd_id bigint, p_return_code integer, p_detail text default null)
returns jsonb language plpgsql security definer set search_path to 'public', 'app', 'pg_temp' as $function$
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
      where id=v_cmd.device_enrollment_id and device_id=v_dev.id and member_id is not distinct from v_cmd.member_id;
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
     where id=v_cmd.device_enrollment_id and device_id=v_dev.id and member_id is not distinct from v_cmd.member_id;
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
$function$;

-- ---------------------------------------------------------------------------------------------------------
-- Privileges. The two owner-facing functions are callable by signed-in users (each checks the owner itself);
-- the helpers are closed. Both revokes, then confirm with has_function_privilege (see 0161_verify.sql).
do $permissions$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='app' and p.proname in('biometric_holder_active','biometric_existing_staff_credential_target_ready')
 loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature); end loop;
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in('queue_staff_biometric_command','list_staff_devices','remove_staff_door_access')
 loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
  execute format('grant execute on function %s to authenticated',f.signature);
 end loop;
end $permissions$;

commit;
