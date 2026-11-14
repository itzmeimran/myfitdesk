-- 0166: persist the real device model and enable the physically verified X990
-- T&A expiry command without changing AI Face Orcus / AC Push behaviour.

alter table public.biometric_devices
  add column if not exists device_model text,
  add column if not exists validity_command_profile text,
  add column if not exists validity_profile_verified_at timestamptz;

alter table public.biometric_devices drop constraint if exists biometric_devices_device_model_nonblank;
alter table public.biometric_devices add constraint biometric_devices_device_model_nonblank
  check (device_model is null or btrim(device_model) <> '');
alter table public.biometric_devices drop constraint if exists biometric_devices_validity_command_profile_check;
alter table public.biometric_devices add constraint biometric_devices_validity_command_profile_check
  check (validity_command_profile is null or validity_command_profile in ('tna_expires_v1'));

comment on column public.biometric_devices.device_model is
  'Explicit manufacturer model; never infer the model from the serial prefix or display label.';
comment on column public.biometric_devices.validity_command_profile is
  'The verified command shape for this device; separate from its manufacturer model.';
comment on column public.biometric_devices.validity_profile_verified_at is
  'Physical proof that this exact device accepts its selected validity command profile.';

update public.biometric_devices
   set device_model='eSSL X990',
       validity_command_profile='tna_expires_v1',
       validity_profile_verified_at=coalesce(validity_profile_verified_at,clock_timestamp())
 where serial='CUB7254300216';

create or replace function app.biometric_validity_supported(p_device uuid)
returns boolean language sql stable security definer set search_path='public','app','pg_temp' as $$
 select exists(select 1 from public.biometric_devices d where d.id=p_device and d.status='active'
   and (d.push_dialect='acc' or (d.push_dialect='tna' and d.device_model is not null
     and d.validity_command_profile='tna_expires_v1' and d.validity_profile_verified_at is not null)));
$$;

create or replace function app.biometric_x990_datetime(p_date date,p_end_of_day boolean)
returns text language sql immutable set search_path=pg_catalog,pg_temp as $$
 select to_char(coalesce(p_date,date '2000-01-01'),'YYYY-MM-DD')
   ||case when p_end_of_day then ' 23:59:59' else ' 00:00:00' end;
$$;

-- Sparse on purpose: no name, fingerprint, card, password or group is rewritten.
create or replace function app.biometric_validity_text_for(
 p_device uuid,p_pin text,p_start date,p_end date,p_name text default null)
returns text language plpgsql stable security definer set search_path='public','app','pg_temp' as $$
declare d public.biometric_devices%rowtype;
begin
 select * into d from public.biometric_devices where id=p_device;
 if not found or d.status<>'active' or p_end is null or p_pin is null
    or p_pin!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then
   raise exception 'Invalid device dates' using errcode='22023';
 end if;
 if d.push_dialect='acc' then return app.biometric_validity_text(p_pin,p_start,p_end,p_name); end if;
 if d.push_dialect='tna' and d.device_model is not null and d.validity_command_profile='tna_expires_v1'
    and d.validity_profile_verified_at is not null then
   return 'DATA UPDATE USERINFO PIN='||p_pin||E'\tExpires=1\tStartDatetime='
     ||app.biometric_x990_datetime(p_start,false)||E'\tEndDatetime='||app.biometric_x990_datetime(p_end,true);
 end if;
 raise exception 'Validity updates are not verified for this device.' using errcode='22023';
end $$;

create or replace function app.biometric_upsert_text_for_device(
 p_device uuid,p_pin text,p_name text,p_member_id uuid)
returns text language plpgsql stable security definer set search_path='public','app','pg_temp' as $$
declare d public.biometric_devices%rowtype; w record; v_text text;
begin
 select * into d from public.biometric_devices where id=p_device;
 if not found then raise exception 'Device not found' using errcode='P0002'; end if;
 if d.push_dialect<>'tna' or d.device_model is null or d.validity_command_profile<>'tna_expires_v1'
    or d.validity_profile_verified_at is null then
   return app.biometric_upsert_text(d.push_dialect,p_pin,p_name,p_member_id);
 end if;
 select * into w from app.member_door_window(p_member_id);
 v_text:=app.biometric_command_text_for('tna','upsert_user',p_pin,p_name);
 v_text:=replace(v_text,E'\tStartDatetime=0\tEndDatetime=0','');
 return v_text||E'\tExpires=1\tStartDatetime='||app.biometric_x990_datetime(w.start_date,false)
   ||E'\tEndDatetime='||app.biometric_x990_datetime(w.end_date,true);
end $$;

create or replace function app.queue_member_validity(p_member_id uuid,p_serial text default null)
returns integer language plpgsql security definer set search_path=public,app,pg_temp as $$
declare m public.members%rowtype; w record; e public.biometric_device_enrollments%rowtype; d record;
 v_done integer:=0; v_updated integer; v_name text;
begin
 select * into m from public.members where id=p_member_id;
 if not found or m.deleted_at is not null or not app.smart_access_active(m.organization_id) then return 0; end if;
 select * into w from app.member_door_window(m.id);
 for d in select x.id,x.serial from public.biometric_devices x join public.biometric_device_enrollments i on i.device_id=x.id
   where i.member_id=m.id and i.organization_id=m.organization_id and i.enabled and x.status='active'
     and app.biometric_validity_supported(x.id)
     and (p_serial is null or x.serial=upper(btrim(p_serial))) order by x.id
 loop
   perform pg_advisory_xact_lock(hashtextextended('essl-validity:'||d.id::text||':'||m.id::text,0));
   select * into e from public.biometric_device_enrollments where device_id=d.id and member_id=m.id and enabled for update;
   if not found then continue; end if;
   v_name:=app.biometric_member_device_name(d.id,m.id);
   update public.biometric_device_enrollments set desired_valid_from=w.start_date,desired_valid_until=w.end_date,
     desired_validity_revision=desired_validity_revision+case
       when desired_valid_from is distinct from w.start_date or desired_valid_until is distinct from w.end_date or desired_validity_revision=0 then 1
       when v_name is not null and desired_name is distinct from v_name then 1
       when v_name is not null and validity_confirmed_at is not null and confirmed_validity_revision=desired_validity_revision
         and confirmed_name is distinct from v_name then 1 else 0 end,
     desired_name=coalesce(v_name,desired_name),validity_evaluated_at=clock_timestamp()
     where id=e.id returning * into e;
   update public.biometric_device_commands set
     command_text=app.biometric_upsert_text_for_device(d.id,e.enrollment_id,concat_ws(' ',m.first_name,m.last_name),m.id),
     validity_start_date=w.start_date,validity_end_date=w.end_date,validity_revision=e.desired_validity_revision
     where device_enrollment_id=e.id and kind='upsert_user' and status='queued' and not e.is_present;
   get diagnostics v_updated=row_count;
   if v_updated>0 then v_done:=v_done+1; continue; end if;
   if not e.is_present and not exists(select 1 from public.biometric_device_commands where device_enrollment_id=e.id and kind='upsert_user' and status='sent') then continue; end if;
   if e.confirmed_validity_revision=e.desired_validity_revision and e.validity_confirmed_at is not null then continue; end if;
   update public.biometric_device_commands set
     command_text=app.biometric_validity_text_for(d.id,e.enrollment_id,w.start_date,w.end_date,v_name),
     validity_start_date=w.start_date,validity_end_date=w.end_date,validity_revision=e.desired_validity_revision,
     device_name=v_name,expires_at=now()+interval '30 days'
     where device_enrollment_id=e.id and kind='set_validity' and status='queued';
   if found then v_done:=v_done+1; continue; end if;
   if exists(select 1 from public.biometric_device_commands where device_enrollment_id=e.id and kind='set_validity'
     and validity_revision=e.desired_validity_revision and (status='sent' or (status in('failed','expired') and completed_at>now()-interval '30 seconds'))) then continue; end if;
   insert into public.biometric_device_commands(organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at,
     validity_start_date,validity_end_date,validity_revision,device_name)
   values(e.organization_id,e.integration_id,e.device_serial,e.id,'set_validity',e.enrollment_id,m.id,
     app.biometric_validity_text_for(d.id,e.enrollment_id,w.start_date,w.end_date,v_name),auth.uid(),now()+interval '30 days',
     w.start_date,w.end_date,e.desired_validity_revision,v_name)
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
   where e.device_id=p_device and e.enabled and d.status='active' and app.biometric_validity_supported(d.id) and m.deleted_at is null
     and (e.validity_evaluated_at is null or e.validity_evaluated_at<now()-interval '5 minutes'
       or (e.validity_evaluated_at at time zone 'Asia/Kolkata')::date<>(now() at time zone 'Asia/Kolkata')::date)
   order by e.validity_evaluated_at nulls first,e.id limit 100
 loop n:=n+app.queue_member_validity(r.member_id,r.serial); end loop;
 return n;
end $$;

create or replace function app.biometric_command_identity_guard()
returns trigger language plpgsql security definer set search_path='public','app','pg_temp' as $function$
declare v_identity public.biometric_device_enrollments%rowtype; w record; v_name text;
begin
 if new.kind in('info','sync_users') then return new; end if;
 select e.* into v_identity from public.biometric_device_enrollments e
 join public.biometric_devices d on d.id=e.device_id and d.serial=new.device_serial
 where e.organization_id=new.organization_id and e.integration_id=new.integration_id and e.enrollment_id=new.enrollment_id
 and ((e.member_id is not null and e.member_id=new.member_id) or (e.staff_membership_id is not null and new.member_id is null
   and (new.kind in('delete_user','delete_authorization') or (new.kind in('upsert_user','authorize_user','enroll_face','enroll_fingerprint')
   and app.biometric_holder_active(null,e.staff_membership_id,e.organization_id)))))
 and (e.enabled or new.kind in('delete_user','delete_authorization')) and d.status='active';
 if not found or (new.device_enrollment_id is not null and new.device_enrollment_id<>v_identity.id) then
   raise exception 'Confirm this member''s ID on this device before sending a command.' using errcode='22023';
 end if;
 new.device_enrollment_id:=v_identity.id;
 if app.biometric_inventory_ready(v_identity.device_id) then
   select r.completed_at,r.command_id into new.inventory_verified_at,new.inventory_read_command_id
   from app.biometric_inventory_reads r where r.device_id=v_identity.device_id;
 end if;
 if new.kind='upsert_user' and v_identity.is_present then
   raise exception 'This user already exists. Update access without replacing saved details.' using errcode='22023';
 end if;
 if new.kind in('upsert_user','set_validity') and new.member_id is not null then
   select * into w from app.member_door_window(new.member_id);
   v_name:=case when new.kind='set_validity' then app.biometric_member_device_name(v_identity.device_id,new.member_id) end;
   update public.biometric_device_enrollments set desired_valid_from=w.start_date,desired_valid_until=w.end_date,
     desired_validity_revision=desired_validity_revision+case
       when desired_valid_from is distinct from w.start_date or desired_valid_until is distinct from w.end_date or desired_validity_revision=0 then 1
       when v_name is not null and desired_name is distinct from v_name then 1 else 0 end,
     desired_name=coalesce(v_name,desired_name),validity_evaluated_at=clock_timestamp()
     where id=v_identity.id returning * into v_identity;
   new.validity_start_date:=w.start_date; new.validity_end_date:=w.end_date;
   new.validity_revision:=v_identity.desired_validity_revision;
   if new.kind='set_validity' then
     new.device_name:=v_name;
     new.command_text:=app.biometric_validity_text_for(v_identity.device_id,new.enrollment_id,w.start_date,w.end_date,v_name);
   end if;
 end if;
 return new;
end $function$;

-- Queue the current state only for the explicitly verified X990.
do $$ declare r record; begin
 for r in select distinct e.member_id,d.serial from public.biometric_device_enrollments e
   join public.biometric_devices d on d.id=e.device_id
   where e.member_id is not null and e.enabled and d.device_model='eSSL X990'
     and d.validity_command_profile='tna_expires_v1' and d.validity_profile_verified_at is not null
 loop perform app.queue_member_validity(r.member_id,r.serial); end loop;
end $$;

do $permissions$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='app' and p.proname in('biometric_validity_supported','biometric_x990_datetime',
   'biometric_validity_text_for','biometric_upsert_text_for_device','queue_member_validity',
   'reconcile_biometric_validity','biometric_command_identity_guard')
 loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature); end loop;
end $permissions$;
