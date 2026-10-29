-- 0153 combined: run once in the dev SQL Editor (pgedlnxuuelmtpmbkdwm). Safe to run again.
begin;
-- 0153: a door device shows as offline within seconds of going quiet, and as connected again
-- as soon as it checks in.
--
-- Until now "connected" meant "the app recorded a check-in in the last 3 minutes". The relay
-- (workers/essl-relay) answers a device's routine pings itself and tells the app only once a
-- minute, so an unplugged device kept showing "Connected" for up to 3 minutes. The relay now
-- also notices silence (about 12 seconds) and tells the app once, which lands here.
--
-- The rule becomes: a device is connected when its last check-in is under 3 minutes old AND the
-- relay has not reported it silent since. A check-in clears the report, so a returning device is
-- connected at once. If the relay's report is ever lost, the old 3-minute rule still applies, so
-- this can only make "offline" appear sooner, never hide a dead device.
--
-- Needs 0121 (biometric_devices, biometric_device_checkin) and 0122 (list_member_devices).

alter table public.biometric_devices
  add column if not exists offline_reported_at timestamptz;

comment on column public.biometric_devices.offline_reported_at is
  'When the relay told the app this device had gone silent. Cleared by the next check-in.';

-- ---------------------------------------------------------------------------
-- The relay's report. Service role only (the /iclock receiver calls it after verifying the
-- relay's signature). A device that checked in within the last 5 seconds is ignored: the report
-- was decided before that check-in and is stale (the device came back while it was in flight).
-- ---------------------------------------------------------------------------
create or replace function public.biometric_device_report_offline(p_serial text)
returns boolean
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_marked boolean := false;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_serial !~ '^[A-Z0-9_-]{1,64}$' then
    raise exception 'Invalid device serial' using errcode = '22023';
  end if;

  update public.biometric_devices
     set offline_reported_at = now()
   where serial = v_serial
     and (last_seen_at is null or last_seen_at < now() - interval '5 seconds');
  v_marked := found;
  return v_marked;
end;
$$;

revoke execute on function public.biometric_device_report_offline(text) from public, anon, authenticated;
grant execute on function public.biometric_device_report_offline(text) to service_role;

-- ---------------------------------------------------------------------------
-- A check-in from a device the relay had reported silent always counts as a heartbeat (it is
-- recorded even when the last one is under a minute old) and clears the report.
-- Everything else in this function is unchanged from 0121.
-- ---------------------------------------------------------------------------
create or replace function public.biometric_device_checkin(
  p_serial text,
  p_firmware text default null,
  p_advance_coverage boolean default false
) returns jsonb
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
              or v_dev.offline_reported_at is not null
              or (v_firmware is not null and v_firmware is distinct from v_dev.firmware);
  v_advance := p_advance_coverage and v_active
           and (v_dev.covered_until is null or v_dev.covered_until < now() - interval '3 minutes');

  if v_heartbeat or v_advance then
    update public.biometric_devices
       set first_seen_at = coalesce(first_seen_at, now()),
           last_seen_at = case when v_heartbeat then now() else last_seen_at end,
           offline_reported_at = case when v_heartbeat then null else offline_reported_at end,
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

revoke execute on function public.biometric_device_checkin(text, text, boolean) from public, anon, authenticated;
grant execute on function public.biometric_device_checkin(text, text, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- "online" now also respects the relay's report. Otherwise identical to 0122.
-- ---------------------------------------------------------------------------
create or replace function public.list_member_devices(p_member_id uuid)
returns table (id uuid, label text, branch_name text, same_branch boolean, online boolean)
language plpgsql
stable
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_member public.members%rowtype;
begin
  select * into v_member from public.members where members.id = p_member_id;
  if not found or v_member.deleted_at is not null then
    return;
  end if;
  if auth.uid() is null
     or not (v_member.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_member.organization_id)
     or not (v_member.branch_id = any (app.current_user_branch_ids()))
     or not app.smart_access_active(v_member.organization_id) then
    return;
  end if;
  return query
  select d.id,
         coalesce(d.label, 'Device ' || right(d.serial, 4)),
         b.name,
         d.branch_id = v_member.branch_id,
         coalesce(d.last_seen_at > now() - interval '3 minutes' and d.offline_reported_at is null, false)
    from public.biometric_devices d
    join public.branches b on b.id = d.branch_id
   where d.organization_id = v_member.organization_id
     and d.status = 'active'
     and (app.is_owner(d.organization_id) or d.branch_id = any (app.current_user_branch_ids()))
   order by (d.branch_id = v_member.branch_id) desc, d.created_at;
end;
$$;

revoke execute on function public.list_member_devices(uuid) from public, anon;
grant execute on function public.list_member_devices(uuid) to authenticated;
commit;
