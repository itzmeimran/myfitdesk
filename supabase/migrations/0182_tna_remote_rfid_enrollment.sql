-- 0182: Remote RFID enrollment for card-capable T&A and Access Control Push terminals (requires 0181).
-- Existing uncataloged AC devices retain their prior enrollment behavior.
create function app.biometric_remote_card_supported(p_dialect text,p_supports_card boolean)
returns boolean language sql immutable set search_path=pg_catalog as $$
  select case p_dialect
    when 'tna' then coalesce(p_supports_card,false)
    when 'acc' then coalesce(p_supports_card,true)
    else false
  end;
$$;
revoke all on function app.biometric_remote_card_supported(text,boolean) from public,anon,authenticated,service_role;

create or replace function public.list_member_device_enrollment_options(p_member_id uuid)
returns table (
  id uuid, label text, branch_name text, same_branch boolean, online boolean,
  supports_face boolean, supports_fingerprint boolean, supports_card boolean, remote_card_enrollment boolean
)
language sql stable security definer set search_path=pg_catalog as $$
  select offered.id,offered.label,offered.branch_name,offered.same_branch,offered.online,
         model.supports_face,model.supports_fingerprint,model.supports_card,
         app.biometric_remote_card_supported(device.push_dialect,model.supports_card)
  from public.list_member_devices(p_member_id) with ordinality as offered(id,label,branch_name,same_branch,online,ordinal)
  join public.biometric_devices device on device.id=offered.id
  left join app.biometric_device_models model on lower(model.model_key)=lower(device.device_model)
  order by offered.ordinal;
$$;
revoke all on function public.list_member_device_enrollment_options(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_member_device_enrollment_options(uuid) to authenticated;

create or replace function public.queue_card_enrollment(p_device_id uuid,p_member_id uuid)
returns uuid language plpgsql security definer set search_path=public,app,pg_temp as $$
declare
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_identity public.biometric_device_enrollments%rowtype;
  v_old public.biometric_device_commands%rowtype;
  v_command_id uuid;
begin
  select * into v_dev from public.biometric_devices where id=p_device_id and status='active';
  if not found then raise exception 'That device is unavailable.' using errcode='P0002'; end if;
  if v_dev.writes_quarantined_at is not null then
    raise exception 'Device updates are paused for review.' using errcode='22023';
  end if;
  if auth.uid() is null or not (v_dev.organization_id=any(app.current_user_org_ids()))
    or not app.is_owner_or_staff(v_dev.organization_id) or not app.smart_access_active(v_dev.organization_id)
    or (not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id=any(app.current_user_branch_ids()))) then
    raise exception 'You cannot enroll cards on this device.' using errcode='42501';
  end if;
  if not app.biometric_remote_card_supported(v_dev.push_dialect,
    (select m.supports_card from app.biometric_device_models m where lower(m.model_key)=lower(v_dev.device_model))) then
    raise exception 'This device does not support remote RFID card enrollment.' using errcode='22023';
  end if;
  select * into v_member from public.members where id=p_member_id and organization_id=v_dev.organization_id and deleted_at is null;
  if not found or not (v_member.branch_id=any(app.current_user_branch_ids())) then
    raise exception 'You cannot enroll this member.' using errcode='42501';
  end if;
  if not app.biometric_inventory_ready(v_dev.id) then
    raise exception 'MyFitDesk is reading the complete user list on this device.' using errcode='55000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('essl-claim:'||v_dev.serial,0));
  perform pg_advisory_xact_lock(hashtextextended('essl-identity:'||v_dev.id::text,0));
  select * into v_identity from public.biometric_device_enrollments
    where device_id=v_dev.id and member_id=p_member_id for update;
  if not found then
    -- Reuse the established allocator and read-before-write user creation.
    perform public.queue_biometric_command('upsert_user',v_dev.id,p_member_id,0);
    select * into v_identity from public.biometric_device_enrollments
      where device_id=v_dev.id and member_id=p_member_id for update;
    if not found then
      raise exception 'MyFitDesk could not reserve a device ID for this member. Try again.' using errcode='22023';
    end if;
  end if;

  if exists(select 1 from public.biometric_device_commands c where c.device_enrollment_id=v_identity.id
      and c.kind in('delete_user','delete_authorization') and c.status in('queued','sent'))
    or exists(select 1 from app.biometric_removal_checks where device_id=v_dev.id and status in('awaiting_result','awaiting_read')) then
    raise exception 'Device removal is still finishing. Wait for confirmation before enrolling again.' using errcode='22023';
  end if;
  -- Same rule as 0144: a person MyFitDesk removed from this device (and nobody else now holds the ID) may be enrolled again.
  if not v_identity.enabled and not v_identity.is_present and v_identity.disabled_reason in('removed','missing')
    and v_dev.branch_id=v_member.branch_id
    and not exists(select 1 from public.biometric_device_users where device_serial=v_dev.serial
      and integration_id=v_dev.integration_id and enrollment_id=v_identity.enrollment_id) then
    update public.biometric_device_enrollments set enabled=true,source='allocated',disabled_reason=null,
      validity_confirmed_at=null,confirmed_validity_revision=0 where id=v_identity.id returning * into v_identity;
  end if;
  if not v_identity.enabled then
    raise exception 'Link this member to this device again before enrolling.' using errcode='22023';
  end if;
  if v_identity.source<>'allocated' then
    raise exception 'Link a MyFitDesk-created device ID before scanning a card.' using errcode='22023';
  end if;
  if v_identity.enrollment_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then
    raise exception 'This device ID cannot be used for a card scan.' using errcode='22023';
  end if;
  if not v_identity.is_present and not exists(
    select 1 from public.biometric_device_commands where device_enrollment_id=v_identity.id
      and kind='upsert_user' and status in('queued','sent')) then
    perform public.queue_biometric_command('upsert_user',v_dev.id,p_member_id,0);
  end if;

  select * into v_old from public.biometric_device_commands
    where device_enrollment_id=v_identity.id and kind='enroll_card' and status in('queued','sent')
    order by created_at desc limit 1 for update;
  if found then
    if v_old.status='queued' or v_old.sent_at >= clock_timestamp()-interval '2 minutes' then
      raise exception 'That card scan is already waiting for the device.' using errcode='23505';
    end if;
    update public.biometric_device_commands set status='failed',completed_at=clock_timestamp(),
      result_detail='The device did not finish the card scan within two minutes. Retried by the user.'
      where id=v_old.id;
    perform app.biometric_set_device_credential(v_dev.id,v_identity.enrollment_id,'card','failed');
  end if;

  insert into public.biometric_device_commands
    (organization_id,integration_id,device_serial,kind,enrollment_id,member_id,command_text,requested_by)
  values (v_dev.organization_id,v_dev.integration_id,v_dev.serial,'enroll_card',v_identity.enrollment_id,p_member_id,
    case v_dev.push_dialect
      when 'tna' then 'ENROLL_MF PIN='||v_identity.enrollment_id||E'\tRETRY=3'
      when 'acc' then 'ENROLL_INFO TYPE=0'||E'\tPIN='||v_identity.enrollment_id||E'\tRETRY=3\tMODE=1'
    end,auth.uid())
  returning id into v_command_id;
  perform app.biometric_set_device_credential(v_dev.id,v_identity.enrollment_id,'card','pending');
  return v_command_id;
end;
$$;

revoke all on function public.queue_card_enrollment(uuid,uuid) from public,anon;
grant execute on function public.queue_card_enrollment(uuid,uuid) to authenticated;

-- Reuse the exact, inventory-verified create-to-enroll chain for card-only users.
-- The claim function is maintained by several feature migrations. Change only the
-- credential list in its inventory snapshot assignment.
do $migration$
declare
  v_definition text:=pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure);
  v_before text:='c.kind in (''authorize_user'',''enroll_face'',''enroll_fingerprint'',''delete_authorization'')';
  v_after text:='c.kind in (''authorize_user'',''enroll_face'',''enroll_fingerprint'',''enroll_card'',''delete_authorization'')';
begin
  if (length(v_definition)-length(replace(v_definition,v_before,'')))<>length(v_before) then
    raise exception 'Expected one verified enrollment chain in the biometric dispatcher';
  end if;
  execute replace(v_definition,v_before,v_after);
end;
$migration$;

create or replace function app.biometric_write_inventory_before_removal(p_command uuid)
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
        and ((previous.kind='upsert_user' and c.kind in ('authorize_user','enroll_face','enroll_fingerprint','enroll_card'))
          or (previous.kind='delete_user' and c.kind='delete_authorization')))));
$$;
