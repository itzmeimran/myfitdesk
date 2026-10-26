-- 0137: preserve user credentials, contiguous membership dates, and reconcile door state.
-- Requires 0136. Existing-user date writes are gated until the firmware's sparse-update
-- preservation test is recorded. New-user creation remains separate and date constrained.
alter table public.biometric_devices add column if not exists validity_update_firmware text,
  add column if not exists validity_update_verified_at timestamptz;
alter table public.biometric_device_enrollments
  add column if not exists desired_valid_from date,add column if not exists desired_valid_until date,
  add column if not exists desired_validity_revision bigint not null default 0,
  add column if not exists confirmed_valid_from date,add column if not exists confirmed_valid_until date,
  add column if not exists confirmed_validity_revision bigint not null default 0,
  add column if not exists validity_confirmed_at timestamptz,add column if not exists validity_evaluated_at timestamptz,
  add column if not exists validity_last_error text;
alter table public.biometric_device_commands add column if not exists validity_start_date date,
  add column if not exists validity_end_date date,add column if not exists validity_revision bigint;

create or replace function app.biometric_validity_supported(p_device uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
 select exists(select 1 from public.biometric_devices where id=p_device and status='active' and push_dialect='acc'
   and validity_update_verified_at is not null and nullif(firmware,'') is not null and validity_update_firmware=firmware);
$$;

-- Merge only overlapping/adjacent active periods. A later booking never opens a gap.
create or replace function app.member_door_window_at(p_member_id uuid,p_today date)
returns table(start_date date,end_date date) language sql stable security definer set search_path=public,app,pg_temp as $$
 with periods as (
   select s.start_date,s.end_date,max(s.end_date) over(order by s.start_date,s.end_date rows between unbounded preceding and 1 preceding) prior_end
   from public.member_subscriptions s join public.members m on m.id=s.member_id and m.organization_id=s.organization_id
   where m.id=p_member_id and m.deleted_at is null and s.deleted_at is null and s.status='active'
     and s.end_date>=p_today and s.start_date<=s.end_date
 ), islands as (
   select *,sum(case when prior_end is null or start_date>prior_end+1 then 1 else 0 end) over(order by start_date,end_date) grp from periods
 ), windows as (select min(start_date) first_day,max(end_date) last_day from islands group by grp),
 chosen as (select first_day,last_day from windows order by first_day limit 1)
 select first_day,last_day from chosen union all select null::date,p_today-1 where not exists(select 1 from chosen);
$$;
create or replace function app.member_door_window(p_member_id uuid)
returns table(start_date date,end_date date) language sql stable security definer set search_path=public,app,pg_temp as $$
 select * from app.member_door_window_at(p_member_id,(now() at time zone 'Asia/Kolkata')::date);
$$;

-- Deliberately no Name, Group, Privilege, CardNo or Password in an existing-user date update.
-- Firmware capability must be verified separately before dispatch is enabled.
create or replace function app.biometric_validity_text(p_pin text,p_start date,p_end date)
returns text language plpgsql immutable set search_path=app,pg_temp as $$
begin
 if p_pin is null or p_pin !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' or p_end is null then raise exception 'Invalid device dates' using errcode='22023'; end if;
 return 'DATA UPDATE user Pin='||p_pin||E'\tStartTime='||app.biometric_door_date(p_start)||E'\tEndTime='||app.biometric_door_date(p_end);
end $$;

create or replace function app.queue_member_validity(p_member_id uuid,p_serial text default null)
returns integer language plpgsql security definer set search_path=public,app,pg_temp as $$
declare m public.members%rowtype; w record; e public.biometric_device_enrollments%rowtype; d record;
 v_done integer:=0; v_updated integer;
begin
 select * into m from public.members where id=p_member_id;
 if not found or m.deleted_at is not null or not app.smart_access_active(m.organization_id) then return 0; end if;
 select * into w from app.member_door_window(m.id);
 for d in select x.id,x.serial from public.biometric_devices x join public.biometric_device_enrollments i on i.device_id=x.id
   where i.member_id=m.id and i.organization_id=m.organization_id and i.enabled and x.status='active' and x.push_dialect='acc'
     and (p_serial is null or x.serial=upper(btrim(p_serial))) order by x.id
 loop
   perform pg_advisory_xact_lock(hashtextextended('essl-validity:'||d.id::text||':'||m.id::text,0));
   select * into e from public.biometric_device_enrollments where device_id=d.id and member_id=m.id and enabled for update;
   if not found then continue; end if;
   update public.biometric_device_enrollments set desired_valid_from=w.start_date,desired_valid_until=w.end_date,
     desired_validity_revision=desired_validity_revision+case when desired_valid_from is distinct from w.start_date or desired_valid_until is distinct from w.end_date or desired_validity_revision=0 then 1 else 0 end,
     validity_evaluated_at=clock_timestamp() where id=e.id returning * into e;
   -- A queued creation can still use a complete new-user row. Never rewrite an existing one.
   update public.biometric_device_commands set command_text=app.biometric_upsert_text('acc',e.enrollment_id,concat_ws(' ',m.first_name,m.last_name),m.id),
     validity_start_date=w.start_date,validity_end_date=w.end_date,validity_revision=e.desired_validity_revision
     where device_enrollment_id=e.id and kind='upsert_user' and status='queued' and not e.is_present;
   get diagnostics v_updated=row_count;
   if v_updated>0 then v_done:=v_done+1; continue; end if;
   if not e.is_present and not exists(select 1 from public.biometric_device_commands where device_enrollment_id=e.id and kind='upsert_user' and status='sent') then continue; end if;
   if e.confirmed_validity_revision=e.desired_validity_revision and e.validity_confirmed_at is not null then continue; end if;
   update public.biometric_device_commands set command_text=app.biometric_validity_text(e.enrollment_id,w.start_date,w.end_date),
     validity_start_date=w.start_date,validity_end_date=w.end_date,validity_revision=e.desired_validity_revision,
     expires_at=now()+interval '30 days'
     where device_enrollment_id=e.id and kind='set_validity' and status='queued';
   if found then v_done:=v_done+1; continue; end if;
   if exists(select 1 from public.biometric_device_commands where device_enrollment_id=e.id and kind='set_validity'
       and validity_revision=e.desired_validity_revision and (status='sent' or (status in ('failed','expired') and completed_at>now()-interval '30 seconds'))) then continue; end if;
   insert into public.biometric_device_commands(organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at,
     validity_start_date,validity_end_date,validity_revision)
     values(e.organization_id,e.integration_id,e.device_serial,e.id,'set_validity',e.enrollment_id,m.id,
       app.biometric_validity_text(e.enrollment_id,w.start_date,w.end_date),auth.uid(),now()+interval '30 days',w.start_date,w.end_date,e.desired_validity_revision)
     on conflict(integration_id,device_serial,(coalesce(enrollment_id,''))) where kind='set_validity' and status='queued' do nothing;
   v_done:=v_done+1;
 end loop;
 return v_done;
end $$;

create or replace function app.reconcile_biometric_validity(p_device uuid)
returns integer language plpgsql security definer set search_path=public,app,pg_temp as $$
declare r record; n integer:=0;
begin
 for r in select e.member_id,d.serial from public.biometric_device_enrollments e join public.biometric_devices d on d.id=e.device_id
   join public.members m on m.id=e.member_id and m.organization_id=e.organization_id
   where e.device_id=p_device and e.enabled and d.status='active' and d.push_dialect='acc' and m.deleted_at is null
     and (e.validity_evaluated_at is null or e.validity_evaluated_at<now()-interval '5 minutes'
       or (e.validity_evaluated_at at time zone 'Asia/Kolkata')::date<>(now() at time zone 'Asia/Kolkata')::date)
   order by e.validity_evaluated_at nulls first,e.id limit 100
 loop n:=n+app.queue_member_validity(r.member_id,r.serial); end loop;
 return n;
end $$;

create or replace function app.biometric_subscription_validity_sync()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
 begin
   if tg_op<>'INSERT' then perform app.queue_member_validity(old.member_id); end if;
   if tg_op='INSERT' or (tg_op='UPDATE' and new.member_id is distinct from old.member_id) then perform app.queue_member_validity(new.member_id); end if;
 exception when others then raise warning 'Door access update pending; reconciliation will retry.';
 end;
 return null;
end $$;
create or replace function app.biometric_identity_validity_sync()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
 if new.enabled and new.member_id is not null then
   begin perform app.queue_member_validity(new.member_id,new.device_serial);
   exception when others then raise warning 'Door access update pending; reconciliation will retry.'; end;
 end if;
 return null;
end $$;
drop trigger if exists biometric_identity_validity_sync on public.biometric_device_enrollments;
create trigger biometric_identity_validity_sync after insert or update of enabled on public.biometric_device_enrollments
 for each row execute function app.biometric_identity_validity_sync();

create or replace function public.reconcile_member_door_access(p_member_id uuid,p_device_id uuid)
returns integer language plpgsql security definer set search_path=public,app,pg_temp as $$
declare d public.biometric_devices%rowtype;
begin
 select * into d from public.biometric_devices where id=p_device_id and status='active';
 if not found or auth.uid() is null or not app.is_owner_or_staff(d.organization_id)
   or not d.organization_id=any(app.current_user_org_ids()) or not app.smart_access_active(d.organization_id)
   or (not app.is_owner(d.organization_id) and not coalesce(d.branch_id=any(app.current_user_branch_ids()),false))
   or not exists(select 1 from public.members m join public.biometric_device_enrollments e on e.member_id=m.id
     where m.id=p_member_id and m.organization_id=d.organization_id and m.deleted_at is null
       and m.branch_id=any(app.current_user_branch_ids()) and e.device_id=d.id and e.enabled) then
   raise exception 'You cannot update access for this member on this device.' using errcode='42501';
 end if;
 update public.biometric_device_enrollments set validity_evaluated_at=null where device_id=d.id and member_id=p_member_id;
 return app.queue_member_validity(p_member_id,d.serial);
end $$;

create or replace function app.biometric_command_identity_guard()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_identity public.biometric_device_enrollments%rowtype; w record;
begin
  if new.kind in ('info','sync_users') then return new; end if;
  select e.* into v_identity from public.biometric_device_enrollments e
    join public.biometric_devices d on d.id=e.device_id and d.serial=new.device_serial
   where e.organization_id=new.organization_id and e.integration_id=new.integration_id
     and e.enrollment_id=new.enrollment_id and e.member_id=new.member_id
     and (e.enabled or new.kind in ('delete_user','delete_authorization'))
     and d.status='active';
  if not found or (new.device_enrollment_id is not null and new.device_enrollment_id<>v_identity.id) then
    raise exception 'Confirm this member''s ID on this device before sending a command.' using errcode='22023';
  end if;
  new.device_enrollment_id:=v_identity.id;
  if app.biometric_inventory_ready(v_identity.device_id) then
    select r.completed_at,r.command_id into new.inventory_verified_at,new.inventory_read_command_id
      from app.biometric_inventory_reads r where r.device_id=v_identity.device_id;
  end if;
  if new.kind in ('upsert_user','set_validity') then
    if new.kind='upsert_user' and v_identity.is_present then
      raise exception 'This user already exists. Update access without replacing their saved details.' using errcode='22023';
    end if;
    select * into w from app.member_door_window(new.member_id);
    update public.biometric_device_enrollments set desired_valid_from=w.start_date,desired_valid_until=w.end_date,
      desired_validity_revision=desired_validity_revision+case when desired_valid_from is distinct from w.start_date or desired_valid_until is distinct from w.end_date or desired_validity_revision=0 then 1 else 0 end,
      validity_evaluated_at=clock_timestamp() where id=v_identity.id returning * into v_identity;
    new.validity_start_date:=w.start_date;new.validity_end_date:=w.end_date;new.validity_revision:=v_identity.desired_validity_revision;
    if new.kind='set_validity' then new.command_text:=app.biometric_validity_text(new.enrollment_id,w.start_date,w.end_date); end if;
  end if;
  return new;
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

  perform app.reconcile_biometric_validity(v_dev.id);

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
     and (kind<>'set_validity' or app.biometric_validity_supported(v_dev.id))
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
  return v_result;
end $$;

create or replace function public.queue_validity_backfill(p_device_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_dev public.biometric_devices%rowtype;
  v_user record;
  v_count integer := 0;
begin
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner(v_dev.organization_id) then
    raise exception 'Only the owner can do this.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  if v_dev.push_dialect <> 'acc' then
    raise exception 'This device cannot enforce dates; it is in attendance mode.' using errcode = '22023';
  end if;

  for v_user in
    select distinct e.member_id from public.biometric_device_enrollments e
      where e.device_id=v_dev.id and e.enabled and e.is_present and e.member_id is not null
  loop
    v_count := v_count + app.queue_member_validity(v_user.member_id, v_dev.serial);
  end loop;
  return v_count;
end;
$$;

do $permissions$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='app' and p.proname in('biometric_validity_supported','member_door_window_at','member_door_window','biometric_validity_text',
   'queue_member_validity','reconcile_biometric_validity','biometric_subscription_validity_sync','biometric_identity_validity_sync','biometric_command_identity_guard')
 loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature); end loop;
end $permissions$;
revoke all on function public.reconcile_member_door_access(uuid,uuid) from public,anon;
grant execute on function public.reconcile_member_door_access(uuid,uuid) to authenticated;
