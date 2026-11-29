-- K90 fingerprint-only members. Business actions converge on one membership decision
-- and one restore queue. Archive proof from the regular queue remains valid.
-- A "start now" renewal may supersede active terms. Lock the rows before
-- checking their status, so a concurrent freeze also survives the renewal.
create function public.renew_overlapping_membership(p_organization_id uuid,p_member_id uuid,p_branch_id uuid,
  p_plan_id uuid,p_plan_name_snapshot text,p_start_date date,p_end_date date,p_agreed_price_minor bigint,
  p_list_price_minor bigint,p_currency text,p_price_override_reason text,p_trainer_id uuid,
  p_group_id uuid,p_superseded_ids uuid[])
returns uuid language plpgsql security invoker set search_path=pg_catalog as $$
declare
  term record;
  locked integer:=0;
begin
  for term in select s.status from public.member_subscriptions s
    where s.organization_id=p_organization_id and s.member_id=p_member_id and s.group_id=p_group_id
      and s.id=any(p_superseded_ids) and s.deleted_at is null
    order by s.id for update
  loop
    if term.status='frozen' then
      raise exception 'Unfreeze the membership before renewing it.' using errcode='55000';
    end if;
    locked:=locked+1;
  end loop;
  if locked is distinct from cardinality(p_superseded_ids) then
    raise exception 'Membership changed during renewal.' using errcode='P0002';
  end if;
  return public.sell_membership_write(p_organization_id,p_member_id,p_branch_id,p_plan_id,p_plan_name_snapshot,
    p_start_date,p_end_date,p_agreed_price_minor,p_list_price_minor,p_currency,p_price_override_reason,
    p_trainer_id,p_group_id,p_superseded_ids);
end;
$$;
revoke all on function public.renew_overlapping_membership(uuid,uuid,uuid,uuid,text,date,date,bigint,bigint,text,text,uuid,uuid,uuid[])
  from public,anon,service_role;
grant execute on function public.renew_overlapping_membership(uuid,uuid,uuid,uuid,text,date,date,bigint,bigint,text,text,uuid,uuid,uuid[])
  to authenticated;

create or replace function app.k90_membership_current(p_member_id uuid, p_now timestamptz)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
  with day as (select (p_now at time zone 'Asia/Kolkata')::date as today)
  select exists (
    select 1 from public.members m
    join public.member_subscriptions s on s.member_id=m.id and s.organization_id=m.organization_id
    cross join day
    where m.id=p_member_id and m.status='active' and m.deleted_at is null
      and s.status='active' and s.deleted_at is null and s.start_date<=today
      and not app.k90_membership_frozen(m.id,today)
      and (s.end_date>today or (s.end_date=today and exists (
        select 1 from public.member_subscriptions next_term
        where next_term.member_id=m.id and next_term.organization_id=m.organization_id
          and (s.group_id is null or next_term.group_id=s.group_id)
          and next_term.status='active' and next_term.deleted_at is null
          and next_term.start_date=today+1 and next_term.end_date>=next_term.start_date
      )))
  );
$$;

create function app.k90_backup_ready(p_enrollment uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
  select exists (
    select 1 from public.biometric_device_enrollments e
    join public.biometric_devices d on d.id=e.device_id and d.organization_id=e.organization_id
    join app.biometric_k90_pro_backups b on b.device_enrollment_id=e.id
    where e.id=p_enrollment and e.member_id is not null
      and b.fingerprint_ciphertext is not null and b.card_ciphertext is null
      and (b.source_firmware=d.firmware or app.k90_model_freeze_enabled(d.id))
      and b.captured_at>=coalesce(e.fingerprint_enrolled_at,'-infinity'::timestamptz)
      and e.face_status='none' and e.card_status='none'
  );
$$;

-- Callers hold the relay's device lock and have validated the removal proof.
-- Re-read the identity and backup here, after the removal transition.
create function app.k90_queue_verified_restore(p_device uuid,p_enrollment uuid,p_member uuid,
  p_now timestamptz,p_proof_at timestamptz,p_archive_command uuid default null)
returns text language plpgsql security definer set search_path=pg_catalog as $$
declare
  e public.biometric_device_enrollments%rowtype;
  inventory text[];
begin
  if not app.k90_membership_current(p_member,p_now) then return 'ineligible'; end if;
  select candidate.* into e from public.biometric_device_enrollments candidate
  join public.biometric_devices d on d.id=candidate.device_id and d.organization_id=candidate.organization_id
  join public.members m on m.id=candidate.member_id and m.organization_id=d.organization_id and m.branch_id=d.branch_id
  where candidate.id=p_enrollment and candidate.device_id=p_device and candidate.member_id=p_member;
  if not found or p_proof_at is null or e.is_present
     or e.disabled_reason is distinct from (case when p_archive_command is null then 'missing' else 'removed' end)
     or not app.k90_backup_ready(e.id) then return 'restore_identity_changed'; end if;
  inventory:=app.k90_inventory_snapshot(p_device,greatest(p_proof_at,p_now-interval '5 minutes'));
  if inventory is null then
    perform app.ensure_biometric_inventory_read(p_device);
    return 'waiting_inventory';
  end if;
  if e.enrollment_id=any(inventory) then return 'restore_id_taken'; end if;
  insert into app.k90_fingerprint_jobs(device_id,enrollment_id,phase,fingerprint_enrolled_at,archive_restore_command_id)
  select p_device,e.id,'restore_user',coalesce(e.fingerprint_enrolled_at,b.captured_at),p_archive_command
  from app.biometric_k90_pro_backups b where b.device_enrollment_id=e.id
  on conflict do nothing;
  if found then return 'queued'; end if;
  return 'busy';
end;
$$;

revoke all on function app.k90_backup_ready(uuid),
  app.k90_queue_verified_restore(uuid,uuid,uuid,timestamptz,timestamptz,uuid)
  from public,anon,authenticated,service_role;

create or replace function app.k90_process_archive_restores(p_device_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare
  proof record;
begin
  for proof in
    select q.enrollment_id,q.removal_command_id,e.member_id,m.deleted_at,c.status,r.status as proof_status,
           r.checked_at,r.observed_read_id
    from app.k90_archive_restore_requests q
    join public.biometric_device_enrollments e on e.id=q.enrollment_id
    join public.members m on m.id=e.member_id and m.organization_id=e.organization_id
    join public.biometric_device_commands c on c.id=q.removal_command_id and c.device_enrollment_id=e.id
      and c.member_id=e.member_id and c.enrollment_id=e.enrollment_id and c.kind='delete_user'
      and c.organization_id=e.organization_id and c.device_serial=e.device_serial and c.integration_id=e.integration_id
    left join app.biometric_removal_checks r on r.command_id=c.id and r.device_id=e.device_id and r.target_pin=e.enrollment_id
    where e.device_id=p_device_id for update of q skip locked
  loop
    if proof.deleted_at is not null or proof.status in ('failed','cancelled') then
      delete from app.k90_archive_restore_requests where enrollment_id=proof.enrollment_id;
    elsif exists (select 1 from app.k90_fingerprint_jobs j
      where j.archive_restore_command_id=proof.removal_command_id and j.phase='verify_restore' and j.status='done') then
      delete from app.k90_archive_restore_requests where enrollment_id=proof.enrollment_id;
    elsif proof.status='succeeded' and proof.proof_status='verified' and proof.observed_read_id is not null
      and not exists (select 1 from app.k90_fingerprint_jobs j where j.enrollment_id=proof.enrollment_id
        and (j.status in ('queued','sent') or (j.archive_restore_command_id=proof.removal_command_id
          and j.status='failed' and j.error_code is distinct from 'membership_changed'))) then
      perform app.k90_queue_verified_restore(p_device_id,proof.enrollment_id,proof.member_id,
        clock_timestamp(),proof.checked_at,proof.removal_command_id);
      -- Retain proof across an offline wait or a change of eligibility before dispatch.
    end if;
  end loop;
end;
$$;

create or replace function app.k90_track_frozen_enrollments(p_device_id uuid,p_today date)
returns void language sql security definer set search_path=pg_catalog as $$
  insert into app.k90_lifecycle_targets as target
    (device_id, member_id, enrollment_id, expiry_enabled, freeze_only)
  select d.id, e.member_id, e.id, true, false
  from public.biometric_devices d
  join app.k90_fingerprint_relays r on r.device_id = d.id and r.enabled_at is not null
  join public.biometric_device_enrollments e on e.device_id = d.id and e.organization_id = d.organization_id
  join public.members m on m.id = e.member_id and m.organization_id = d.organization_id and m.branch_id = d.branch_id
  left join app.k90_lifecycle_targets t on t.device_id = d.id and t.member_id = m.id
  where d.id = p_device_id and d.device_model = 'eSSL K90 Pro' and d.push_dialect = 'tna'
    and (d.firmware = 'Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id)) and d.status = 'active'
    and d.writes_quarantined_at is null and d.validity_command_profile is null
    and app.smart_access_active(d.organization_id)
    and e.enabled and e.is_present and e.fingerprint_status = 'enrolled'
    and e.fingerprint_enrolled_at is not null and e.face_status = 'none' and e.card_status = 'none'
    and (t.member_id is null or (t.state = 'watching' and
      (not t.expiry_enabled or t.enrollment_id is distinct from e.id)))
  on conflict (device_id, member_id) do update
    set enrollment_id = excluded.enrollment_id, expiry_enabled = true, freeze_only = false
    where target.state = 'watching' and target.removal_job_id is null and target.removed_at is null;

  -- Capture older fingerprints even while their membership is active. The
  -- enrollment trigger already queues fresh scans, and manual retry covers failures.
  insert into app.k90_fingerprint_jobs (device_id, enrollment_id, phase, fingerprint_enrolled_at)
  select d.id, e.id, 'backup', e.fingerprint_enrolled_at
  from app.k90_lifecycle_targets t
  join public.biometric_devices d on d.id = t.device_id
  join app.k90_fingerprint_relays r on r.device_id = d.id and r.enabled_at is not null
  join public.biometric_device_enrollments e on e.id = t.enrollment_id and e.device_id = d.id
    and e.organization_id = d.organization_id and e.member_id = t.member_id
  join public.members m on m.id = t.member_id and m.organization_id = d.organization_id and m.branch_id = d.branch_id
  left join app.biometric_k90_pro_backups b on b.device_enrollment_id = e.id
  where d.firmware = 'Ver 6.60 Apr 13 2022' and t.device_id = p_device_id and t.expiry_enabled and t.state = 'watching'
    and d.device_model = 'eSSL K90 Pro' and d.push_dialect = 'tna'
    and (d.firmware = 'Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id)) and d.status = 'active'
    and d.writes_quarantined_at is null and d.validity_command_profile is null
    and app.smart_access_active(d.organization_id)
    and e.enabled and e.is_present and e.fingerprint_status = 'enrolled'
    and e.fingerprint_enrolled_at is not null and e.face_status = 'none' and e.card_status = 'none'
    and m.deleted_at is null and b.card_ciphertext is null
    and (b.fingerprint_ciphertext is null or b.source_firmware is distinct from d.firmware
      or b.captured_at < e.fingerprint_enrolled_at)
    and not exists (
      select 1 from app.k90_fingerprint_jobs j
      where j.enrollment_id = e.id and j.phase = 'backup'
        and j.fingerprint_enrolled_at = e.fingerprint_enrolled_at
    )
    and not exists (
      select 1 from app.k90_fingerprint_jobs j
      where j.device_id = d.id and j.status in ('queued', 'sent')
    )
  order by e.id
  limit 1
  on conflict do nothing;
$$;

create or replace function app.k90_lifecycle_desired_removal(p_device_id uuid,p_member_id uuid,p_now timestamptz)
returns text language sql stable security definer set search_path=pg_catalog as $$
  select case
    when m.deleted_at is not null then 'archive'
    when app.k90_membership_frozen(m.id, (p_now at time zone 'Asia/Kolkata')::date) then 'freeze'
    when t.expiry_enabled and not app.k90_membership_current(m.id,p_now) then 'expiry'
  end
  from app.k90_lifecycle_targets t
  join public.members m on m.id = t.member_id
  join public.biometric_devices d on d.id = t.device_id and d.organization_id = m.organization_id and d.branch_id = m.branch_id
  join app.k90_fingerprint_relays r on r.device_id = d.id and r.enabled_at is not null
  where t.device_id = p_device_id and t.member_id = p_member_id
    and d.device_model = 'eSSL K90 Pro' and d.push_dialect = 'tna'
    and (d.firmware = 'Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id)) and d.status = 'active'
    and d.writes_quarantined_at is null and d.validity_command_profile is null
    and app.smart_access_active(d.organization_id);
$$;

create or replace function app.k90_model_freeze_job(p_device_id uuid,p_enrollment_id uuid,p_job_id bigint,p_phase text)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
  select exists (
    select 1 from app.k90_lifecycle_targets t
    where t.device_id = p_device_id and t.enrollment_id = p_enrollment_id and (t.reason in ('freeze','archive') or (t.reason = 'expiry' and t.expiry_enabled
           and app.k90_model_freeze_enabled(p_device_id)))
      and (
        (p_phase = 'backup' and t.state = 'waiting_backup')
        or (p_phase = 'remove_user' and t.removal_job_id = p_job_id)
        or (p_phase in ('restore_user', 'restore_fingerprint', 'verify_restore')
            and t.state = 'restoring' and t.removed_at is not null)
      )
  );
$$;

create or replace function app.k90_reconcile_lifecycle(p_device_id uuid,p_now timestamptz default clock_timestamp())
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare
  target app.k90_lifecycle_targets%rowtype;
  e public.biometric_device_enrollments%rowtype;
  b app.biometric_k90_pro_backups%rowtype;
  job app.k90_fingerprint_jobs%rowtype;
  d public.biometric_devices%rowtype;
  wanted text;
  inventory text[];
  queued_id bigint;
  restore_outcome text;
begin

  select d0.* into d from public.biometric_devices d0
  join app.k90_fingerprint_relays r on r.device_id=d0.id and r.enabled_at is not null
  where d0.id=p_device_id and d0.device_model='eSSL K90 Pro' and d0.push_dialect='tna'
    and (d0.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d0.id)) and d0.status='active' and d0.writes_quarantined_at is null
    and d0.validity_command_profile is null and app.smart_access_active(d0.organization_id);
  if not found then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('k90-fingerprint:'||p_device_id::text,0));
  perform app.k90_track_frozen_enrollments(p_device_id,(p_now at time zone 'Asia/Kolkata')::date);
  for target in
    select * from app.k90_lifecycle_targets t where t.device_id=p_device_id
      and (d.firmware='Ver 6.60 Apr 13 2022' or t.reason='freeze'
           or (app.k90_model_freeze_enabled(d.id) and t.expiry_enabled)
           or (t.removal_job_id is null and t.removed_at is null
               and app.k90_membership_frozen(t.member_id,(p_now at time zone 'Asia/Kolkata')::date)))
    for update
  loop
    if target.state='review' then continue; end if;
    select candidate.* into e from public.biometric_device_enrollments candidate
      join public.members m on m.id=candidate.member_id and m.organization_id=d.organization_id and m.branch_id=d.branch_id
      where candidate.device_id=d.id and candidate.member_id=target.member_id and candidate.organization_id=d.organization_id
        and (target.enrollment_id=candidate.id or (target.enrollment_id is null and candidate.enabled))
      order by candidate.enabled desc, candidate.created_at desc limit 1;
    if not found then continue; end if;
    if target.enrollment_id is null then
      update app.k90_lifecycle_targets set enrollment_id=e.id where device_id=d.id and member_id=target.member_id;
    end if;
    wanted:=app.k90_lifecycle_desired_removal(d.id,target.member_id,p_now);
    select * into b from app.biometric_k90_pro_backups where device_enrollment_id=e.id;

    if target.removal_job_id is not null then
      select * into job from app.k90_fingerprint_jobs where id=target.removal_job_id;
      if job.status='queued' and wanted is null then
        update app.k90_fingerprint_jobs set status='failed',error_code='access_became_valid' where id=job.id;
        update app.k90_lifecycle_targets set state='watching',removal_job_id=null,reason=null,expected_ids=null
        where device_id=d.id and member_id=target.member_id;
        continue;
      end if;
      if job.status='queued' or (job.status='sent' and job.sent_at>p_now-interval '90 seconds') then continue; end if;
      if job.sent_at is null then
        update app.k90_lifecycle_targets set state='watching',removal_job_id=null,expected_ids=null
        where device_id=d.id and member_id=target.member_id;
        continue;
      end if;
      if target.verify_after is null then
        update app.k90_fingerprint_jobs set status='done' where id=job.id and status='sent';
        update app.biometric_inventory_reads set status='stale',error_code='k90_removal_readback' where device_id=d.id;
        perform app.ensure_biometric_inventory_read(d.id);
        update app.k90_lifecycle_targets set state='verifying_removal',verify_after=p_now
        where device_id=d.id and member_id=target.member_id;
        continue;
      end if;
      inventory:=app.k90_inventory_snapshot(d.id,target.verify_after);
      if inventory is null then
        if target.verify_after<p_now-interval '5 minutes' then
          update app.k90_lifecycle_targets set state='review',review_reason='removal_readback_unavailable'
          where device_id=d.id and member_id=target.member_id;
        end if;
        continue;
      end if;
      if inventory is distinct from target.expected_ids or e.is_present or e.disabled_reason is distinct from 'missing' then
        update app.k90_lifecycle_targets set state='review',review_reason='unexpected_device_inventory'
        where device_id=d.id and member_id=target.member_id;
        continue;
      end if;
      update app.k90_lifecycle_targets set state='removed',removed_at=(select completed_at from app.biometric_inventory_reads where device_id=d.id and status='complete'),
        removal_job_id=null,verify_after=null,expected_ids=null
      where device_id=d.id and member_id=target.member_id returning * into target;
    end if;

    if target.removed_at is not null then
      if e.is_present and e.enabled and target.state='restoring' and exists (
        select 1 from app.k90_fingerprint_jobs j where j.device_id=d.id and j.enrollment_id=e.id
          and j.phase='verify_restore' and j.status='done' and j.sent_at>=target.removed_at
      ) then
        update app.k90_lifecycle_targets set state='watching',removed_at=null,reason=null
        where device_id=d.id and member_id=target.member_id;
        continue;
      end if;
      if not app.k90_membership_current(target.member_id,p_now) and target.state='restoring' then
        update app.k90_fingerprint_jobs set status='failed',error_code='membership_changed'
        where enrollment_id=e.id and phase='restore_user' and status='queued';
        if found then
          update app.k90_lifecycle_targets set state='removed'
          where device_id=d.id and member_id=target.member_id;
        end if;
      end if;
      if wanted is not null or not app.k90_membership_current(target.member_id,p_now) then continue; end if;
      if target.state='restoring' then
        if not exists(select 1 from app.k90_fingerprint_jobs j where j.enrollment_id=e.id and j.status in ('queued','sent')) then
          update app.k90_lifecycle_targets set state='review',review_reason='restore_not_verified'
          where device_id=d.id and member_id=target.member_id;
        end if;
        continue;
      end if;
      restore_outcome:=app.k90_queue_verified_restore(d.id,e.id,target.member_id,p_now,target.removed_at);
      if restore_outcome='queued' then
        update app.k90_lifecycle_targets set state='restoring' where device_id=d.id and member_id=target.member_id;
      elsif restore_outcome in ('restore_identity_changed','restore_id_taken') then
        update app.k90_lifecycle_targets set state='review',review_reason=restore_outcome
        where device_id=d.id and member_id=target.member_id;
      end if;
      continue;
    end if;

    if wanted is null or not e.enabled or not e.is_present then
      update app.k90_lifecycle_targets set state='watching' where device_id=d.id and member_id=target.member_id and state<>'watching';
      continue;
    end if;
    if app.k90_backup_ready(e.id) and wanted='freeze'
       and app.k90_model_freeze_enabled(d.id) then
      update app.k90_fingerprint_jobs j
      set status='failed', error_code='existing_freeze_backup_ready'
      where j.device_id=d.id and j.enrollment_id=e.id and j.phase='backup' and j.status='queued';
    end if;
    if not app.k90_backup_ready(e.id) then
      if e.fingerprint_status='enrolled' and e.fingerprint_enrolled_at is not null and e.face_status='none' and e.card_status='none'
         and not exists(select 1 from app.k90_fingerprint_jobs j where j.enrollment_id=e.id and j.phase='backup'
           and j.fingerprint_enrolled_at=e.fingerprint_enrolled_at and j.status='failed'
           and j.error_code is distinct from 'existing_freeze_backup_ready') then
        insert into app.k90_fingerprint_jobs(device_id,enrollment_id,phase,fingerprint_enrolled_at)
        values(d.id,e.id,'backup',e.fingerprint_enrolled_at) on conflict do nothing;
      end if;
      update app.k90_lifecycle_targets set state='waiting_backup',reason=wanted where device_id=d.id and member_id=target.member_id;
      continue;
    end if;
    inventory:=app.k90_inventory_snapshot(d.id,p_now-interval '5 minutes');
    if inventory is null then
      perform app.ensure_biometric_inventory_read(d.id);
      update app.k90_lifecycle_targets set state='waiting_inventory',reason=wanted where device_id=d.id and member_id=target.member_id;
      continue;
    end if;
    if not e.enrollment_id=any(inventory) then
      update app.k90_lifecycle_targets set state='review',review_reason='identity_missing_before_removal'
      where device_id=d.id and member_id=target.member_id;
      continue;
    end if;
    queued_id:=null;
    insert into app.k90_fingerprint_jobs(device_id,enrollment_id,phase,fingerprint_enrolled_at)
    values(d.id,e.id,'remove_user',coalesce(e.fingerprint_enrolled_at,b.captured_at))
    on conflict do nothing returning id into queued_id;
    if queued_id is not null then
      update app.k90_lifecycle_targets set state='removal_queued',reason=wanted,
        removal_job_id=queued_id,expected_ids=array_remove(inventory,e.enrollment_id),verify_after=null
      where device_id=d.id and member_id=target.member_id;
    end if;
  end loop;
  delete from app.k90_lifecycle_targets t
    where t.device_id=p_device_id and t.freeze_only and not t.expiry_enabled and t.state='watching'
      and t.removal_job_id is null and t.removed_at is null
      and not app.k90_membership_frozen(t.member_id,(p_now at time zone 'Asia/Kolkata')::date);
end;
$$;

create or replace function app.biometric_member_archive_sync()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare v_identity record; v_cancel record;
begin
  begin
    if old.deleted_at is null and new.deleted_at is not null then
      for v_cancel in update public.biometric_device_commands c
          set status='cancelled',completed_at=now(),result_detail='The member was archived.'
          where c.member_id=new.id and c.organization_id=new.organization_id and c.status='queued'
            and c.kind not in ('delete_user','delete_authorization')
          returning c.device_enrollment_id,c.enrollment_id,c.kind
      loop
        if app.biometric_credential_of(v_cancel.kind) is not null then
          perform app.biometric_revert_device_credential(
            (select device_id from public.biometric_device_enrollments where id=v_cancel.device_enrollment_id),
            v_cancel.enrollment_id,app.biometric_credential_of(v_cancel.kind));
        end if;
      end loop;
      if not app.smart_access_active(new.organization_id) then return null; end if;
      perform app.k90_reconcile_lifecycle(d.id,clock_timestamp())
      from public.biometric_devices d
      where d.device_model='eSSL K90 Pro' and exists (
        select 1 from public.biometric_device_enrollments e
        where e.device_id=d.id and e.member_id=new.id and e.organization_id=new.organization_id
      );
      for v_identity in
        select e.*,d.push_dialect from public.biometric_device_enrollments e join public.biometric_devices d on d.id=e.device_id
         where e.member_id=new.id and e.organization_id=new.organization_id and d.status='active'
           and not exists(select 1 from app.k90_lifecycle_targets t
             join app.k90_fingerprint_relays r on r.device_id=t.device_id and r.enabled_at is not null
             where t.device_id=d.id and t.member_id=new.id
               and d.device_model='eSSL K90 Pro' and d.push_dialect='tna'
               and (d.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id))
               and d.validity_command_profile is null and e.card_status='none' and e.face_status='none'
               and (t.enrollment_id is null or t.enrollment_id=e.id))
           and (e.is_present or exists(select 1 from public.biometric_device_commands c
             where c.device_enrollment_id=e.id and c.kind='upsert_user' and c.status='sent'))
      loop
        begin
          insert into public.biometric_device_commands
            (organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at)
          values(new.organization_id,v_identity.integration_id,v_identity.device_serial,v_identity.id,'delete_user',
            v_identity.enrollment_id,new.id,app.biometric_command_text_for(v_identity.push_dialect,'delete_user',v_identity.enrollment_id),
            auth.uid(),now()+interval '30 days');
        exception when unique_violation then null; end;
        if v_identity.push_dialect='acc' then
          begin
            insert into public.biometric_device_commands
              (organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at)
            values(new.organization_id,v_identity.integration_id,v_identity.device_serial,v_identity.id,'delete_authorization',
              v_identity.enrollment_id,new.id,app.biometric_command_text_for('acc','delete_authorization',v_identity.enrollment_id),
              auth.uid(),now()+interval '30 days');
          exception when unique_violation then null; end;
        end if;
      end loop;
    elsif old.deleted_at is not null and new.deleted_at is null then
      update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The member was restored.'
        where member_id=new.id and organization_id=new.organization_id and kind in ('delete_user','delete_authorization') and status='queued'
          and (app.k90_membership_current(new.id,clock_timestamp()) or not exists (
            select 1 from public.biometric_device_enrollments e
            join app.k90_fingerprint_relays r on r.device_id=e.device_id and r.enabled_at is not null
            where e.id=biometric_device_commands.device_enrollment_id and e.member_id=new.id
              and e.face_status='none' and e.card_status='none'
          ));
      perform app.wake_biometric_device(d.serial)
      from app.k90_lifecycle_targets t join public.biometric_devices d on d.id=t.device_id
      where t.member_id=new.id;
    end if;
  exception when others then
    raise warning 'biometric_member_archive_sync could not queue the device cleanup: %',sqlerrm;
  end;
  return null;
end;
$$;

-- At this point the relay has committed the encrypted template to the same
-- enrollment and closed the open backup job. Removal can now safely queue.
create function app.k90_after_backup_commit()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  perform app.k90_reconcile_lifecycle(new.device_id,clock_timestamp());
  perform app.wake_biometric_device(d.serial) from public.biometric_devices d where d.id=new.device_id;
  return null;
end;
$$;
revoke all on function app.k90_after_backup_commit() from public,anon,authenticated,service_role;
create trigger k90_after_backup_commit after update of status on app.k90_fingerprint_jobs
for each row when (old.status='sent' and new.status='done' and new.phase='backup')
execute function app.k90_after_backup_commit();

create trigger signal_k90_lifecycle_job after insert on app.k90_fingerprint_jobs
for each row when (new.status='queued' and new.phase in ('restore_user','remove_user'))
execute function app.signal_k90_restore_enrollment();

-- Preserve the relay protocol and its authenticated template readback. Never
-- start an ineligible restore. Finish proof for writes already sent so the
-- lifecycle can safely remove that exact user if their eligibility changed.
do $migration$
declare
  definition text;
  change record;
begin
  for change in select * from (values
    ('public.refresh_k90_fingerprint_inventory(uuid,uuid)',
     $old$  perform app.ensure_biometric_inventory_read(p_device_id);$old$,
     $new$  perform pg_advisory_xact_lock(hashtextextended('k90-fingerprint:'||p_device_id::text,0));
  -- An owner may retry a failed delete only after a complete, current roster
  -- proves the same identity and all bystanders are still present.
  update app.k90_lifecycle_targets t set state='watching',removal_job_id=null,
    review_reason=null,verify_after=null,expected_ids=null
  from app.k90_fingerprint_jobs j, public.biometric_device_enrollments e
  where t.member_id=p_member_id and t.device_id=p_device_id and t.state='review'
    and t.review_reason in ('unexpected_device_inventory','removal_readback_unavailable')
    and j.id=t.removal_job_id and j.phase='remove_user' and j.status='failed'
    and e.id=t.enrollment_id and e.member_id=t.member_id and e.device_id=t.device_id
    and e.enabled and e.is_present and app.k90_backup_ready(e.id)
    and app.k90_inventory_snapshot(t.device_id,greatest(t.verify_after,clock_timestamp()-interval '5 minutes'))
       =array(select pin from unnest(t.expected_ids || array[e.enrollment_id]) pin order by pin collate "C");
  -- A late exact absence proof can finish the original removal without resending it.
  update app.k90_lifecycle_targets t set state='verifying_removal',review_reason=null
  where t.member_id=p_member_id and t.device_id=p_device_id and t.state='review'
    and t.review_reason in ('unexpected_device_inventory','removal_readback_unavailable')
    and t.removal_job_id is not null and t.expected_ids=app.k90_inventory_snapshot(
      t.device_id,greatest(t.verify_after,clock_timestamp()-interval '5 minutes'));
  perform app.ensure_biometric_inventory_read(p_device_id);
  perform app.wake_biometric_device(d.serial) from public.biometric_devices d where d.id=p_device_id;$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)',
     $old$and not (j.phase='restore_user'
                   and app.k90_model_archive_restore_job(j.device_id,j.enrollment_id,j.archive_restore_command_id,j.phase))$old$,
     $new$and j.phase not in ('restore_user','restore_fingerprint','verify_restore')$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)',
     $old$if app.k90_model_archive_restore_job(device.id,job.enrollment_id,job.archive_restore_command_id,job.phase)
       and app.k90_inventory_snapshot$old$,
     $new$if app.k90_inventory_snapshot$new$),
    ('public.queue_k90_fingerprint_operation(uuid,uuid,boolean)',
     $old$not exists(select 1 from app.member_door_window(target.member_id) w where
          (now() at time zone 'Asia/Kolkata')::date between w.start_date and w.end_date)$old$,
     $new$not app.k90_membership_current(target.member_id,clock_timestamp())$new$),
    ('public.k90_fingerprint_panel(uuid,uuid)',
     $old$left join lateral (select j.status$old$,
     $new$left join app.k90_lifecycle_targets t on t.enrollment_id=e.id and t.device_id=d.id
left join lateral (select j.status$new$),
    ('public.k90_fingerprint_panel(uuid,uuid)',
     $old$'operation',case when j.phase='backup'$old$,
     $new$'lifecycle',t.state,
  'operation',case when j.phase='remove_user' then 'remove' when j.phase='backup'$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)',
     $old$and (m.deleted_at is null or (job.phase$old$,
     $new$and (m.deleted_at is null or job.phase in ('restore_fingerprint','verify_restore')
          or (job.phase='restore_user' and job.status='sent') or (job.phase$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)',
     $old$     and not (
       (job.phase in ('restore_fingerprint','verify_restore') or (job.phase='restore_user' and job.status='sent'))
       and app.k90_membership_frozen(enrollment.member_id,(clock_timestamp() at time zone 'Asia/Kolkata')::date)
       and exists (
         select 1 from app.k90_lifecycle_targets t where t.device_id=device.id and t.enrollment_id=enrollment.id
           and t.state='restoring' and t.removed_at is not null
       )
     ) then$old$,
     $new$     and not (job.phase in ('restore_fingerprint','verify_restore') or (job.phase='restore_user' and job.status='sent')) then$new$)
  ) edits(signature,before_text,after_text)
  loop
    definition:=pg_get_functiondef(change.signature::regprocedure);
    if length(definition)-length(replace(definition,change.before_text,''))<>length(change.before_text) then
      raise exception 'Expected one K90 patch point in %',change.signature;
    end if;
    execute replace(definition,change.before_text,change.after_text);
  end loop;
end;
$migration$;

-- Reopen matching verified absences. Queueing still requires current coverage,
-- fresh inventory and an unused PIN.
update app.k90_lifecycle_targets t set expiry_enabled=true,freeze_only=false
where t.freeze_only and app.k90_model_freeze_enabled(t.device_id);

update app.k90_lifecycle_targets t set state='removed',review_reason=null
from public.biometric_device_enrollments e
where t.enrollment_id=e.id and t.device_id=e.device_id and t.member_id=e.member_id
  and t.state='review' and t.review_reason='restore_identity_changed'
  and t.reason in ('freeze','expiry') and t.removed_at is not null and t.removal_job_id is null
  and not e.enabled and not e.is_present and e.disabled_reason='missing'
  and app.k90_backup_ready(e.id) and app.k90_model_freeze_enabled(t.device_id);
