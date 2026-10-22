begin;
-- ═══════════════════════════════════════════════════════════════════════
-- 0123 — Smart Access: a history for every device, and one deliberate way to
-- change a device's serial number.
--
-- REQUIRES 0121 (devices). Additive: one table, two triggers.
--
--   biometric_device_history   one row per change to a device: linked, serial
--                              changed, moved to another branch, disabled /
--                              enabled, relabelled, unlinked. What changed
--                              (from -> to), WHY, and who. Written by a trigger
--                              on biometric_devices, so no path can change a
--                              device without leaving a row, including a change
--                              made directly in the database (recorded with a
--                              "no reason recorded" note instead of a reason).
--                              Platform-admin eyes only (AdminMyFitdesk 1035).
--
-- The reason comes from a transaction-local setting, app.device_reason, that
-- the admin functions set just before they change a device. Poll traffic only
-- touches last_seen_at, firmware and covered_until, which are not tracked here.
--
-- A serial identifies the physical device and is the whole trust boundary of
-- the receiver, so it stays locked against ordinary updates. It can change only
-- through the admin function, which sets app.allow_device_serial_change for
-- the length of that one transaction, requires a reason, and refuses a serial
-- that another gym has linked. The gym and integration can never change.
-- ═══════════════════════════════════════════════════════════════════════

create table if not exists public.biometric_device_history (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  -- Not a foreign key: the history outlives an unlinked device.
  device_id uuid not null,
  -- The serial the device had when this happened.
  serial text not null,
  event text not null
    check (event in ('linked', 'serial_changed', 'moved', 'disabled', 'enabled', 'relabelled', 'unlinked')),
  -- {"serial": {"from": "A", "to": "B"}, "status": {...}} for a change; the
  -- device's fields for a link or an unlink.
  details jsonb not null default '{}'::jsonb,
  reason text not null check (char_length(reason) between 1 and 500),
  actor_id uuid,
  at timestamptz not null default now()
);
create index if not exists biometric_device_history_org_idx
  on public.biometric_device_history (organization_id, at desc);
create index if not exists biometric_device_history_device_idx
  on public.biometric_device_history (device_id, at desc);

alter table public.biometric_device_history enable row level security;
alter table public.biometric_device_history force row level security;
revoke all on public.biometric_device_history from anon, authenticated;
grant all on public.biometric_device_history to service_role;

create or replace function app.biometric_devices_record_history()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_reason text := left(nullif(btrim(coalesce(current_setting('app.device_reason', true), '')), ''), 500);
  v_event text;
  v_details jsonb := '{}'::jsonb;
begin
  v_reason := coalesce(v_reason, 'Changed directly in the database (no reason recorded)');

  if tg_op = 'INSERT' then
    insert into public.biometric_device_history (organization_id, device_id, serial, event, details, reason, actor_id)
    values (new.organization_id, new.id, new.serial, 'linked',
            jsonb_build_object('serial', new.serial, 'branch_id', new.branch_id, 'label', new.label),
            v_reason, auth.uid());
    return null;
  end if;

  if tg_op = 'DELETE' then
    insert into public.biometric_device_history (organization_id, device_id, serial, event, details, reason, actor_id)
    values (old.organization_id, old.id, old.serial, 'unlinked',
            jsonb_build_object('serial', old.serial, 'branch_id', old.branch_id, 'label', old.label, 'status', old.status),
            v_reason, auth.uid());
    return null;
  end if;

  if new.serial is distinct from old.serial then
    v_details := v_details || jsonb_build_object('serial', jsonb_build_object('from', old.serial, 'to', new.serial));
    v_event := 'serial_changed';
  end if;
  if new.branch_id is distinct from old.branch_id then
    v_details := v_details || jsonb_build_object('branch_id', jsonb_build_object('from', old.branch_id, 'to', new.branch_id));
    v_event := coalesce(v_event, 'moved');
  end if;
  if new.status is distinct from old.status then
    v_details := v_details || jsonb_build_object('status', jsonb_build_object('from', old.status, 'to', new.status));
    v_event := coalesce(v_event, case new.status when 'disabled' then 'disabled' else 'enabled' end);
  end if;
  if new.label is distinct from old.label then
    v_details := v_details || jsonb_build_object('label', jsonb_build_object('from', old.label, 'to', new.label));
    v_event := coalesce(v_event, 'relabelled');
  end if;
  if v_event is null then
    return null;
  end if;

  insert into public.biometric_device_history (organization_id, device_id, serial, event, details, reason, actor_id)
  values (new.organization_id, new.id, new.serial, v_event, v_details, v_reason, auth.uid());
  return null;
end;
$$;

drop trigger if exists biometric_devices_history on public.biometric_devices;
create trigger biometric_devices_history
  after insert or delete or update of serial, branch_id, status, label on public.biometric_devices
  for each row execute function app.biometric_devices_record_history();

-- Devices that were linked before history existed get a first entry.
insert into public.biometric_device_history (organization_id, device_id, serial, event, details, reason, actor_id, at)
select d.organization_id, d.id, d.serial, 'linked',
       jsonb_build_object('serial', d.serial, 'branch_id', d.branch_id, 'label', d.label),
       'Linked before history was recorded', null, d.created_at
  from public.biometric_devices d
 where not exists (select 1 from public.biometric_device_history h where h.device_id = d.id);

-- The gym and integration are fixed for good. The serial is fixed too, except
-- inside the admin function that changes it with a reason.
create or replace function app.biometric_devices_immutable_keys()
returns trigger
language plpgsql
set search_path = public, app, pg_temp
as $$
begin
  if new.organization_id is distinct from old.organization_id
     or new.integration_id is distinct from old.integration_id then
    raise exception 'A device cannot be moved to another gym. Unlink it and link it again.' using errcode = '42501';
  end if;
  if new.serial is distinct from old.serial
     and coalesce(current_setting('app.allow_device_serial_change', true), '') <> 'on' then
    raise exception 'A serial can only be changed with a reason, from the platform admin screen.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function app.biometric_devices_record_history() from public, anon, authenticated;
revoke execute on function app.biometric_devices_immutable_keys() from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
