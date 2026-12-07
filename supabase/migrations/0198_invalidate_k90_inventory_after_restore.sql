-- A K90 restore creates USERINFO through the private relay queue. The
-- standard inventory cache does not see that write, so a later removal can
-- use a roster that predates the restore and fail its exact readback check.
create function app.invalidate_k90_inventory_after_restore()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  update app.biometric_inventory_reads
  set status = 'stale', error_code = 'k90_restore_changed_inventory'
  where device_id = new.device_id and status = 'complete';

  return null;
end;
$$;

revoke all on function app.invalidate_k90_inventory_after_restore()
  from public, anon, authenticated, service_role;

-- Invalidate on USERINFO acknowledgement, including restores whose later
-- fingerprint step fails. Invalidate again on verification in case a read
-- completed while the restore was in flight.
create trigger invalidate_k90_inventory_after_restore
after update of status on app.k90_fingerprint_jobs
for each row when (
  old.status = 'sent' and (
    (old.phase = 'restore_user' and new.phase = 'restore_fingerprint' and new.status = 'queued')
    or (old.phase = 'verify_restore' and new.phase = 'verify_restore' and new.status = 'done')
  )
)
execute function app.invalidate_k90_inventory_after_restore();
