-- Continue into restoration on the same poll that confirms removal, if the
-- member already unfreezed while the terminal was checking the removal.
do $migration$
declare
  definition text:=pg_get_functiondef('app.k90_reconcile_lifecycle(uuid,timestamptz)'::regprocedure);
  old_transition text:=$before$      update app.k90_lifecycle_targets set state='removed',removed_at=p_now,removal_job_id=null,verify_after=null,expected_ids=null
      where device_id=d.id and member_id=target.member_id;
      continue;$before$;
  new_transition text:=$after$      update app.k90_lifecycle_targets set state='removed',removed_at=p_now,removal_job_id=null,verify_after=null,expected_ids=null
      where device_id=d.id and member_id=target.member_id returning * into target;$after$;
begin
  if length(definition)-length(replace(definition,old_transition,''))<>length(old_transition) then
    raise exception 'Expected one K90 verified removal transition';
  end if;
  execute replace(definition,old_transition,new_transition);
end;
$migration$;

create function app.signal_k90_lifecycle_inventory()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  perform app.wake_biometric_device(d.serial)
  from public.biometric_devices d
  join app.k90_fingerprint_relays r on r.device_id=d.id and r.enabled_at is not null
  where d.id=new.device_id and d.status='active' and d.device_model='eSSL K90 Pro'
    and d.push_dialect='tna' and d.firmware='Ver 6.60 Apr 13 2022'
    and d.writes_quarantined_at is null and d.validity_command_profile is null
    and exists (
      select 1 from app.k90_lifecycle_targets t where t.device_id=d.id and (
        t.state in ('waiting_inventory','verifying_removal') or
        (t.state='removed' and app.k90_membership_current(t.member_id,clock_timestamp()))
      )
    );
  return null;
end;
$$;

create trigger signal_k90_lifecycle_inventory
after update of status on app.biometric_inventory_reads
for each row when (old.status is distinct from new.status and new.status='complete')
execute function app.signal_k90_lifecycle_inventory();

-- These private job updates bypass the front desk's normal command-result hook.
create trigger signal_k90_lifecycle_result
after update of status on app.k90_fingerprint_jobs
for each row when (old.status='sent' and (
  (new.phase='remove_user' and new.status in ('done','failed')) or
  (new.phase='verify_restore' and new.status='done')
))
execute function app.signal_k90_restore_enrollment();

revoke all on function app.signal_k90_lifecycle_inventory() from public,anon,authenticated,service_role;
