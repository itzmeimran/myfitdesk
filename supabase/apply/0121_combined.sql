begin;
-- ═══════════════════════════════════════════════════════════════════════
-- 0121 — Smart Access, Phase 1: the biometric device registry.
--
-- REQUIRES 0113 (Smart Access) and 0115 (staff attendance) applied first.
-- Additive: two new tables, one function, one trigger swap. Nothing existing
-- is dropped or rewritten.
--
-- An eSSL device identifies itself by serial number alone (SN=…, no token),
-- so the serial → gym mapping is the whole trust boundary of the push
-- receiver (/iclock). Only a platform admin can link a serial to a gym and
-- branch (AdminMyFitdesk 1034). The gym owner sees it read-only.
--
--   biometric_devices            linked serials. One serial belongs to one gym.
--   biometric_unclaimed_devices  serials that called in but are linked to no
--                                gym. Their punches are never ingested.
--   biometric_device_checkin()   the receiver's one call per request: records
--                                the sighting, reports whether punches may be
--                                ingested, and keeps attendance coverage
--                                honest across several devices.
-- ═══════════════════════════════════════════════════════════════════════

-- ───────────────────────────────────────────────────────────────────────
-- 1. biometric_devices
-- ───────────────────────────────────────────────────────────────────────
create table if not exists public.biometric_devices (
  id uuid primary key default gen_random_uuid(),
  serial text not null check (serial ~ '^[A-Z0-9_-]{1,64}$'),
  organization_id uuid not null,
  integration_id uuid not null,
  -- The branch decides which timezone the device's wall-clock punches are in.
  branch_id uuid not null,
  label text check (label is null or char_length(btrim(label)) between 1 and 80),
  firmware text check (firmware is null or char_length(firmware) <= 80),
  status text not null default 'active' check (status in ('active', 'disabled')),
  first_seen_at timestamptz,
  last_seen_at timestamptz,
  -- "Everything this device holds up to here has reached us", advanced by its
  -- polls. The integration's last_successful_sync_at is the minimum of these
  -- across the gym's active devices, so a second branch's device that is
  -- offline cannot be papered over by the first one's polls.
  covered_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint biometric_devices_serial_key unique (serial),
  foreign key (integration_id, organization_id)
    references public.biometric_integrations (id, organization_id) on delete restrict,
  foreign key (branch_id, organization_id)
    references public.branches (id, organization_id) on delete restrict
);
create index if not exists biometric_devices_integration_idx on public.biometric_devices (integration_id);

drop trigger if exists set_updated_at on public.biometric_devices;
create trigger set_updated_at before update on public.biometric_devices
  for each row execute function app.set_updated_at();

-- A device may be relabelled, moved between branches or disabled. It can never
-- be re-pointed at another gym or serial: unlink and link again instead.
create or replace function app.biometric_devices_immutable_keys()
returns trigger
language plpgsql
set search_path = public, app, pg_temp
as $$
begin
  if new.serial is distinct from old.serial
     or new.organization_id is distinct from old.organization_id
     or new.integration_id is distinct from old.integration_id then
    raise exception 'A device cannot be moved to another gym. Unlink it and link it again.' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists biometric_devices_immutable_keys on public.biometric_devices;
create trigger biometric_devices_immutable_keys
  before update on public.biometric_devices
  for each row execute function app.biometric_devices_immutable_keys();

-- ───────────────────────────────────────────────────────────────────────
-- 2. biometric_unclaimed_devices — serials seen with no gym. Platform-admin
--    eyes only (through AdminMyFitdesk RPCs). No policy of any kind.
-- ───────────────────────────────────────────────────────────────────────
create table if not exists public.biometric_unclaimed_devices (
  serial text primary key check (serial ~ '^[A-Z0-9_-]{1,64}$'),
  firmware text check (firmware is null or char_length(firmware) <= 80),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

-- ───────────────────────────────────────────────────────────────────────
-- 3. RLS. The gym OWNER may read its devices, and only while Smart Access is
--    active. A serial is the only thing a device proves about itself, so it
--    is not shown to staff or trainers. No client write policy exists.
-- ───────────────────────────────────────────────────────────────────────
alter table public.biometric_devices enable row level security;
alter table public.biometric_devices force row level security;
alter table public.biometric_unclaimed_devices enable row level security;
alter table public.biometric_unclaimed_devices force row level security;

revoke all on public.biometric_devices, public.biometric_unclaimed_devices from anon, authenticated;
grant select on public.biometric_devices to authenticated;
grant all on public.biometric_devices, public.biometric_unclaimed_devices to service_role;

drop policy if exists biometric_devices_select_owner on public.biometric_devices;
create policy biometric_devices_select_owner on public.biometric_devices
  for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner(organization_id)
    and app.smart_access_active(organization_id)
  );

-- Link, relabel, move and unlink show in the gym's Activity screen. Polls only
-- touch last_seen_at / firmware / covered_until, which are deliberately not in
-- this column list, so a device calling in every minute writes no audit rows.
drop trigger if exists audit_biometric_devices on public.biometric_devices;
create trigger audit_biometric_devices
  after insert or delete or update of label, status, branch_id on public.biometric_devices
  for each row execute function app.write_audit();

-- 0113 audited EVERY update of biometric_integrations, which was harmless while
-- only a batch of punches touched last_event_received_at. With devices
-- advancing last_successful_sync_at it would write an audit row every few
-- minutes per gym. Audit what an admin or owner can actually change.
drop trigger if exists audit_biometric_integrations on public.biometric_integrations;
create trigger audit_biometric_integrations
  after insert or delete or update of configuration_status, is_enabled, integration_name, activated_at
  on public.biometric_integrations
  for each row execute function app.write_audit();

-- ───────────────────────────────────────────────────────────────────────
-- 4. biometric_device_checkin — called by the /iclock receiver with the
--    service role, once per device request.
--
--    Returns {linked:false} for a serial no gym owns (and remembers it, up to
--    500 distinct serials so random traffic cannot grow the table without
--    bound). For a linked device it returns the branch timezone and whether
--    punches may be ingested right now: the device is enabled AND the gym's
--    Smart Access is active (entitled + enabled + verified).
--
--    p_advance_coverage is true only for a command poll. A poll proves the
--    device is online, and a device flushes its buffered punches as soon as it
--    reconnects, so everything up to about now is in. Coverage is set 2
--    minutes behind now, and the gym-wide value only moves once the slowest
--    active device has moved it by 10 minutes.
-- ───────────────────────────────────────────────────────────────────────
create or replace function public.biometric_device_checkin(
  p_serial text,
  p_firmware text default null,
  p_advance_coverage boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_firmware text := nullif(left(btrim(coalesce(p_firmware, '')), 80), '');
  v_dev public.biometric_devices%rowtype;
  v_tz text;
  v_active boolean;
  v_heartbeat boolean;
  v_advance boolean;
  v_min timestamptz;
  v_current timestamptz;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_serial !~ '^[A-Z0-9_-]{1,64}$' then
    raise exception 'Invalid device serial' using errcode = '22023';
  end if;

  select * into v_dev from public.biometric_devices where serial = v_serial;

  if not found then
    update public.biometric_unclaimed_devices
       set last_seen_at = now(), firmware = coalesce(v_firmware, firmware)
     where serial = v_serial and last_seen_at < now() - interval '1 minute';
    if not found
       and not exists (select 1 from public.biometric_unclaimed_devices where serial = v_serial)
       and (select count(*) from public.biometric_unclaimed_devices) < 500 then
      insert into public.biometric_unclaimed_devices (serial, firmware)
      values (v_serial, v_firmware)
      on conflict (serial) do nothing;
    end if;
    return jsonb_build_object('linked', false);
  end if;

  v_active := v_dev.status = 'active' and app.smart_access_active(v_dev.organization_id);
  select b.timezone into v_tz from public.branches b where b.id = v_dev.branch_id;

  v_heartbeat := v_dev.last_seen_at is null
              or v_dev.last_seen_at < now() - interval '1 minute'
              or (v_firmware is not null and v_firmware is distinct from v_dev.firmware);
  v_advance := p_advance_coverage and v_active
           and (v_dev.covered_until is null or v_dev.covered_until < now() - interval '3 minutes');

  if v_heartbeat or v_advance then
    update public.biometric_devices
       set first_seen_at = coalesce(first_seen_at, now()),
           last_seen_at = case when v_heartbeat then now() else last_seen_at end,
           firmware = coalesce(v_firmware, firmware),
           covered_until = case
             when v_advance then greatest(coalesce(covered_until, '-infinity'::timestamptz), now() - interval '2 minutes')
             else covered_until
           end
     where id = v_dev.id;
  end if;

  if v_advance then
    -- A device that has never reported coverage holds the gym-wide value back.
    select min(coalesce(d.covered_until, '-infinity'::timestamptz)) into v_min
      from public.biometric_devices d
     where d.integration_id = v_dev.integration_id and d.status = 'active';
    select i.last_successful_sync_at into v_current
      from public.biometric_integrations i where i.id = v_dev.integration_id;
    if v_min is not null and v_min > '-infinity'::timestamptz
       and (v_current is null or v_min > v_current + interval '10 minutes') then
      update public.biometric_integrations
         set last_successful_sync_at = least(v_min, now())
       where id = v_dev.integration_id;
    end if;
  end if;

  return jsonb_build_object(
    'linked', true,
    'device_id', v_dev.id,
    'organization_id', v_dev.organization_id,
    'integration_id', v_dev.integration_id,
    'branch_id', v_dev.branch_id,
    'timezone', coalesce(v_tz, 'Asia/Kolkata'),
    'status', v_dev.status,
    'active', v_active
  );
end;
$$;

-- Both revokes (PUBLIC and the explicit anon/authenticated default grants).
revoke execute on function public.biometric_device_checkin(text, text, boolean) from public, anon, authenticated;
grant execute on function public.biometric_device_checkin(text, text, boolean) to service_role;
revoke execute on function app.biometric_devices_immutable_keys() from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
