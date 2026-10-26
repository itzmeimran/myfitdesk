-- 0135 — A complete, counted, atomically persisted device inventory before writes.
-- Requires 0134. No device commands are queued by applying this migration.
alter table public.biometric_devices
  add column if not exists reported_user_count integer check(reported_user_count between 0 and 100000),
  add column if not exists reported_user_count_at timestamptz;

create table if not exists app.biometric_inventory_reads (
  device_id uuid primary key references public.biometric_devices(id) on delete cascade,
  command_id uuid not null unique references public.biometric_device_commands(id) on delete cascade,
  started_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz,
  status text not null default 'collecting' check(status in ('collecting','complete','failed','stale')),
  expected_count integer check(expected_count between 0 and 100000),
  received_count integer not null default 0,
  error_code text,
  invalidated_by uuid references public.biometric_device_commands(id) on delete set null
);
create table if not exists app.biometric_inventory_read_ids (
  command_id uuid not null references app.biometric_inventory_reads(command_id) on delete cascade,
  enrollment_id text not null check(enrollment_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'),
  primary key(command_id,enrollment_id)
);
alter table app.biometric_inventory_reads enable row level security;
alter table app.biometric_inventory_reads force row level security;
alter table app.biometric_inventory_read_ids enable row level security;
alter table app.biometric_inventory_read_ids force row level security;
revoke all on app.biometric_inventory_reads,app.biometric_inventory_read_ids from public,anon,authenticated,service_role;
alter table public.biometric_device_commands
  add column if not exists inventory_verified_at timestamptz,
  add column if not exists inventory_read_command_id uuid references public.biometric_device_commands(id) on delete set null;

create or replace function app.biometric_inventory_ready(p_device uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
  select exists(select 1 from public.biometric_devices d join app.biometric_inventory_reads r on r.device_id=d.id
    where d.id=p_device and d.status='active' and r.status='complete'
      and d.users_synced_at is not null and d.users_synced_at>=now()-interval '5 minutes'
      and r.completed_at=d.users_synced_at and r.received_count=r.expected_count
      and not exists(select 1 from public.biometric_device_commands c where c.device_serial=d.serial
        and c.integration_id=d.integration_id and c.kind='sync_users' and c.status in ('queued','sent')));
$$;

create or replace function app.invalidate_biometric_inventory(p_device uuid,p_command uuid default null)
returns void language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  perform 1 from public.biometric_devices where id=p_device for key share;
  perform pg_advisory_xact_lock(hashtextextended('essl-inventory:'||p_device::text,0));
  update public.biometric_devices set users_synced_at=null,reported_user_count_at=null where id=p_device;
  update app.biometric_inventory_reads set status=case when status='collecting' then 'failed' else 'stale' end,
    error_code=case when p_command is null then 'device_users_changed' else 'owned_user_write' end,
    invalidated_by=p_command where device_id=p_device;
end $$;

-- A just-created user may not survive a reconnect until a credential is captured. Continue
-- only that exact pre-verified create/authorize/enroll chain, not another queued user's write.
create or replace function app.biometric_write_inventory_allowed(p_command uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
  select exists(select 1 from public.biometric_device_commands c join public.biometric_device_enrollments e on e.id=c.device_enrollment_id
    where c.id=p_command and ((app.biometric_inventory_ready(e.device_id) and exists(
      select 1 from app.biometric_inventory_reads current_read where current_read.device_id=e.device_id
        and ((e.is_present and exists(select 1 from app.biometric_inventory_read_ids i
          where i.command_id=current_read.command_id and i.enrollment_id=e.enrollment_id))
          or (not e.is_present and c.kind in ('upsert_user','delete_user','delete_authorization')
            and not exists(select 1 from app.biometric_inventory_read_ids i
              where i.command_id=current_read.command_id and i.enrollment_id=e.enrollment_id))))) or exists(
      select 1 from app.biometric_inventory_reads r join public.biometric_device_commands previous on previous.id=r.invalidated_by
      where r.device_id=e.device_id and r.status='stale' and r.error_code='owned_user_write'
        and r.command_id=c.inventory_read_command_id and r.completed_at=c.inventory_verified_at
        and previous.device_enrollment_id=c.device_enrollment_id and previous.status='succeeded'
        and previous.completed_at>=now()-interval '2 minutes' and c.created_at<=previous.sent_at
        and ((previous.kind='upsert_user' and c.kind in ('authorize_user','enroll_face','enroll_fingerprint'))
          or (previous.kind='delete_user' and c.kind='delete_authorization')))));
$$;

create or replace function public.invalidate_biometric_device_inventory(p_serial text)
returns void language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_device uuid;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  select id into v_device from public.biometric_devices where serial=upper(btrim(coalesce(p_serial,'')));
  if v_device is not null then perform app.invalidate_biometric_inventory(v_device); end if;
end $$;

create or replace function public.biometric_note_user_count(p_serial text,p_count integer)
returns void language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_dev public.biometric_devices%rowtype;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  if p_count is null or p_count<0 or p_count>100000 then raise exception 'Invalid user count' using errcode='22023'; end if;
  select * into v_dev from public.biometric_devices where serial=upper(btrim(coalesce(p_serial,''))) for key share;
  if not found then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('essl-inventory:'||v_dev.id::text,0));
  if exists(select 1 from app.biometric_inventory_reads where device_id=v_dev.id and expected_count is not null
      and expected_count<>p_count and status in ('collecting','complete')) then
    perform app.invalidate_biometric_inventory(v_dev.id);
  end if;
  update public.biometric_devices set reported_user_count=p_count,reported_user_count_at=clock_timestamp() where id=v_dev.id;
end $$;

create or replace function app.begin_biometric_inventory_read(p_command uuid)
returns void language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_cmd public.biometric_device_commands%rowtype; v_dev public.biometric_devices%rowtype;
begin
  select * into v_cmd from public.biometric_device_commands where id=p_command and kind='sync_users' and status='sent';
  if not found then return; end if;
  select * into v_dev from public.biometric_devices where serial=v_cmd.device_serial
    and organization_id=v_cmd.organization_id and integration_id=v_cmd.integration_id for key share;
  if not found then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('essl-inventory:'||v_dev.id::text,0));
  delete from app.biometric_inventory_reads where device_id=v_dev.id;
  insert into app.biometric_inventory_reads(device_id,command_id,expected_count)
    values(v_dev.id,v_cmd.id,case when v_dev.push_dialect='tna'
      and v_dev.reported_user_count_at>=clock_timestamp()-interval '2 minutes' then v_dev.reported_user_count end);
  update public.biometric_devices set users_synced_at=null where id=v_dev.id;
end $$;

create or replace function public.record_biometric_inventory_ids(p_serial text,p_pins text[],p_device_cmd_id bigint default null)
returns boolean language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_dev public.biometric_devices%rowtype; v_read app.biometric_inventory_reads%rowtype;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  if p_pins is null or cardinality(p_pins)>1000 or exists(select 1 from unnest(p_pins) pin
    where pin is null or pin !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$') then
    raise exception 'Invalid inventory batch' using errcode='22023';
  end if;
  select * into v_dev from public.biometric_devices where serial=upper(btrim(coalesce(p_serial,''))) for key share;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('essl-inventory:'||v_dev.id::text,0));
  select r.* into v_read from app.biometric_inventory_reads r join public.biometric_device_commands c on c.id=r.command_id
    where r.device_id=v_dev.id and r.status='collecting' and c.status='sent' and c.kind='sync_users'
      and c.device_serial=v_dev.serial and c.organization_id=v_dev.organization_id and c.integration_id=v_dev.integration_id
      and ((p_device_cmd_id is not null and c.device_cmd_id=p_device_cmd_id) or (p_device_cmd_id is null and v_dev.push_dialect='tna'))
    for update of r;
  if not found then return false; end if;
  insert into app.biometric_inventory_read_ids(command_id,enrollment_id)
    select distinct v_read.command_id,p from unnest(p_pins) p on conflict do nothing;
  update app.biometric_inventory_reads set received_count=(select count(*) from app.biometric_inventory_read_ids where command_id=v_read.command_id)
    where device_id=v_dev.id;
  if (select received_count from app.biometric_inventory_reads where device_id=v_dev.id)>100000 then
    raise exception 'Too many device users' using errcode='22023';
  end if;
  return true;
end $$;

create or replace function app.finish_biometric_inventory_read(p_command uuid,p_return integer)
returns boolean language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_read app.biometric_inventory_reads%rowtype; v_dev public.biometric_devices%rowtype;
  v_expected integer; v_count integer; v_completed timestamptz;
begin
  select d.* into v_dev from public.biometric_devices d join app.biometric_inventory_reads r on r.device_id=d.id
    where r.command_id=p_command for key share of d;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('essl-inventory:'||v_dev.id::text,0));
  select * into v_read from app.biometric_inventory_reads where command_id=p_command for update;
  if not found or v_read.status<>'collecting' then return false; end if;
  v_expected:=case when v_dev.push_dialect='acc' and p_return>=0 then p_return
    when v_dev.push_dialect='tna' and p_return=0 then v_read.expected_count end;
  select count(*) into v_count from app.biometric_inventory_read_ids where command_id=p_command;
  if v_expected is null or v_expected>100000 or v_expected<>v_count
    or (v_dev.push_dialect='acc' and v_dev.reported_user_count_at>=v_read.started_at-interval '2 minutes'
      and v_dev.reported_user_count<>v_expected) then
    update app.biometric_inventory_reads set status='failed',received_count=v_count,
      expected_count=case when v_expected between 0 and 100000 then v_expected end,
      error_code='incomplete_or_count_mismatch' where command_id=p_command;
    return false;
  end if;
  -- Promote only the complete snapshot, in this same transaction. No partial read becomes authoritative.
  delete from public.biometric_device_users u where u.integration_id=v_dev.integration_id
    and u.organization_id=v_dev.organization_id and u.device_serial=v_dev.serial
    and not exists(select 1 from app.biometric_inventory_read_ids i where i.command_id=p_command and i.enrollment_id=u.enrollment_id);
  insert into public.biometric_device_users(organization_id,integration_id,device_serial,enrollment_id)
    select v_dev.organization_id,v_dev.integration_id,v_dev.serial,i.enrollment_id from app.biometric_inventory_read_ids i where i.command_id=p_command
    on conflict(integration_id,device_serial,enrollment_id) do update set confirmed_at=clock_timestamp();
  insert into public.biometric_enrollment_ids(organization_id,integration_id,enrollment_id,holder,source,origin_device_serial)
    select v_dev.organization_id,v_dev.integration_id,i.enrollment_id,'unassigned','synced',v_dev.serial
      from app.biometric_inventory_read_ids i where i.command_id=p_command on conflict(integration_id,enrollment_id) do nothing;
  -- Absence revokes stale ownership for writes/attendance. A later reappearance cannot silently reactivate it.
  update public.biometric_device_enrollments e set enabled=false,is_present=false,
    face_status='none',face_enrolled_at=null,face_retry_failed_at=null,
    fingerprint_status='none',fingerprint_enrolled_at=null,fingerprint_retry_failed_at=null,card_status='none',card_enrolled_at=null
    where e.device_id=v_dev.id and e.is_present and not exists(select 1 from app.biometric_inventory_read_ids i
      where i.command_id=p_command and i.enrollment_id=e.enrollment_id);
  v_completed:=clock_timestamp();
  update app.biometric_inventory_reads set status='complete',received_count=v_count,expected_count=v_expected,
    completed_at=v_completed,error_code=null where command_id=p_command;
  update public.biometric_devices set users_synced_at=v_completed where id=v_dev.id;
  return true;
end $$;

create or replace function app.ensure_biometric_inventory_read(p_device uuid)
returns uuid language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_dev public.biometric_devices%rowtype; v_id uuid;
begin
  select * into v_dev from public.biometric_devices where id=p_device and status='active';
  if not found or not app.smart_access_active(v_dev.organization_id) then return null; end if;
  select id into v_id from public.biometric_device_commands where device_serial=v_dev.serial and integration_id=v_dev.integration_id
    and kind='sync_users' and status in ('queued','sent') order by created_at limit 1;
  if v_id is not null then return v_id; end if;
  if exists(select 1 from public.biometric_device_commands where device_serial=v_dev.serial and integration_id=v_dev.integration_id
    and kind='sync_users' and status in ('failed','expired') and completed_at>now()-interval '30 seconds') then return null; end if;
  if v_dev.push_dialect='tna' and not exists(select 1 from public.biometric_device_commands where device_serial=v_dev.serial
    and integration_id=v_dev.integration_id and kind='info' and status in ('queued','sent')) then
    insert into public.biometric_device_commands(organization_id,integration_id,device_serial,kind,command_text,requested_by)
      values(v_dev.organization_id,v_dev.integration_id,v_dev.serial,'info',app.biometric_command_text_for('tna','info',null),auth.uid());
  end if;
  insert into public.biometric_device_commands(organization_id,integration_id,device_serial,kind,command_text,requested_by)
    values(v_dev.organization_id,v_dev.integration_id,v_dev.serial,'sync_users',app.biometric_command_text_for(v_dev.push_dialect,'sync_users',null),auth.uid())
    returning id into v_id;
  return v_id;
exception when unique_violation then
  select id into v_id from public.biometric_device_commands where device_serial=v_dev.serial and integration_id=v_dev.integration_id
    and kind='sync_users' and status in ('queued','sent') order by created_at limit 1;
  return v_id;
end $$;

-- Old timestamps did not prove complete persistence. Force the next requested read to establish a verified snapshot.
update public.biometric_devices set users_synced_at=null;

create or replace function app.reset_biometric_inventory_registration()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  if new.serial is distinct from old.serial or new.status is distinct from old.status then
    perform pg_advisory_xact_lock(hashtextextended('essl-inventory:'||old.id::text,0));
    delete from app.biometric_inventory_reads where device_id=old.id;
    new.users_synced_at:=null;
    new.reported_user_count_at:=null;
  end if;
  return new;
end $$;
drop trigger if exists reset_biometric_inventory_registration on public.biometric_devices;
create trigger reset_biometric_inventory_registration before update of serial,status on public.biometric_devices
  for each row execute function app.reset_biometric_inventory_registration();

-- Readiness is checked at both queueing and actual dispatch.

create or replace function app.biometric_command_identity_guard()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_identity public.biometric_device_enrollments%rowtype;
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
  return new;
end $$;

create or replace function public.queue_biometric_command(
  p_kind text,
  p_device_id uuid,
  p_member_id uuid default null,
  p_finger_id integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text;
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_ledger public.biometric_device_enrollments%rowtype;
  v_preferred_source text;
  v_number bigint;
  v_enrollment text;
  v_text text;
  v_id uuid;
  v_credential text := app.biometric_credential_of(p_kind);
begin
  if p_kind not in ('info', 'sync_users', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint') then
    raise exception 'Unsupported command' using errcode = '22023';
  end if;
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  v_serial := v_dev.serial;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_dev.organization_id) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  -- Staff reach only the devices of their own branches.
  if not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;

  if p_kind in ('upsert_user','enroll_face','enroll_fingerprint') and not app.biometric_inventory_ready(v_dev.id) then
    raise exception 'MyFitDesk is reading the complete user list on this device. Try again in a minute.' using errcode='55000';
  end if;
  if p_kind = 'info' then
    if not app.is_owner(v_dev.organization_id) then
      raise exception 'Only the owner can read device information.' using errcode = '42501';
    end if;
    v_text := app.biometric_command_text_for(v_dev.push_dialect, 'info', null);
  elsif p_kind = 'sync_users' then
    return app.ensure_biometric_inventory_read(v_dev.id);
  else
    select * into v_member from public.members where id = p_member_id;
    if not found or v_member.deleted_at is not null or v_member.organization_id <> v_dev.organization_id then
      raise exception 'Member not found.' using errcode = 'P0002';
    end if;
    if not (v_member.branch_id = any (app.current_user_branch_ids())) then
      raise exception 'You cannot enroll this member.' using errcode = '42501';
    end if;

    -- Ownership is local to this device; a preferred gym ID is only a starting number.
    perform pg_advisory_xact_lock(hashtextextended('essl-identity:'||v_dev.id::text,0));
    select * into v_ledger from public.biometric_device_enrollments
      where device_id=v_dev.id and member_id=p_member_id for update;
    if found then
      if not v_ledger.enabled then
        raise exception 'Link this member to this device again before enrolling.' using errcode='22023';
      end if;
      v_enrollment:=v_ledger.enrollment_id;
    else
      -- A known gym ID never bypasses reading a different device first.
      if v_dev.users_synced_at is null or v_dev.users_synced_at<now()-interval '12 hours'
        or exists(select 1 from public.biometric_device_commands c where c.integration_id=v_dev.integration_id
          and c.device_serial=v_serial and c.kind='sync_users' and c.status in ('queued','sent')) then
        raise exception 'MyFitDesk is reading the users on this device. Try again in a minute.' using errcode='55000';
      end if;
      select e.essl_enrollment_id,l.source into v_enrollment,v_preferred_source
        from public.member_biometric_enrollments e join public.biometric_enrollment_ids l
          on l.integration_id=e.integration_id and l.enrollment_id=e.essl_enrollment_id
        where e.integration_id=v_dev.integration_id and e.member_id=p_member_id;
      if v_enrollment is null then
        v_enrollment:=(public.allocate_biometric_enrollment(p_member_id,p_device_id)->>'enrollment_id');
        v_preferred_source:='allocated';
      end if;
      if v_preferred_source<>'allocated' then
        raise exception 'Link the member to their ID on this device before enrolling.' using errcode='22023';
      end if;
      if exists(select 1 from public.biometric_device_users u where u.integration_id=v_dev.integration_id
          and u.device_serial=v_serial and u.enrollment_id=v_enrollment)
        or exists(select 1 from public.biometric_device_enrollments e where e.device_id=v_dev.id and e.enrollment_id=v_enrollment) then
        -- The preferred number belongs to somebody on this device. Reserve a different free PIN.
        with taken as (
          select u.enrollment_id as pin from public.biometric_device_users u
            where u.integration_id=v_dev.integration_id and u.device_serial=v_serial
          union select e.enrollment_id from public.biometric_device_enrollments e where e.device_id=v_dev.id
        ), candidates as (
          select 1::bigint n union select pin::bigint+1 from taken where pin ~ '^[0-9]{1,9}$'
        ) select min(n) into v_number from candidates where n between 1 and 999999999
            and not exists(select 1 from taken where pin=n::text);
        if v_number is null then raise exception 'No free device IDs are left.' using errcode='53400'; end if;
        v_enrollment:=v_number::text;
      end if;
      insert into public.biometric_device_enrollments
        (device_id,device_serial,organization_id,integration_id,enrollment_id,member_id,source,confirmed_by)
        values(v_dev.id,v_serial,v_dev.organization_id,v_dev.integration_id,v_enrollment,p_member_id,'allocated',auth.uid())
        returning * into v_ledger;
    end if;

    -- upsert_user blanks the card, password and validity of an existing user, so it is only for IDs
    -- MyFitDesk created. Biometric enrollment only changes the biometrics of the person who holds the ID.
    if p_kind = 'upsert_user' and v_ledger.source <> 'allocated' then
      raise exception 'That ID already exists on the device, so MyFitDesk will not overwrite its details.' using errcode = '22023';
    end if;
    if p_kind = 'upsert_user' then
      v_text := app.biometric_upsert_text(v_dev.push_dialect, v_enrollment,
        concat_ws(' ', v_member.first_name, v_member.last_name), p_member_id);
    else
      v_text := app.biometric_command_text_for(
        v_dev.push_dialect, p_kind, v_enrollment,
        concat_ws(' ', v_member.first_name, v_member.last_name), p_finger_id);
    end if;

    -- A user MyFitDesk created has to exist on the device before it can be enrolled, so the first
    -- enrollment on a device queues the user first (and, on a door-control device, the permission to
    -- open the door). The queue runs them in order, one at a time.
    if p_kind in ('enroll_face', 'enroll_fingerprint') and v_ledger.source = 'allocated'
       and not v_ledger.is_present
       and not exists (
         select 1 from public.biometric_device_commands c
          where c.integration_id = v_dev.integration_id and c.device_serial = v_serial
            and c.kind = 'upsert_user' and c.enrollment_id = v_enrollment and c.status in ('queued', 'sent')) then
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'upsert_user', v_enrollment, p_member_id,
              app.biometric_upsert_text(v_dev.push_dialect, v_enrollment, concat_ws(' ', v_member.first_name, v_member.last_name), p_member_id),
              auth.uid());
      if v_dev.push_dialect = 'acc' then
        begin
          insert into public.biometric_device_commands
            (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
          values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
                  app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
        exception when unique_violation then
          null; -- already waiting
        end;
      end if;
    end if;
  end if;

  begin
    insert into public.biometric_device_commands
      (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
    values (v_dev.organization_id, v_dev.integration_id, v_serial, p_kind, v_enrollment, p_member_id, v_text, auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'That is already waiting for the device.' using errcode = '23505';
  end;

  -- Creating a person on its own (no enrollment after it) still needs the door permission.
  if p_kind = 'upsert_user' and v_dev.push_dialect = 'acc' then
    begin
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
              app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
    exception when unique_violation then
      null;
    end;
  end if;

  if v_credential is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_enrollment, v_credential, 'pending');
  end if;
  return v_id;
end;
$$;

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

create or replace function public.complete_biometric_command(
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
  if app.biometric_inventory_ready(v_dev.id) then return false; end if;
  return app.ensure_biometric_inventory_read(v_dev.id) is not null;
end;
$$;

create or replace function public.biometric_note_device_ids(p_serial text, p_pins text[], p_source text default 'discovered')
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_added integer := 0;
  v_new_ids boolean;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found or p_pins is null then
    return 0;
  end if;
  if p_source not in ('discovered', 'synced') then
    raise exception 'Unknown source' using errcode = '22023';
  end if;
  if coalesce(array_length(p_pins, 1), 0) > 1000 then
    raise exception 'At most 1000 IDs per call' using errcode = '22023';
  end if;

  select exists(select 1 from unnest(p_pins) p where btrim(p) ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
    and not exists(select 1 from public.biometric_device_users u where u.integration_id=v_dev.integration_id
      and u.device_serial=v_serial and u.enrollment_id=btrim(p))) into v_new_ids;
  with ins as (
    insert into public.biometric_enrollment_ids
      (organization_id, integration_id, enrollment_id, holder, source, origin_device_serial)
    select distinct v_dev.organization_id, v_dev.integration_id, btrim(p), 'unassigned', p_source, v_serial
      from unnest(p_pins) p
     where btrim(p) ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
    on conflict (integration_id, enrollment_id) do nothing
    returning 1
  )
  select count(*) into v_added from ins;

  -- This device holds every one of these IDs, new to the ledger or not.
  insert into public.biometric_device_users (organization_id, integration_id, device_serial, enrollment_id)
  select distinct v_dev.organization_id, v_dev.integration_id, v_serial, btrim(p)
    from unnest(p_pins) p
   where btrim(p) ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
  on conflict (integration_id, device_serial, enrollment_id) do update set confirmed_at = now();
  if v_new_ids then perform app.invalidate_biometric_inventory(v_dev.id); end if;
  return v_added;
end;
$$;

-- Private helpers are not callable through client roles. Receiver RPCs require service role.
do $permissions$
declare f record;
begin
  for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='app' and p.proname in ('biometric_inventory_ready','invalidate_biometric_inventory',
      'biometric_write_inventory_allowed','begin_biometric_inventory_read','finish_biometric_inventory_read',
      'ensure_biometric_inventory_read','reset_biometric_inventory_registration','biometric_command_identity_guard')
  loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature); end loop;
end $permissions$;
revoke all on function public.invalidate_biometric_device_inventory(text),public.biometric_note_user_count(text,integer),
  public.record_biometric_inventory_ids(text,text[],bigint) from public,anon,authenticated;
grant execute on function public.invalidate_biometric_device_inventory(text),public.biometric_note_user_count(text,integer),
  public.record_biometric_inventory_ids(text,text[],bigint) to service_role;
