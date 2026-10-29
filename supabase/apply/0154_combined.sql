-- 0154 combined apply script (paste into the Supabase SQL Editor; safe to run twice).
-- Needs 0135 and 0153. Then run 0154_verify.sql.
begin;
-- 0154: keep MyFitDesk's copy of the door device's users fresh in the background, so enrolling a
-- member never waits for a read.
--
-- The copy already exists: biometric_device_users, app.biometric_inventory_reads (one row per device,
-- looked up by its primary key) and biometric_devices.users_synced_at. Enrollment only ever asked
-- "is that copy recent and complete?", and the answer was no after 5 minutes, so almost every
-- enrollment sent a fresh read first (3 to 6 seconds on the device plus waiting for the next check-in).
--
--  1. A complete read now counts as current for 1 hour (was 5 minutes). Every caller of
--     app.biometric_inventory_ready gets the new window: enrollment, card enrollment, dispatch and the
--     identity guard.
--  2. app.refresh_biometric_inventories() queues a read for any device that is online, has nothing
--     else queued or being sent, and was last read more than 30 minutes ago. A pg_cron job runs it
--     every 10 minutes, so in practice the copy is never more than about 40 minutes old and the
--     1-hour window is never reached while the device is connected.
--
-- Why a longer window is acceptable: MyFitDesk device IDs are member codes (migration 0142, for
-- example GS88712A), unique per gym by index, so a new member cannot take a number someone already
-- holds on the device. People added on the device by hand are still learned from its operation log.
-- A read already in flight still makes the copy "not ready" (unchanged), so nothing is written
-- against a half-read list.
--
-- Safe to run more than once. Needs 0135 (the inventory tables) and 0153.

create or replace function app.biometric_inventory_ready(p_device uuid)
returns boolean
language sql
stable
security definer
set search_path = public, app, pg_temp
as $$
  select exists(select 1 from public.biometric_devices d join app.biometric_inventory_reads r on r.device_id=d.id
    where d.id=p_device and d.status='active' and r.status='complete'
      and d.users_synced_at is not null and d.users_synced_at>=now()-interval '1 hour'
      and r.completed_at=d.users_synced_at and r.received_count=r.expected_count
      and not exists(select 1 from public.biometric_device_commands c where c.device_serial=d.serial
        and c.integration_id=d.integration_id and c.kind='sync_users' and c.status in ('queued','sent')));
$$;

create or replace function app.refresh_biometric_inventories()
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_dev record;
  v_queued integer := 0;
begin
  for v_dev in
    select d.id from public.biometric_devices d
     where d.status = 'active'
       and d.push_dialect is not null
       and d.offline_reported_at is null
       and d.last_seen_at >= now() - interval '3 minutes'
       and (d.users_synced_at is null or d.users_synced_at < now() - interval '30 minutes')
       and app.smart_access_active(d.organization_id)
       -- Idle only: never hold up a command someone is waiting for.
       and not exists (select 1 from public.biometric_device_commands c
                        where c.device_serial = d.serial and c.integration_id = d.integration_id
                          and c.status in ('queued', 'sent'))
  loop
    if app.ensure_biometric_inventory_read(v_dev.id) is not null then
      v_queued := v_queued + 1;
    end if;
  end loop;
  return v_queued;
end $$;

-- Both revokes: PUBLIC alone is not enough on Supabase (default privileges grant anon directly).
revoke all on function app.refresh_biometric_inventories() from public, anon, authenticated;
grant execute on function app.refresh_biometric_inventories() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'refresh-biometric-inventories';
    perform cron.schedule('refresh-biometric-inventories', '*/10 * * * *', 'select app.refresh_biometric_inventories()');
  else
    raise notice 'pg_cron is not installed here, so the background refresh is not scheduled.';
  end if;
end $$;
commit;
