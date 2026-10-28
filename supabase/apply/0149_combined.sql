-- 0149 combined: sync a member's name to the door device. Paste into the SQL Editor.
begin;
-- 0149: send a member's name to the door device together with their access dates, and when the
-- name is edited in MyFitDesk. Requires 0137 (sparse date updates) and 0146.
--
-- The name rides on the same sparse "DATA UPDATE user Pin=..." command the dates use, so a rename
-- is just another revision of that command. It is OFF until a device is opened for it:
--   * biometric_devices.name_update_firmware / name_update_verified_at: the exact firmware on
--     which a name-carrying update has been proven to keep face and fingerprint (device-wide), or
--   * app.biometric_name_trials: one member on one device, for one hour, to run that proof.
-- With neither, every command is byte-for-byte what it was before this migration.
--
-- A name that cleans down to nothing (for example one written only in another script) is never
-- sent, so the device keeps the name it has rather than being overwritten with "Member".

alter table public.biometric_devices
  add column if not exists name_update_firmware text,
  add column if not exists name_update_verified_at timestamptz;
alter table public.biometric_device_enrollments
  add column if not exists desired_name text,
  add column if not exists confirmed_name text;
alter table public.biometric_device_commands
  add column if not exists device_name text;

create table if not exists app.biometric_name_trials (
  device_id uuid not null references public.biometric_devices(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  firmware text not null check (firmware <> ''),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  primary key (device_id, member_id),
  check (expires_at > created_at and expires_at <= created_at + interval '60 minutes')
);
alter table app.biometric_name_trials enable row level security;
revoke all on app.biometric_name_trials from public, anon, authenticated, service_role;

-- The name as the device will show it, or null when there is nothing safe to send.
create or replace function app.biometric_name_for_device(p_first text, p_last text)
returns text language sql immutable set search_path = pg_catalog, pg_temp as $$
  select nullif(btrim(left(btrim(regexp_replace(coalesce(concat_ws(' ', p_first, p_last), ''), '[^A-Za-z0-9 .''-]', '', 'g')), 24)), '');
$$;

-- The name to put on an update for this member on this device, or null (not allowed / nothing safe).
create or replace function app.biometric_member_device_name(p_device uuid, p_member uuid)
returns text language plpgsql stable security definer set search_path = public, app, pg_temp as $$
begin
  if not app.biometric_validity_supported(p_device) then return null; end if;
  if not exists (
    select 1 from public.biometric_devices d
     where d.id = p_device and nullif(d.firmware, '') is not null
       and ((d.name_update_verified_at is not null and d.name_update_firmware = d.firmware)
         or exists (select 1 from app.biometric_name_trials t
                     where t.device_id = d.id and t.member_id = p_member
                       and t.firmware = d.firmware and t.expires_at > now()))
  ) then return null; end if;
  return (select app.biometric_name_for_device(m.first_name, m.last_name) from public.members m where m.id = p_member);
end $$;

-- Same command as app.biometric_validity_text(pin, start, end) plus the name when there is one.
create or replace function app.biometric_validity_text(p_pin text, p_start date, p_end date, p_name text)
returns text language plpgsql immutable set search_path = app, pg_temp as $$
declare v_text text := app.biometric_validity_text(p_pin, p_start, p_end);
begin
  if p_name is null then return v_text; end if;
  if p_name !~ '^[A-Za-z0-9 .''-]{1,24}$' then raise exception 'Invalid device name' using errcode = '22023'; end if;
  return v_text || E'\tName=' || p_name;
end $$;

create or replace function app.queue_member_validity(p_member_id uuid, p_serial text default null)
returns integer language plpgsql security definer set search_path = public, app, pg_temp as $$
declare m public.members%rowtype; w record; e public.biometric_device_enrollments%rowtype; d record;
 v_done integer := 0; v_updated integer; v_name text;
begin
 select * into m from public.members where id = p_member_id;
 if not found or m.deleted_at is not null or not app.smart_access_active(m.organization_id) then return 0; end if;
 select * into w from app.member_door_window(m.id);
 for d in select x.id, x.serial from public.biometric_devices x join public.biometric_device_enrollments i on i.device_id = x.id
   where i.member_id = m.id and i.organization_id = m.organization_id and i.enabled and x.status = 'active' and x.push_dialect = 'acc'
     and (p_serial is null or x.serial = upper(btrim(p_serial))) order by x.id
 loop
   perform pg_advisory_xact_lock(hashtextextended('essl-validity:' || d.id::text || ':' || m.id::text, 0));
   select * into e from public.biometric_device_enrollments where device_id = d.id and member_id = m.id and enabled for update;
   if not found then continue; end if;
   v_name := app.biometric_member_device_name(d.id, m.id);
   -- The revision moves when the dates move, or when the name the device should show moves, or when
   -- everything is settled but the device was never told this name (for example a trial expired).
   update public.biometric_device_enrollments set desired_valid_from = w.start_date, desired_valid_until = w.end_date,
     desired_validity_revision = desired_validity_revision + case
       when desired_valid_from is distinct from w.start_date or desired_valid_until is distinct from w.end_date or desired_validity_revision = 0 then 1
       when v_name is not null and desired_name is distinct from v_name then 1
       when v_name is not null and validity_confirmed_at is not null and confirmed_validity_revision = desired_validity_revision
            and confirmed_name is distinct from v_name then 1
       else 0 end,
     desired_name = coalesce(v_name, desired_name),
     validity_evaluated_at = clock_timestamp() where id = e.id returning * into e;
   -- A queued creation can still use a complete new-user row. Never rewrite an existing one.
   update public.biometric_device_commands set command_text = app.biometric_upsert_text('acc', e.enrollment_id, concat_ws(' ', m.first_name, m.last_name), m.id),
     validity_start_date = w.start_date, validity_end_date = w.end_date, validity_revision = e.desired_validity_revision
     where device_enrollment_id = e.id and kind = 'upsert_user' and status = 'queued' and not e.is_present;
   get diagnostics v_updated = row_count;
   if v_updated > 0 then v_done := v_done + 1; continue; end if;
   if not e.is_present and not exists (select 1 from public.biometric_device_commands where device_enrollment_id = e.id and kind = 'upsert_user' and status = 'sent') then continue; end if;
   if e.confirmed_validity_revision = e.desired_validity_revision and e.validity_confirmed_at is not null then continue; end if;
   update public.biometric_device_commands set command_text = app.biometric_validity_text(e.enrollment_id, w.start_date, w.end_date, v_name),
     validity_start_date = w.start_date, validity_end_date = w.end_date, validity_revision = e.desired_validity_revision,
     device_name = v_name, expires_at = now() + interval '30 days'
     where device_enrollment_id = e.id and kind = 'set_validity' and status = 'queued';
   if found then v_done := v_done + 1; continue; end if;
   if exists (select 1 from public.biometric_device_commands where device_enrollment_id = e.id and kind = 'set_validity'
       and validity_revision = e.desired_validity_revision and (status = 'sent' or (status in ('failed', 'expired') and completed_at > now() - interval '30 seconds'))) then continue; end if;
   insert into public.biometric_device_commands(organization_id, integration_id, device_serial, device_enrollment_id, kind, enrollment_id, member_id, command_text, requested_by, expires_at,
     validity_start_date, validity_end_date, validity_revision, device_name)
     values (e.organization_id, e.integration_id, e.device_serial, e.id, 'set_validity', e.enrollment_id, m.id,
       app.biometric_validity_text(e.enrollment_id, w.start_date, w.end_date, v_name), auth.uid(), now() + interval '30 days', w.start_date, w.end_date, e.desired_validity_revision, v_name)
     on conflict (integration_id, device_serial, (coalesce(enrollment_id, ''))) where kind = 'set_validity' and status = 'queued' do nothing;
   v_done := v_done + 1;
 end loop;
 return v_done;
end $$;

-- The command guard rebuilds a set_validity row's text on insert; it must carry the name too.
create or replace function app.biometric_command_identity_guard()
returns trigger language plpgsql security definer set search_path = public, app, pg_temp as $$
declare v_identity public.biometric_device_enrollments%rowtype; w record; v_name text;
begin
  if new.kind in ('info', 'sync_users') then return new; end if;
  select e.* into v_identity from public.biometric_device_enrollments e
    join public.biometric_devices d on d.id = e.device_id and d.serial = new.device_serial
   where e.organization_id = new.organization_id and e.integration_id = new.integration_id
     and e.enrollment_id = new.enrollment_id and e.member_id = new.member_id
     and (e.enabled or new.kind in ('delete_user', 'delete_authorization'))
     and d.status = 'active';
  if not found or (new.device_enrollment_id is not null and new.device_enrollment_id <> v_identity.id) then
    raise exception 'Confirm this member''s ID on this device before sending a command.' using errcode = '22023';
  end if;
  new.device_enrollment_id := v_identity.id;
  if app.biometric_inventory_ready(v_identity.device_id) then
    select r.completed_at, r.command_id into new.inventory_verified_at, new.inventory_read_command_id
      from app.biometric_inventory_reads r where r.device_id = v_identity.device_id;
  end if;
  if new.kind in ('upsert_user', 'set_validity') then
    if new.kind = 'upsert_user' and v_identity.is_present then
      raise exception 'This user already exists. Update access without replacing their saved details.' using errcode = '22023';
    end if;
    select * into w from app.member_door_window(new.member_id);
    v_name := case when new.kind = 'set_validity' then app.biometric_member_device_name(v_identity.device_id, new.member_id) end;
    update public.biometric_device_enrollments set desired_valid_from = w.start_date, desired_valid_until = w.end_date,
      desired_validity_revision = desired_validity_revision + case
        when desired_valid_from is distinct from w.start_date or desired_valid_until is distinct from w.end_date or desired_validity_revision = 0 then 1
        when v_name is not null and desired_name is distinct from v_name then 1
        else 0 end,
      desired_name = coalesce(v_name, desired_name),
      validity_evaluated_at = clock_timestamp() where id = v_identity.id returning * into v_identity;
    new.validity_start_date := w.start_date; new.validity_end_date := w.end_date; new.validity_revision := v_identity.desired_validity_revision;
    if new.kind = 'set_validity' then
      new.device_name := v_name;
      new.command_text := app.biometric_validity_text(new.enrollment_id, w.start_date, w.end_date, v_name);
    end if;
  end if;
  return new;
end $$;

-- Record what the device was told once it says the update worked.
create or replace function app.biometric_name_confirm()
returns trigger language plpgsql security definer set search_path = public, app, pg_temp as $$
begin
  update public.biometric_device_enrollments set confirmed_name = new.device_name
    where id = new.device_enrollment_id;
  return null;
end $$;
drop trigger if exists biometric_name_confirm on public.biometric_device_commands;
create trigger biometric_name_confirm after update of status on public.biometric_device_commands
  for each row when (new.status = 'succeeded' and old.status is distinct from 'succeeded'
                     and new.kind = 'set_validity' and new.device_name is not null)
  execute function app.biometric_name_confirm();

-- Editing a member's name in MyFitDesk queues the update. Failure here must never block the edit;
-- the reconciliation at the device's next poll queues it again.
create or replace function app.biometric_member_name_sync()
returns trigger language plpgsql security definer set search_path = public, app, pg_temp as $$
begin
  if new.deleted_at is null and (new.first_name is distinct from old.first_name or new.last_name is distinct from old.last_name) then
    begin perform app.queue_member_validity(new.id);
    exception when others then raise warning 'Device name update pending; reconciliation will retry.'; end;
  end if;
  return null;
end $$;
drop trigger if exists biometric_member_name_sync on public.members;
create trigger biometric_member_name_sync after update of first_name, last_name on public.members
  for each row execute function app.biometric_member_name_sync();

do $permissions$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'app' and p.proname in ('biometric_name_for_device', 'biometric_member_device_name', 'biometric_validity_text',
    'queue_member_validity', 'biometric_command_identity_guard', 'biometric_name_confirm', 'biometric_member_name_sync')
 loop execute format('revoke all on function %s from public,anon,authenticated,service_role', f.signature); end loop;
end $permissions$;
commit;
