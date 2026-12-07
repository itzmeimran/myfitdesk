-- The K45 Pro expiry trial is independent of scanning a fingerprint for an
-- existing terminal user. Limit this exception to the tested T&A terminal and
-- require its latest complete inventory to confirm the linked PIN.
begin;

create function app.k45_linked_member_fingerprint_allowed(
  p_device uuid,
  p_member uuid,
  p_enrollment uuid
)
returns boolean
language sql stable security definer set search_path = pg_catalog
as $$
  select exists (
    select 1
    from public.biometric_devices d
    join public.biometric_device_enrollments e on e.device_id = d.id
      and e.id = p_enrollment and e.member_id = p_member
      and e.organization_id = d.organization_id and e.integration_id = d.integration_id
    join public.members m on m.id = e.member_id and m.organization_id = d.organization_id
      and m.branch_id = d.branch_id and m.deleted_at is null
    join public.biometric_device_users u on u.device_serial = d.serial
      and u.integration_id = d.integration_id and u.enrollment_id = e.enrollment_id
    join app.biometric_inventory_reads r on r.device_id = d.id
    where d.id = p_device and d.serial = 'WED3254700917'
      and d.device_model = 'Zkteco K45 Pro' and d.push_dialect = 'tna'
      and d.firmware is null and d.status = 'active' and d.writes_quarantined_at is null
      and e.enabled and e.is_present and e.disabled_reason is null
      and app.biometric_inventory_ready(d.id)
      and r.status = 'complete' and r.completed_at = d.users_synced_at
      and u.confirmed_at >= r.completed_at - interval '1 minute'
      and not exists (
        select 1 from public.biometric_device_commands c
        where c.device_enrollment_id = e.id and c.kind in ('delete_user', 'delete_authorization')
          and c.status in ('queued', 'sent')
      )
  )
$$;

revoke all on function app.k45_linked_member_fingerprint_allowed(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

create or replace function app.guard_biometric_workflow_command()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare v_device uuid;
begin
  if new.kind not in ('upsert_user', 'authorize_user', 'enroll_face', 'enroll_fingerprint', 'enroll_card') then
    return new;
  end if;
  select d.id into v_device from public.biometric_devices d
    where d.serial = new.device_serial and d.organization_id = new.organization_id;
  if v_device is not null and not app.biometric_workflow_allows_write(v_device, new.member_id)
    and not (new.kind = 'enroll_fingerprint'
      and app.k45_linked_member_fingerprint_allowed(v_device, new.member_id, new.device_enrollment_id)) then
    raise exception 'This firmware needs a verified workflow or a trial for this member.' using errcode = '22023';
  end if;
  return new;
end $$;

-- Preserve the existing dispatcher and add the same exception at claim time.
do $$
declare
  definition text := pg_get_functiondef('app.claim_next_biometric_command(text)'::regprocedure);
  old_clause text := 'or app.biometric_workflow_allows_write(v_dev.id, member_id))';
  new_clause text := $clause$or app.biometric_workflow_allows_write(v_dev.id, member_id)
       or (kind = 'enroll_fingerprint'
         and app.k45_linked_member_fingerprint_allowed(v_dev.id, member_id, device_enrollment_id)))$clause$;
begin
  if length(definition) - length(replace(definition, old_clause, '')) <> length(old_clause) then
    raise exception 'Unexpected Smart Access dispatch workflow condition';
  end if;
  execute replace(definition, old_clause, new_clause);
end $$;

commit;
