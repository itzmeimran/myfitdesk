-- 0134 — Device-specific PIN ownership. Requires 0133 and its prerequisites.
-- The gym ledger remains a preferred readable ID, never proof of ownership on another device.
-- Unknown device inventory stays in biometric_device_users; only confirmed person/device links
-- belong here. No template is stored. This migration queues no device writes.

do $$ begin
  if not exists(select 1 from pg_constraint where conrelid='public.biometric_devices'::regclass
    and conname='biometric_devices_identity_scope_key') then
    alter table public.biometric_devices add constraint biometric_devices_identity_scope_key
      unique(id,organization_id,integration_id,serial);
  end if;
end $$;

create table if not exists public.biometric_device_enrollments (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null,
  device_serial text not null,
  organization_id uuid not null,
  integration_id uuid not null,
  enrollment_id text not null check(enrollment_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'),
  member_id uuid,
  staff_membership_id uuid references public.staff_memberships(id) on delete restrict,
  source text not null check(source in ('allocated','manual','legacy')),
  enabled boolean not null default true,
  is_present boolean not null default false,
  confirmed_at timestamptz not null default now(),
  confirmed_by uuid references auth.users(id) on delete set null,
  face_status text not null default 'none' check(face_status in ('none','pending','awaiting_device','enrolled','failed')),
  face_enrolled_at timestamptz,
  face_retry_failed_at timestamptz,
  fingerprint_status text not null default 'none' check(fingerprint_status in ('none','pending','awaiting_device','enrolled','failed')),
  fingerprint_enrolled_at timestamptz,
  fingerprint_retry_failed_at timestamptz,
  card_status text not null default 'none' check(card_status in ('none','pending','awaiting_device','enrolled','failed')),
  card_enrolled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check(num_nonnulls(member_id,staff_membership_id)=1),
  unique(device_id,enrollment_id),
  foreign key(device_id,organization_id,integration_id,device_serial)
    references public.biometric_devices(id,organization_id,integration_id,serial)
    on update cascade on delete cascade,
  foreign key(member_id,organization_id) references public.members(id,organization_id) on delete restrict
);
create unique index if not exists biometric_device_enrollments_member_key
  on public.biometric_device_enrollments(device_id,member_id) where member_id is not null;
create unique index if not exists biometric_device_enrollments_staff_key
  on public.biometric_device_enrollments(device_id,staff_membership_id) where staff_membership_id is not null;
create index if not exists biometric_device_enrollments_member_idx on public.biometric_device_enrollments(member_id);

alter table public.biometric_device_enrollments enable row level security;
alter table public.biometric_device_enrollments force row level security;
revoke all on public.biometric_device_enrollments from public,anon,authenticated;
grant select on public.biometric_device_enrollments to authenticated;
grant all on public.biometric_device_enrollments to service_role;
create or replace function app.can_read_biometric_device(p_device uuid,p_org uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
  select auth.uid() is not null and p_org=any(app.current_user_org_ids())
    and exists(select 1 from public.biometric_devices d where d.id=p_device and d.organization_id=p_org
      and (app.is_owner(p_org) or d.branch_id=any(app.current_user_branch_ids())));
$$;
drop policy if exists biometric_device_enrollments_read on public.biometric_device_enrollments;
create policy biometric_device_enrollments_read on public.biometric_device_enrollments for select to authenticated
  using(organization_id=any(app.current_user_org_ids()) and app.smart_access_active(organization_id)
    and (app.is_owner(organization_id)
      or (exists(select 1 from public.members m where m.id=member_id)
        and app.can_read_biometric_device(device_id,organization_id))
      or exists(select 1 from public.staff_memberships s where s.id=staff_membership_id and s.user_id=auth.uid())));

create or replace function app.biometric_device_enrollment_guard()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  if tg_op='UPDATE' and (new.device_id is distinct from old.device_id
    or new.organization_id is distinct from old.organization_id or new.integration_id is distinct from old.integration_id
    or new.enrollment_id is distinct from old.enrollment_id or new.member_id is distinct from old.member_id
    or new.staff_membership_id is distinct from old.staff_membership_id) then
    raise exception 'A device identity cannot be reassigned to another person.' using errcode='42501';
  end if;
  if new.staff_membership_id is not null and not exists(select 1 from public.staff_memberships s
    where s.id=new.staff_membership_id and s.organization_id=new.organization_id) then
    raise exception 'Staff member is not in this gym.' using errcode='42501';
  end if;
  return new;
end $$;
drop trigger if exists biometric_device_enrollment_guard on public.biometric_device_enrollments;
create trigger biometric_device_enrollment_guard before insert or update on public.biometric_device_enrollments
  for each row execute function app.biometric_device_enrollment_guard();
drop trigger if exists set_updated_at on public.biometric_device_enrollments;
create trigger set_updated_at before update on public.biometric_device_enrollments
  for each row execute function app.set_updated_at();
drop trigger if exists audit_biometric_device_enrollments on public.biometric_device_enrollments;
create trigger audit_biometric_device_enrollments after insert or update of enabled on public.biometric_device_enrollments
  for each row execute function app.write_audit();

-- Carry forward only a unique device holding this PIN and a person in that same branch.
-- A multi-device PIN is deliberately not inferred from a gym-wide ledger row.
insert into public.biometric_device_enrollments
  (device_id,device_serial,organization_id,integration_id,enrollment_id,member_id,staff_membership_id,source,is_present,
   face_status,face_enrolled_at,face_retry_failed_at,fingerprint_status,fingerprint_enrolled_at,fingerprint_retry_failed_at,
   card_status,card_enrolled_at)
select d.id,d.serial,d.organization_id,d.integration_id,u.enrollment_id,l.member_id,l.staff_membership_id,
       case when l.source='allocated' then 'allocated' else 'legacy' end,true,
       l.face_status,l.face_enrolled_at,l.face_retry_failed_at,l.fingerprint_status,l.fingerprint_enrolled_at,l.fingerprint_retry_failed_at,
       l.card_status,l.card_enrolled_at
  from public.biometric_device_users u
  join public.biometric_devices d on d.serial=u.device_serial and d.integration_id=u.integration_id and d.organization_id=u.organization_id
  join public.biometric_enrollment_ids l on l.integration_id=u.integration_id and l.enrollment_id=u.enrollment_id
 where l.holder in ('member','staff')
   and u.confirmed_at>=d.created_at
   and not exists(select 1 from public.biometric_device_commands c where c.integration_id=u.integration_id
     and c.enrollment_id=u.enrollment_id and c.device_serial<>u.device_serial
     and c.kind in ('upsert_user','enroll_face','enroll_fingerprint') and c.status in ('sent','succeeded','failed','expired'))
   and (select count(*) from public.biometric_device_users x join public.biometric_devices xd
     on xd.serial=x.device_serial and xd.integration_id=x.integration_id and xd.organization_id=x.organization_id
     where x.integration_id=u.integration_id and x.enrollment_id=u.enrollment_id)=1
   and ((l.member_id is not null and exists(select 1 from public.members m
       where m.id=l.member_id and m.organization_id=d.organization_id and m.branch_id=d.branch_id and m.deleted_at is null))
     or (l.staff_membership_id is not null and exists(select 1 from public.staff_memberships s
       where s.id=l.staff_membership_id and s.organization_id=d.organization_id and (s.branch_id is null or s.branch_id=d.branch_id))))
on conflict do nothing;

alter table public.biometric_device_commands add column if not exists device_enrollment_id uuid
  references public.biometric_device_enrollments(id) on delete set null;
update public.biometric_device_commands c set device_enrollment_id=e.id
  from public.biometric_device_enrollments e
 where c.device_enrollment_id is null and c.integration_id=e.integration_id and c.organization_id=e.organization_id
   and c.device_serial=e.device_serial and c.enrollment_id=e.enrollment_id and c.member_id=e.member_id
   and c.status in ('queued','sent')
   and c.created_at>=(select d.created_at from public.biometric_devices d where d.id=e.device_id);

update public.biometric_device_enrollments e set face_status=case when face_enrolled_at is not null then 'enrolled' else 'none' end
  where face_status in ('pending','awaiting_device') and not exists(select 1 from public.biometric_device_commands c
    where c.device_enrollment_id=e.id and c.kind='enroll_face' and c.status in ('queued','sent'));
update public.biometric_device_enrollments e set fingerprint_status=case when fingerprint_enrolled_at is not null then 'enrolled' else 'none' end
  where fingerprint_status in ('pending','awaiting_device') and not exists(select 1 from public.biometric_device_commands c
    where c.device_enrollment_id=e.id and c.kind='enroll_fingerprint' and c.status in ('queued','sent'));

alter table public.member_attendance_events
  add column if not exists biometric_device_id uuid references public.biometric_devices(id) on delete set null,
  add column if not exists recorded_branch_id uuid references public.branches(id) on delete set null;
alter table public.staff_attendance_events
  add column if not exists biometric_device_id uuid references public.biometric_devices(id) on delete set null,
  add column if not exists recorded_branch_id uuid references public.branches(id) on delete set null;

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
  return new;
end $$;
drop trigger if exists biometric_command_identity_guard on public.biometric_device_commands;
create trigger biometric_command_identity_guard before insert on public.biometric_device_commands
  for each row execute function app.biometric_command_identity_guard();

-- An old gym-wide unlink must not silently leave the new identity enabled for attendance/commands.
create or replace function app.biometric_unlink_device_identities()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  update public.biometric_device_enrollments set enabled=false
   where integration_id=old.integration_id and member_id=old.member_id;
  update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The member was unlinked.'
   where integration_id=old.integration_id and member_id=old.member_id and status='queued'
     and kind not in ('delete_user','delete_authorization');
  return null;
end $$;
drop trigger if exists biometric_unlink_device_identities on public.member_biometric_enrollments;
create trigger biometric_unlink_device_identities after delete on public.member_biometric_enrollments
  for each row execute function app.biometric_unlink_device_identities();

create or replace function app.biometric_unlink_staff_device_identities()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  update public.biometric_device_enrollments set enabled=false
    where integration_id=old.integration_id and staff_membership_id=old.staff_membership_id;
  return null;
end $$;
drop trigger if exists biometric_unlink_staff_device_identities on public.staff_biometric_enrollments;
create trigger biometric_unlink_staff_device_identities after delete on public.staff_biometric_enrollments
  for each row execute function app.biometric_unlink_staff_device_identities();

create or replace function public.link_staff_device_enrollment(p_membership_id uuid,p_device_id uuid,p_enrollment_id text)
returns uuid language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_dev public.biometric_devices%rowtype; v_staff public.staff_memberships%rowtype;
  v_existing public.biometric_device_enrollments%rowtype; v_id uuid; v_number bigint;
begin
  select * into v_dev from public.biometric_devices where id=p_device_id;
  select * into v_staff from public.staff_memberships where id=p_membership_id;
  if v_dev.id is null or v_staff.id is null or v_staff.organization_id<>v_dev.organization_id or auth.uid() is null
    or not(v_dev.organization_id=any(app.current_user_org_ids())) or not app.is_owner(v_dev.organization_id)
    or v_dev.status<>'active' or not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Only the gym owner can link this team member to this device.' using errcode='42501';
  end if;
  if p_enrollment_id is null or p_enrollment_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
    or not exists(select 1 from public.biometric_device_users u where u.integration_id=v_dev.integration_id
      and u.organization_id=v_dev.organization_id and u.device_serial=v_dev.serial and u.enrollment_id=p_enrollment_id) then
    raise exception 'That ID has not been read from this device.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('essl-identity:'||v_dev.id::text,0));
  select * into v_existing from public.biometric_device_enrollments where device_id=v_dev.id and enrollment_id=p_enrollment_id for update;
  if found then
    if v_existing.staff_membership_id is distinct from p_membership_id then
      raise exception 'That ID belongs to someone else on this device.' using errcode='23505';
    end if;
    update public.biometric_device_enrollments set enabled=true,is_present=true,confirmed_at=now(),confirmed_by=auth.uid()
      where id=v_existing.id returning id into v_id;
  else
    insert into public.biometric_device_enrollments(device_id,device_serial,organization_id,integration_id,enrollment_id,staff_membership_id,source,is_present,confirmed_by)
      values(v_dev.id,v_dev.serial,v_dev.organization_id,v_dev.integration_id,p_enrollment_id,p_membership_id,'manual',true,auth.uid()) returning id into v_id;
  end if;
  if not exists(select 1 from public.staff_biometric_enrollments where integration_id=v_dev.integration_id and staff_membership_id=p_membership_id) then
    perform 1 from public.biometric_integrations where id=v_dev.integration_id for update;
    with taken as(select enrollment_number n from public.biometric_enrollment_ids where integration_id=v_dev.integration_id and enrollment_number is not null),
      candidates as(select 1::bigint n union select n+1 from taken)
      select min(n) into v_number from candidates c where n between 1 and 999999999 and not exists(select 1 from taken t where t.n=c.n);
    if v_number is null then raise exception 'No enrollment references are left.' using errcode='53400'; end if;
    insert into public.staff_biometric_enrollments(organization_id,staff_membership_id,integration_id,essl_enrollment_id)
      values(v_dev.organization_id,p_membership_id,v_dev.integration_id,v_number::text);
  end if;
  return v_id;
end $$;

create or replace function public.link_member_device_enrollment(p_member_id uuid,p_device_id uuid,p_enrollment_id text)
returns uuid language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_member public.members%rowtype; v_dev public.biometric_devices%rowtype; v_id uuid; v_existing public.biometric_device_enrollments%rowtype;
begin
  select * into v_member from public.members where id=p_member_id and deleted_at is null;
  select * into v_dev from public.biometric_devices where id=p_device_id;
  if v_member.id is null or v_dev.id is null or v_member.organization_id<>v_dev.organization_id or v_dev.status<>'active'
    or auth.uid() is null or not(v_dev.organization_id=any(app.current_user_org_ids()))
    or not app.is_owner_or_staff(v_dev.organization_id) or not app.smart_access_active(v_dev.organization_id)
    or not(v_member.branch_id=any(app.current_user_branch_ids()))
    or (not app.is_owner(v_dev.organization_id) and not(v_dev.branch_id=any(app.current_user_branch_ids()))) then
    raise exception 'You cannot link this member to this device.' using errcode='42501';
  end if;
  if p_enrollment_id is null or p_enrollment_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
    or not exists(select 1 from public.biometric_device_users u where u.integration_id=v_dev.integration_id
      and u.organization_id=v_dev.organization_id and u.device_serial=v_dev.serial and u.enrollment_id=p_enrollment_id) then
    raise exception 'That ID has not been read from this device.' using errcode='22023';
  end if;
  -- Same per-device lock as reservation: concurrent link/create cannot claim the same PIN.
  perform pg_advisory_xact_lock(hashtextextended('essl-identity:'||v_dev.id::text,0));
  select * into v_existing from public.biometric_device_enrollments where device_id=v_dev.id and enrollment_id=p_enrollment_id for update;
  if found then
    if v_existing.member_id is distinct from p_member_id then
      raise exception 'That ID belongs to someone else on this device.' using errcode='23505';
    end if;
    update public.biometric_device_enrollments set enabled=true,is_present=true,confirmed_at=now(),confirmed_by=auth.uid()
      where id=v_existing.id returning id into v_id;
  else
    insert into public.biometric_device_enrollments(device_id,device_serial,organization_id,integration_id,enrollment_id,member_id,source,is_present,confirmed_by)
      values(v_dev.id,v_dev.serial,v_dev.organization_id,v_dev.integration_id,p_enrollment_id,p_member_id,'manual',true,auth.uid()) returning id into v_id;
  end if;
  -- Keep a preferred readable gym ID for legacy forms; it is not the PIN on this device.
  if not exists(select 1 from public.member_biometric_enrollments where member_id=p_member_id and integration_id=v_dev.integration_id) then
    perform public.allocate_biometric_enrollment(p_member_id,p_device_id);
  end if;
  return v_id;
end $$;

create or replace function public.list_unassigned_device_enrollments(p_member_id uuid default null,p_org uuid default null)
returns table(device_id uuid,device_label text,device_serial text,enrollment_id text,first_seen_at timestamptz)
language plpgsql stable security definer set search_path=public,app,pg_temp as $$
begin
  if auth.uid() is null or (p_member_id is null and p_org is null) then return; end if;
  return query select d.id,coalesce(d.label,'Device '||right(d.serial,4)),d.serial,u.enrollment_id,u.confirmed_at
    from public.biometric_device_users u
    join public.biometric_devices d on d.serial=u.device_serial and d.integration_id=u.integration_id and d.organization_id=u.organization_id
   where d.status='active' and d.organization_id=any(app.current_user_org_ids()) and app.smart_access_active(d.organization_id)
     and (p_org is null or d.organization_id=p_org)
     and app.is_owner_or_staff(d.organization_id)
     and (app.is_owner(d.organization_id) or d.branch_id=any(app.current_user_branch_ids()))
     and (p_member_id is null or exists(select 1 from public.members m where m.id=p_member_id
       and m.organization_id=d.organization_id and m.deleted_at is null and m.branch_id=any(app.current_user_branch_ids())))
     and (not exists(select 1 from public.biometric_device_enrollments e where e.device_id=d.id and e.enrollment_id=u.enrollment_id)
       or (p_member_id is not null and exists(select 1 from public.biometric_device_enrollments e
         where e.device_id=d.id and e.enrollment_id=u.enrollment_id and e.member_id=p_member_id and not e.enabled)))
   order by u.confirmed_at desc,d.id,u.enrollment_id limit 200;
end $$;

-- Device-specific queue, results and attendance. Historical migrations are unchanged.

create or replace function app.biometric_set_device_credential(
  p_device uuid,
  p_enrollment_id text,
  p_credential text,
  p_status text,
  p_stamp boolean default false
)
returns void
language sql
set search_path = public, app, pg_temp
as $$
  update public.biometric_device_enrollments
     set face_status = case when p_credential = 'face'
           then case when p_status = 'failed' and face_enrolled_at is not null then 'enrolled' else p_status end
           else face_status end,
         face_enrolled_at = case when p_credential = 'face' and p_stamp then now() else face_enrolled_at end,
         face_retry_failed_at = case when p_credential = 'face'
           then case when p_status = 'failed' and face_enrolled_at is not null then now()
                     when p_status = 'pending' or p_stamp then null
                     else face_retry_failed_at end
           else face_retry_failed_at end,
         fingerprint_status = case when p_credential = 'fingerprint'
           then case when p_status = 'failed' and fingerprint_enrolled_at is not null then 'enrolled' else p_status end
           else fingerprint_status end,
         fingerprint_enrolled_at = case when p_credential = 'fingerprint' and p_stamp then now() else fingerprint_enrolled_at end,
         fingerprint_retry_failed_at = case when p_credential = 'fingerprint'
           then case when p_status = 'failed' and fingerprint_enrolled_at is not null then now()
                     when p_status = 'pending' or p_stamp then null
                     else fingerprint_retry_failed_at end
           else fingerprint_retry_failed_at end
   where device_id = p_device and enrollment_id = p_enrollment_id;
$$;

create or replace function app.biometric_revert_device_credential(p_device uuid, p_enrollment_id text, p_credential text)
returns void
language sql
set search_path = public, app, pg_temp
as $$
  update public.biometric_device_enrollments
     set face_status = case when p_credential = 'face'
           then case when face_enrolled_at is not null then 'enrolled' else 'none' end else face_status end,
         fingerprint_status = case when p_credential = 'fingerprint'
           then case when fingerprint_enrolled_at is not null then 'enrolled' else 'none' end else fingerprint_status end
   where device_id = p_device and enrollment_id = p_enrollment_id;
$$;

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

  if p_kind = 'info' then
    if not app.is_owner(v_dev.organization_id) then
      raise exception 'Only the owner can read device information.' using errcode = '42501';
    end if;
    v_text := app.biometric_command_text_for(v_dev.push_dialect, 'info', null);
  elsif p_kind = 'sync_users' then
    -- Reading the device's users changes nothing on it, so staff of the branch may ask.
    v_text := app.biometric_command_text_for(v_dev.push_dialect, 'sync_users', null);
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

  update public.biometric_device_commands
     set status = 'sent', sent_at = now(), attempts = attempts + 1
   where id = v_cmd.id;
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
    update public.biometric_devices set users_synced_at = now() where serial = v_serial;
  end if;

  return jsonb_build_object('found', true, 'status', case when v_ok then 'succeeded' else 'failed' end, 'changed', true);
end;
$$;

create or replace function public.cancel_biometric_command(p_command_id uuid)
returns void
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_cmd public.biometric_device_commands%rowtype;
begin
  select * into v_cmd from public.biometric_device_commands where id = p_command_id for update;
  if not found
     or auth.uid() is null
     or not (v_cmd.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_cmd.organization_id)
     or (not app.is_owner(v_cmd.organization_id) and not exists(select 1 from public.biometric_devices d
       where d.serial=v_cmd.device_serial and d.organization_id=v_cmd.organization_id
         and d.branch_id=any(app.current_user_branch_ids()))) then
    raise exception 'Command not found.' using errcode = '42501';
  end if;
  if v_cmd.status <> 'queued' then
    raise exception 'Only a command the device has not picked up yet can be cancelled.' using errcode = '22023';
  end if;
  update public.biometric_device_commands set status = 'cancelled', completed_at = now() where id = v_cmd.id;
  if app.biometric_credential_of(v_cmd.kind) is not null then
    perform app.biometric_revert_device_credential((select device_id from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id), v_cmd.enrollment_id, app.biometric_credential_of(v_cmd.kind));
  end if;
end;
$$;

create or replace function public.authorize_biometric_handback(p_serial text, p_pin text)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_id uuid;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_pin is null or p_pin !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then return null; end if;
  -- Capture may be posted just before or just after its command result. Both are allowed, but
  -- only for the exact linked device/PIN/member and once for that attempt. Failed/cancelled,
  -- old, archived-member and inactive-device attempts cannot authorize a template write.
  update public.biometric_device_commands c
     set handback_authorized_at = clock_timestamp()
   where c.id = (
     select q.id from public.biometric_device_commands q
       join public.biometric_devices d on d.serial = q.device_serial
         and d.integration_id = q.integration_id and d.organization_id = q.organization_id
       join public.members m on m.id = q.member_id and m.organization_id = q.organization_id
       join public.biometric_device_enrollments l on l.id=q.device_enrollment_id and l.device_id=d.id
         and l.integration_id=q.integration_id and l.enrollment_id=q.enrollment_id and l.member_id=q.member_id and l.enabled
      where d.serial = upper(btrim(coalesce(p_serial, ''))) and d.status = 'active' and d.push_dialect = 'acc'
        and app.smart_access_active(d.organization_id) and m.deleted_at is null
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
$$;

create or replace function public.ingest_biometric_attendance(
  p_integration_id uuid,
  p_events jsonb,
  p_covered_until timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_int public.biometric_integrations%rowtype;
  v_job uuid;
  v_event jsonb;
  v_total integer := 0;
  v_accepted integer := 0;
  v_duplicates integer := 0;
  v_failed integer := 0;
  v_enrollment text;
  v_ts_text text;
  v_ts timestamptz;
  v_type text;
  v_member uuid;
  v_staff uuid;
  v_reason text;
  v_device public.biometric_devices%rowtype;
  v_device_serial text;
  v_rows integer;
  v_status text;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_events is null or jsonb_typeof(p_events) <> 'array' then
    raise exception 'events must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_events) > 1000 then
    raise exception 'At most 1000 events per request' using errcode = '22023';
  end if;

  select * into v_int from public.biometric_integrations where id = p_integration_id for update;
  if not found then
    raise exception 'Unknown integration' using errcode = 'P0002';
  end if;
  if not v_int.is_enabled
     or v_int.configuration_status not in ('connected', 'verified')
     or not app.smart_access_entitled(v_int.organization_id) then
    raise exception 'Integration is not accepting events' using errcode = 'P0001';
  end if;

  insert into public.biometric_sync_jobs (organization_id, integration_id, sync_type, status, started_at)
  values (v_int.organization_id, v_int.id, 'attendance_push', 'running', now())
  returning id into v_job;

  for v_event in select value from jsonb_array_elements(p_events) loop
    v_total := v_total + 1;
    v_reason := null;
    v_member := null;
    v_staff := null;
    v_enrollment := btrim(coalesce(v_event ->> 'enrollment_id', ''));
    v_ts_text := btrim(coalesce(v_event ->> 'timestamp', ''));
    v_type := coalesce(nullif(v_event ->> 'type', ''), 'unknown');

    if v_enrollment = '' then
      v_reason := 'missing_enrollment_id';
    elsif v_ts_text !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$' then
      v_reason := 'timestamp_needs_utc_offset';
    elsif v_type not in ('check_in', 'check_out', 'unknown') then
      v_reason := 'unknown_event_type';
    else
      begin
        v_ts := v_ts_text::timestamptz;
      exception when others then
        v_reason := 'invalid_timestamp';
      end;
      if v_reason is null and v_ts > now() + interval '10 minutes' then
        v_reason := 'future_timestamp';
      end if;
    end if;

    if v_reason is null then
      v_device_serial:=upper(btrim(coalesce(v_event->>'device_id','')));
      select * into v_device from public.biometric_devices where serial=v_device_serial
        and integration_id=v_int.id and organization_id=v_int.organization_id;
      if v_device.id is not null then
        select e.member_id,e.staff_membership_id into v_member,v_staff
          from public.biometric_device_enrollments e
         where e.device_id=v_device.id and e.integration_id=v_int.id and e.enrollment_id=v_enrollment
           and e.enabled and e.is_present;
      end if;
      if v_member is null and v_staff is null then
        v_reason := 'unknown_enrollment';
      end if;
    end if;

    if v_reason is not null then
      v_failed := v_failed + 1;
      insert into public.biometric_sync_job_items (organization_id, job_id, essl_enrollment_id, command, status, error)
      values (v_int.organization_id, v_job, nullif(left(v_enrollment, 32), ''), 'ingest_event', 'failed', v_reason);
      continue;
    end if;

    if v_member is not null then
      insert into public.member_attendance_events
        (organization_id, member_id, integration_id, essl_enrollment_id, device_id, biometric_device_id, recorded_branch_id, event_type, event_timestamp, external_event_id)
      values
        (v_int.organization_id, v_member, v_int.id, v_enrollment,
         v_device.serial,v_device.id,v_device.branch_id,
         v_type, v_ts,
         nullif(left(btrim(coalesce(v_event ->> 'external_id', '')), 128), ''))
      on conflict do nothing;
    else
      insert into public.staff_attendance_events
        (organization_id, staff_membership_id, integration_id, essl_enrollment_id, device_id, biometric_device_id, recorded_branch_id, event_type, event_timestamp, external_event_id)
      values
        (v_int.organization_id, v_staff, v_int.id, v_enrollment,
         v_device.serial,v_device.id,v_device.branch_id,
         v_type, v_ts,
         nullif(left(btrim(coalesce(v_event ->> 'external_id', '')), 128), ''))
      on conflict do nothing;
    end if;
    get diagnostics v_rows = row_count;
    if v_rows = 1 then
      v_accepted := v_accepted + 1;
    else
      v_duplicates := v_duplicates + 1;
    end if;
  end loop;

  v_status := case
    when v_failed = 0 then 'completed'
    when v_failed = v_total then 'failed'
    else 'partially_failed'
  end;

  update public.biometric_sync_jobs
     set status = v_status,
         total_records = v_total,
         successful_records = v_accepted + v_duplicates,
         failed_records = v_failed,
         completed_at = now(),
         error_summary = case when v_failed > 0 then v_failed || ' event(s) could not be matched or were invalid.' end
   where id = v_job;

  update public.biometric_integrations
     set last_event_received_at = case when v_total > 0 then now() else last_event_received_at end,
         last_successful_sync_at = case
           when p_covered_until is null then last_successful_sync_at
           else greatest(coalesce(last_successful_sync_at, '-infinity'::timestamptz), least(p_covered_until, now()))
         end,
         last_sync_error = null
   where id = v_int.id;

  return jsonb_build_object('job_id', v_job, 'status', v_status, 'total', v_total,
    'accepted', v_accepted, 'duplicates', v_duplicates, 'failed', v_failed);
end;
$$;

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
      where e.device_id=v_dev.id and e.enabled and e.is_present and e.source='allocated' and e.member_id is not null
  loop
    v_count := v_count + app.queue_member_validity(v_user.member_id, v_dev.serial);
  end loop;
  return v_count;
end;
$$;

-- Only this member's confirmed identity on each specific device can receive an access update.
create or replace function app.queue_member_validity(p_member_id uuid,p_serial text default null)
returns integer language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_member public.members%rowtype; v_window record; v_identity record; v_text text; v_done integer:=0; v_updated integer;
begin
  select * into v_member from public.members where id=p_member_id;
  if not found or v_member.deleted_at is not null or not app.smart_access_active(v_member.organization_id) then return 0; end if;
  select * into v_window from app.member_door_window(p_member_id);
  for v_identity in
    select e.* from public.biometric_device_enrollments e join public.biometric_devices d on d.id=e.device_id
     where e.member_id=p_member_id and e.organization_id=v_member.organization_id and e.enabled and e.source='allocated'
       and d.status='active' and d.push_dialect='acc' and (p_serial is null or d.serial=upper(btrim(p_serial)))
       and (e.is_present or exists(select 1 from public.biometric_device_commands c where c.device_enrollment_id=e.id
         and c.kind='upsert_user' and c.status in ('queued','sent')))
  loop
    v_text:=app.biometric_user_row_text(v_identity.enrollment_id,concat_ws(' ',v_member.first_name,v_member.last_name),v_window.start_date,v_window.end_date);
    update public.biometric_device_commands set command_text=v_text where device_enrollment_id=v_identity.id and kind='upsert_user' and status='queued';
    get diagnostics v_updated=row_count;
    update public.biometric_device_commands set command_text=v_text where device_enrollment_id=v_identity.id and kind='set_validity' and status='queued';
    if found or v_updated>0 then v_done:=v_done+1; continue; end if;
    begin
      insert into public.biometric_device_commands
        (organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at)
        values(v_identity.organization_id,v_identity.integration_id,v_identity.device_serial,v_identity.id,'set_validity',
          v_identity.enrollment_id,p_member_id,v_text,auth.uid(),now()+interval '30 days');
    exception when unique_violation then
      update public.biometric_device_commands set command_text=v_text
        where device_enrollment_id=v_identity.id and kind='set_validity' and status='queued';
    end;
    v_done:=v_done+1;
  end loop;
  return v_done;
end $$;

create or replace function app.biometric_member_archive_sync()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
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
      for v_identity in
        select e.*,d.push_dialect from public.biometric_device_enrollments e join public.biometric_devices d on d.id=e.device_id
         where e.member_id=new.id and e.organization_id=new.organization_id and d.status='active'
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
        where member_id=new.id and organization_id=new.organization_id and kind in ('delete_user','delete_authorization') and status='queued';
    end if;
  exception when others then
    raise warning 'biometric_member_archive_sync could not queue the device cleanup: %',sqlerrm;
  end;
  return null;
end $$;

-- Unlink/relink must never revive queued commands or cached PIN ownership from the previous registration.
create or replace function app.biometric_device_identity_lifecycle()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  if tg_op='DELETE' or (tg_op='UPDATE' and new.serial is distinct from old.serial) then
    update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The device registration changed.'
      where organization_id=old.organization_id and integration_id=old.integration_id and device_serial=old.serial and status in ('queued','sent');
    delete from public.biometric_device_users where organization_id=old.organization_id and integration_id=old.integration_id and device_serial=old.serial;
    if tg_op='UPDATE' then
      update public.biometric_device_enrollments set enabled=false,is_present=false,
        face_status='none',face_enrolled_at=null,face_retry_failed_at=null,
        fingerprint_status='none',fingerprint_enrolled_at=null,fingerprint_retry_failed_at=null,card_status='none',card_enrolled_at=null
        where device_id=old.id;
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists biometric_device_identity_lifecycle on public.biometric_devices;
create trigger biometric_device_identity_lifecycle before delete or update of serial on public.biometric_devices
  for each row execute function app.biometric_device_identity_lifecycle();

-- Old queued person commands with no safe binding must not survive the migration.
update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='Device ownership needs confirmation.'
  where status='queued' and kind not in ('info','sync_users') and device_enrollment_id is null;

revoke execute on function app.can_read_biometric_device(uuid,uuid) from public,anon;
grant execute on function app.can_read_biometric_device(uuid,uuid) to authenticated;
revoke execute on function app.biometric_device_enrollment_guard() from public,anon,authenticated;
revoke execute on function app.biometric_command_identity_guard() from public,anon,authenticated;
revoke execute on function app.biometric_unlink_device_identities() from public,anon,authenticated;
revoke execute on function app.biometric_unlink_staff_device_identities() from public,anon,authenticated;
revoke execute on function app.biometric_device_identity_lifecycle() from public,anon,authenticated;
revoke execute on function app.biometric_set_device_credential(uuid,text,text,text,boolean) from public,anon,authenticated;
revoke execute on function app.biometric_revert_device_credential(uuid,text,text) from public,anon,authenticated;
revoke execute on function public.link_member_device_enrollment(uuid,uuid,text) from public,anon;
grant execute on function public.link_member_device_enrollment(uuid,uuid,text) to authenticated;
revoke execute on function public.link_staff_device_enrollment(uuid,uuid,text) from public,anon;
grant execute on function public.link_staff_device_enrollment(uuid,uuid,text) to authenticated;
revoke execute on function public.list_unassigned_device_enrollments(uuid,uuid) from public,anon;
grant execute on function public.list_unassigned_device_enrollments(uuid,uuid) to authenticated;
-- Replaced functions retain their closed ACLs; restate the service-only public endpoints.
revoke execute on function public.claim_next_biometric_command(text) from public,anon,authenticated;
grant execute on function public.claim_next_biometric_command(text) to service_role;
revoke execute on function public.complete_biometric_command(text,bigint,integer,text) from public,anon,authenticated;
grant execute on function public.complete_biometric_command(text,bigint,integer,text) to service_role;
revoke execute on function public.authorize_biometric_handback(text,text) from public,anon,authenticated;
grant execute on function public.authorize_biometric_handback(text,text) to service_role;
revoke execute on function public.ingest_biometric_attendance(uuid,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.ingest_biometric_attendance(uuid,jsonb,timestamptz) to service_role;
