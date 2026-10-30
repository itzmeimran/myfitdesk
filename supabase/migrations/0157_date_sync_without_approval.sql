-- 0157: membership dates sync to every active door-control device without a per-device approval.
-- Owner decision 2026-10-30: gyms must not need support to turn date sync on.
--
-- Before: app.biometric_validity_supported() also required a recorded firmware and a matching
-- validity_update_verified_at, so a new device (or a Prod copy of a dev device) held every
-- set_validity command in the queue until someone set those columns by hand.
-- Now: an active device in AC Push ("acc") mode is enough. The other safeguards stay:
--   * claim_next_biometric_command still refuses writes on a quarantined device,
--   * a fresh, verified user inventory is still required before any write,
--   * dates are still sent as the sparse update that leaves saved face/fingerprint alone.
-- Name updates keep their own approval (name_update_*); only dates are opened here.
-- The validity_update_* columns stay (the trial table and old scripts reference them) but
-- nothing reads them any more.

create or replace function app.biometric_validity_supported(p_device uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public', 'app', 'pg_temp'
as $$
  select exists(select 1 from public.biometric_devices
                 where id = p_device and status = 'active' and push_dialect = 'acc');
$$;
