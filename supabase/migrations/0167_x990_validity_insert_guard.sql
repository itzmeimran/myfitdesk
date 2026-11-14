-- 0167: make the model-aware validity choice at command insertion time.
-- This closes the new-member race where the X990 collected an upsert before
-- reconciliation had a chance to rewrite its StartDatetime/EndDatetime.

create or replace function app.biometric_command_identity_guard()
returns trigger language plpgsql security definer set search_path='public','app','pg_temp' as $function$
declare
 v_identity public.biometric_device_enrollments%rowtype;
 w record;
 v_name text;
 v_member_name text;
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
   else
     select concat_ws(' ',m.first_name,m.last_name) into v_member_name from public.members m where m.id=new.member_id;
     new.command_text:=app.biometric_upsert_text_for_device(v_identity.device_id,new.enrollment_id,v_member_name,new.member_id);
   end if;
 end if;
 return new;
end $function$;

-- An upsert created between the 0166 deployment and this guard can contain the
-- old zero dates while its metadata says the window was confirmed. Forget only
-- that false confirmation; the sparse validity command below repairs the user.
update public.biometric_device_enrollments e
   set validity_confirmed_at=null,confirmed_validity_revision=0
  from public.biometric_devices d
 where d.id=e.device_id and d.validity_command_profile='tna_expires_v1'
   and d.validity_profile_verified_at is not null and e.member_id is not null and e.enabled and e.is_present
   and exists(select 1 from public.biometric_device_commands c where c.device_enrollment_id=e.id
     and c.kind='upsert_user' and c.status='succeeded' and c.command_text not like E'%\tExpires=1\t%');

do $$ declare r record; begin
 for r in select distinct e.member_id,d.serial from public.biometric_device_enrollments e
   join public.biometric_devices d on d.id=e.device_id
   where e.member_id is not null and e.enabled and d.validity_command_profile='tna_expires_v1'
     and d.validity_profile_verified_at is not null
 loop perform app.queue_member_validity(r.member_id,r.serial); end loop;
end $$;

revoke all on function app.biometric_command_identity_guard() from public,anon,authenticated,service_role;
