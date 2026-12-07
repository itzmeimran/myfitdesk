-- Freeze handling for terminals using the verified K90 Pro fingerprint backup relay.
alter table app.k90_lifecycle_targets add column freeze_only boolean not null default false;
alter table app.k90_lifecycle_targets drop constraint k90_lifecycle_targets_reason_check;
alter table app.k90_lifecycle_targets add constraint k90_lifecycle_targets_reason_check
  check (reason in ('archive','expiry','freeze'));

create function app.k90_membership_frozen(p_member_id uuid,p_today date)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
select exists (
  select 1 from public.member_subscriptions s
  join public.members m on m.id=s.member_id and m.organization_id=s.organization_id
  where m.id=p_member_id and m.deleted_at is null and s.deleted_at is null
    and s.status='frozen' and s.start_date<=p_today
);
$$;

create or replace function app.k90_membership_current(p_member_id uuid,p_now timestamptz)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
select not app.k90_membership_frozen(p_member_id,(p_now at time zone 'Asia/Kolkata')::date)
  and exists (
    select 1 from app.member_door_window_at(p_member_id,(p_now at time zone 'Asia/Kolkata')::date) w
    where (p_now at time zone 'Asia/Kolkata')::date between w.start_date and w.end_date
  );
$$;

create or replace function app.k90_lifecycle_desired_removal(p_device_id uuid,p_member_id uuid,p_now timestamptz)
returns text language sql stable security definer set search_path=pg_catalog as $$
select case
  when m.deleted_at is not null then 'archive'
  when app.k90_membership_frozen(m.id,(p_now at time zone 'Asia/Kolkata')::date) then 'freeze'
  when t.expiry_enabled and not app.k90_membership_current(m.id,p_now)
    and exists (
      select 1 from public.member_subscriptions s where s.member_id=m.id and s.organization_id=m.organization_id
        and s.deleted_at is null and s.status in ('active','expired')
    ) then 'expiry'
  end
from app.k90_lifecycle_targets t
join public.members m on m.id=t.member_id
join public.biometric_devices d on d.id=t.device_id and d.organization_id=m.organization_id and d.branch_id=m.branch_id
join app.k90_fingerprint_relays r on r.device_id=d.id and r.enabled_at is not null
where t.device_id=p_device_id and t.member_id=p_member_id
  and d.device_model='eSSL K90 Pro' and d.push_dialect='tna' and d.firmware='Ver 6.60 Apr 13 2022'
  and d.status='active' and d.writes_quarantined_at is null and d.validity_command_profile is null
  and app.smart_access_active(d.organization_id);
$$;

-- Called inside the device's lifecycle lock on each authenticated poll. This also covers
-- memberships already frozen at deployment and fingerprints enrolled while frozen.
create function app.k90_track_frozen_enrollments(p_device_id uuid,p_today date)
returns void language sql security definer set search_path=pg_catalog as $$
  insert into app.k90_lifecycle_targets(device_id,member_id,enrollment_id,freeze_only)
  select d.id,e.member_id,e.id,true
  from public.biometric_devices d
  join public.biometric_device_enrollments e on e.device_id=d.id and e.organization_id=d.organization_id
  join public.members m on m.id=e.member_id and m.organization_id=d.organization_id and m.branch_id=d.branch_id
  where d.id=p_device_id and e.enabled and e.is_present
    and e.fingerprint_status='enrolled' and e.fingerprint_enrolled_at is not null
    and e.face_status='none' and e.card_status='none'
    and app.k90_membership_frozen(m.id,p_today)
  on conflict (device_id,member_id) do nothing;
$$;

do $migration$
declare
  definition text:=pg_get_functiondef('app.k90_reconcile_lifecycle(uuid,timestamptz)'::regprocedure);
  change record;
begin
  for change in select * from (values
    ('  if not exists(select 1 from app.k90_lifecycle_targets t where t.device_id=p_device_id) then return; end if;',
     ''),
    ('  for target in select * from app.k90_lifecycle_targets t where t.device_id=p_device_id for update loop',
     $after$  perform app.k90_track_frozen_enrollments(p_device_id,(p_now at time zone 'Asia/Kolkata')::date);
  for target in select * from app.k90_lifecycle_targets t where t.device_id=p_device_id for update loop$after$),
    ($before$      if wanted is not null or not app.k90_membership_current(target.member_id,p_now) then continue; end if;
      if e.is_present and e.enabled and target.state='restoring' then
        update app.k90_lifecycle_targets set state='watching',removed_at=null,reason=null
        where device_id=d.id and member_id=target.member_id;
        continue;
      end if;$before$,
     $after$      if e.is_present and e.enabled and target.state='restoring' then
        update app.k90_lifecycle_targets set state='watching',removed_at=null,reason=null
        where device_id=d.id and member_id=target.member_id;
        continue;
      end if;
      if wanted='freeze' and target.state='restoring' then
        update app.k90_fingerprint_jobs set status='failed',error_code='membership_frozen'
        where enrollment_id=e.id and phase='restore_user' and status='queued';
        if found then
          update app.k90_lifecycle_targets set state='removed'
          where device_id=d.id and member_id=target.member_id;
        end if;
      end if;
      if wanted is not null or not app.k90_membership_current(target.member_id,p_now) then continue; end if;$after$),
    ($before$  end loop;
end;$before$,
     $after$  end loop;
  delete from app.k90_lifecycle_targets t
    where t.device_id=p_device_id and t.freeze_only and not t.expiry_enabled and t.state='watching'
      and t.removal_job_id is null and t.removed_at is null
      and not app.k90_membership_frozen(t.member_id,(p_now at time zone 'Asia/Kolkata')::date);
end;$after$)
  ) patch(before_text,after_text)
  loop
    if length(definition)-length(replace(definition,change.before_text,''))<>length(change.before_text) then
      raise exception 'Expected one match in the K90 lifecycle function';
    end if;
    definition:=replace(definition,change.before_text,change.after_text);
  end loop;
  execute definition;
end;
$migration$;

do $migration$
declare
  definition text:=pg_get_functiondef('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)'::regprocedure);
  old_check text:=$before$not exists(select 1 from app.member_door_window(enrollment.member_id) w
      where (now() at time zone 'Asia/Kolkata')::date between w.start_date and w.end_date)$before$;
begin
  if length(definition)-length(replace(definition,old_check,''))<>length(old_check) then
    raise exception 'Expected one K90 relay restore membership check';
  end if;
  -- A frozen member cannot begin a restore. If the terminal already received
  -- user creation, finish its readback before the lifecycle removes it again.
  execute replace(definition,old_check,$after$not app.k90_membership_current(enrollment.member_id,clock_timestamp())
     and not (
       (job.phase in ('restore_fingerprint','verify_restore') or (job.phase='restore_user' and job.status='sent'))
       and app.k90_membership_frozen(enrollment.member_id,(clock_timestamp() at time zone 'Asia/Kolkata')::date)
       and exists (
         select 1 from app.k90_lifecycle_targets t where t.device_id=device.id and t.enrollment_id=enrollment.id
           and t.state='restoring' and t.removed_at is not null
       )
     )$after$);
end;
$migration$;

create function app.signal_k90_membership_freeze()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  perform app.wake_biometric_device(d.serial)
  from public.biometric_device_enrollments e
  join public.members m on m.id=e.member_id and m.organization_id=e.organization_id and m.deleted_at is null
  join public.biometric_devices d on d.id=e.device_id and d.organization_id=m.organization_id and d.branch_id=m.branch_id
  join app.k90_fingerprint_relays r on r.device_id=d.id and r.enabled_at is not null
  where e.member_id=new.member_id and e.organization_id=new.organization_id
    and d.device_model='eSSL K90 Pro' and d.push_dialect='tna' and d.firmware='Ver 6.60 Apr 13 2022'
    and d.status='active' and d.writes_quarantined_at is null and d.validity_command_profile is null
    and (e.enabled or exists (
      select 1 from app.k90_lifecycle_targets t where t.device_id=d.id and t.enrollment_id=e.id
    ))
    and app.smart_access_active(d.organization_id);
  return null;
end;
$$;

create trigger signal_k90_membership_freeze
after update of status on public.member_subscriptions
for each row when (old.status is distinct from new.status and (old.status='frozen' or new.status='frozen'))
execute function app.signal_k90_membership_freeze();

revoke all on function app.k90_membership_frozen(uuid,date),app.k90_track_frozen_enrollments(uuid,date),
  app.signal_k90_membership_freeze() from public,anon,authenticated,service_role;
