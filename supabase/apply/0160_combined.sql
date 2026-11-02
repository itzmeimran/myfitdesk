-- Manual delivery copy of migration 0160_staff_door_access_removal.sql, in one transaction.
-- Needs 0134, 0138 and 0155. Safe to re-run (create or replace; triggers are dropped and recreated).
-- Run supabase/apply/0160_verify.sql afterwards.
begin;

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

commit;
