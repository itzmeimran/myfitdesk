-- 0155: a gym can always remove its archived members from its own devices. Requires 0138.
-- Owner decision 2026-10-29: removal is the gym's right, so it no longer waits for a per-device,
-- per-firmware acceptance. What stays: the device must be active and not quarantined, a removal
-- targets one scoped ID, and a complete before/after user read must prove only that ID went
-- (otherwise the device is quarantined for review, see app.finish_biometric_inventory_read).
create or replace function app.biometric_removal_supported(p_device uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
 select exists(select 1 from public.biometric_devices where id=p_device and status='active' and writes_quarantined_at is null);
$$;
revoke all on function app.biometric_removal_supported(uuid) from public,anon,authenticated,service_role;
