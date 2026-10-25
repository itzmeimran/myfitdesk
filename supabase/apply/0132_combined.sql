begin;
-- ═══════════════════════════════════════════════════════════════════════
-- 0132 — Smart Access: the door enforces each member's membership dates.
--
-- REQUIRES 0131 (door-control mode in the queue) and the core member_subscriptions table.
--
-- The door device, in door-control mode, refuses a person outside their StartTime..EndTime
-- (event 29), by itself, even with the network down. Proven on the real device 2026-10-25 with
-- fingerprints: EndTime = today still opens the door (the last day is inclusive); StartTime =
-- tomorrow is refused. Dates are sent as YYYYMMDD, 0 = no limit. Strict: no grace days.
--
-- What this does
--   1. app.member_door_window(member): the one place that turns a member's membership terms into
--      the device's window. Terms that are active and not over (live or booked) form the window:
--      earliest start .. latest end, so a renewal paid in advance extends it with no gap at the
--      door. No such term (never had one, cancelled, frozen, lapsed) = an end date of yesterday,
--      which the door refuses. "Today" is the member's branch's own calendar day.
--   2. A new command kind `set_validity`: rewrites the person's row on the device with those dates.
--      Written only by the queue itself (app.queue_member_validity); clients cannot queue it.
--   3. A trigger on member_subscriptions (sell, renew, cancel, freeze, unfreeze, edit dates,
--      void): every path that changes a term, web, Android, admin or SQL, queues the new window.
--      It can never stop a sale: a fault is raised as a warning only.
--   4. Waiting updates are merged, not stacked: a second change while one is queued rewrites the
--      queued command. One that the device is already answering does not block the next
--      (the one-outstanding index no longer covers this kind while it is in flight).
--   5. A new person on a door-control device is created with their window already in the row, so
--      there is no moment when a new person can open the door unrestricted.
--   6. A set_validity that the device took but never answered is asked again (like a delete),
--      and waits 30 days rather than 24 hours: a wrong date at the door is worse than a late one.
--   7. public.queue_validity_backfill(device): the owner can queue the window for everyone
--      MyFitDesk put on a device (one time, for people created before this).
--
-- Only IDs MyFitDesk allocated itself are ever rewritten (a rewrite blanks card and password), and
-- only door-control devices that hold the person (or are about to). Attendance-mode devices cannot
-- enforce dates and get nothing.
--
-- Known limits (see SMART-ACCESS.md): the device keeps ONE window per person, so two memberships
-- with a gap between them leave the gap open; a term that only starts being paid for when a UPI
-- payment is confirmed moves the door only then; nothing re-sends the window at midnight, because
-- the device itself enforces the dates it was given.

-- ───────────────────────────────────────────────────────────────────────
-- 1. The kind, and the index that keeps one of each waiting.
-- ───────────────────────────────────────────────────────────────────────
do $$
declare
  v_name text;
begin
  for v_name in
    select conname from pg_constraint
     where conrelid = 'public.biometric_device_commands'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%upsert_user%'
  loop
    execute format('alter table public.biometric_device_commands drop constraint %I', v_name);
  end loop;
  alter table public.biometric_device_commands
    add constraint biometric_device_commands_kind_check
    check (kind in ('info', 'sync_users', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint',
                    'delete_user', 'authorize_user', 'delete_authorization', 'set_validity'));
end;
$$;

drop index if exists public.biometric_device_commands_one_outstanding;
create unique index biometric_device_commands_one_outstanding
  on public.biometric_device_commands (integration_id, device_serial, kind, coalesce(enrollment_id, ''))
  where status in ('queued', 'sent') and kind <> 'set_validity';
-- A validity update may be queued while the previous one is with the device, but only one waits.
drop index if exists public.biometric_device_commands_one_queued_validity;
create unique index biometric_device_commands_one_queued_validity
  on public.biometric_device_commands (integration_id, device_serial, coalesce(enrollment_id, ''))
  where kind = 'set_validity' and status = 'queued';

-- ───────────────────────────────────────────────────────────────────────
-- 2. The window.
-- ───────────────────────────────────────────────────────────────────────
create or replace function app.member_door_window(p_member_id uuid)
returns table (start_date date, end_date date)
language plpgsql
stable
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_today date;
  v_start date;
  v_end date;
begin
  select (now() at time zone coalesce(b.timezone, 'Asia/Kolkata'))::date into v_today
    from public.members m
    left join public.branches b on b.id = m.branch_id and b.organization_id = m.organization_id
   where m.id = p_member_id;
  if v_today is null then
    v_today := (now() at time zone 'Asia/Kolkata')::date;
  end if;

  -- Active and not yet over: the current term and any booked renewal.
  select min(s.start_date), max(s.end_date) into v_start, v_end
    from public.member_subscriptions s
   where s.member_id = p_member_id and s.deleted_at is null
     and s.status = 'active' and s.end_date >= v_today;

  if v_end is null then
    -- Nothing that opens the door: yesterday, which the door refuses.
    return query select null::date, v_today - 1;
  else
    return query select v_start, v_end;
  end if;
end;
$$;

-- YYYYMMDD, or 0 for "no limit".
create or replace function app.biometric_door_date(p_date date)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case when p_date is null then '0' else to_char(p_date, 'YYYYMMDD') end;
$$;

-- The person's row on a door-control device, with their window. Same row 0131 wrote for a new
-- person, but with the dates in it.
create or replace function app.biometric_user_row_text(
  p_enrollment_id text,
  p_name text,
  p_start date,
  p_end date
)
returns text
language plpgsql
immutable
set search_path = pg_catalog, app, pg_temp
as $$
begin
  if p_enrollment_id is null or p_enrollment_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then
    raise exception 'Invalid enrollment ID' using errcode = '22023';
  end if;
  return 'DATA UPDATE user CardNo=' || E'\tPin=' || p_enrollment_id
    || E'\tPassword=\tGroup=1\tStartTime=' || app.biometric_door_date(p_start)
    || E'\tEndTime=' || app.biometric_door_date(p_end)
    || E'\tName=' || app.biometric_safe_name(p_name)
    || E'\tPrivilege=0';
end;
$$;

-- The creating row for a member: the old language gets the old row; a door-control device gets the
-- row with the member's window in it.
create or replace function app.biometric_upsert_text(
  p_dialect text,
  p_enrollment_id text,
  p_name text,
  p_member_id uuid
)
returns text
language plpgsql
stable
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_window record;
begin
  if coalesce(p_dialect, 'tna') <> 'acc' then
    return app.biometric_command_text_for(p_dialect, 'upsert_user', p_enrollment_id, p_name);
  end if;
  select * into v_window from app.member_door_window(p_member_id);
  return app.biometric_user_row_text(p_enrollment_id, p_name, v_window.start_date, v_window.end_date);
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 3. Queueing a window for one member (all their door-control devices, or one).
-- ───────────────────────────────────────────────────────────────────────
create or replace function app.queue_member_validity(p_member_id uuid, p_serial text default null)
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_member public.members%rowtype;
  v_window record;
  v_map record;
  v_dev record;
  v_text text;
  v_updated integer;
  v_done integer := 0;
begin
  select * into v_member from public.members where id = p_member_id;
  if not found or v_member.deleted_at is not null then
    return 0;
  end if;
  if not app.smart_access_active(v_member.organization_id) then
    return 0;
  end if;
  select * into v_window from app.member_door_window(p_member_id);

  -- Only IDs MyFitDesk allocated and the member still holds.
  for v_map in
    select m.integration_id, m.essl_enrollment_id as enrollment_id
      from public.member_biometric_enrollments m
      join public.biometric_enrollment_ids l
        on l.integration_id = m.integration_id and l.enrollment_id = m.essl_enrollment_id
     where m.member_id = p_member_id and l.holder = 'member' and l.member_id = p_member_id
       and l.source = 'allocated'
  loop
    v_text := app.biometric_user_row_text(
      v_map.enrollment_id, concat_ws(' ', v_member.first_name, v_member.last_name),
      v_window.start_date, v_window.end_date);

    for v_dev in
      select d.serial
        from public.biometric_devices d
       where d.integration_id = v_map.integration_id and d.status = 'active' and d.push_dialect = 'acc'
         and (p_serial is null or d.serial = upper(btrim(p_serial)))
         and (
           exists (select 1 from public.biometric_device_users u
                    where u.integration_id = d.integration_id and u.device_serial = d.serial
                      and u.enrollment_id = v_map.enrollment_id)
           or exists (select 1 from public.biometric_device_commands c
                       where c.integration_id = d.integration_id and c.device_serial = d.serial
                         and c.enrollment_id = v_map.enrollment_id and c.kind = 'upsert_user'
                         and c.status in ('queued', 'sent'))
         )
    loop
      -- A person still waiting to be created is created with the newest window.
      update public.biometric_device_commands
         set command_text = v_text
       where integration_id = v_map.integration_id and device_serial = v_dev.serial
         and enrollment_id = v_map.enrollment_id and kind = 'upsert_user' and status = 'queued';
      get diagnostics v_updated = row_count;

      -- A waiting validity update is rewritten, not stacked.
      update public.biometric_device_commands
         set command_text = v_text
       where integration_id = v_map.integration_id and device_serial = v_dev.serial
         and enrollment_id = v_map.enrollment_id and kind = 'set_validity' and status = 'queued';
      if found then
        v_done := v_done + 1;
        continue;
      end if;
      if v_updated > 0 then
        -- The creating row carries it and nothing else is needed.
        v_done := v_done + 1;
        continue;
      end if;

      begin
        insert into public.biometric_device_commands
          (organization_id, integration_id, device_serial, kind, enrollment_id, member_id,
           command_text, requested_by, expires_at)
        values (v_member.organization_id, v_map.integration_id, v_dev.serial, 'set_validity',
                v_map.enrollment_id, p_member_id, v_text, auth.uid(), now() + interval '30 days');
      exception when unique_violation then
        -- Lost a race with another queued update: rewrite that one.
        update public.biometric_device_commands
           set command_text = v_text
         where integration_id = v_map.integration_id and device_serial = v_dev.serial
           and enrollment_id = v_map.enrollment_id and kind = 'set_validity' and status = 'queued';
      end;
      v_done := v_done + 1;
    end loop;
  end loop;
  return v_done;
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 4. Every change to a term queues the new window.
-- ───────────────────────────────────────────────────────────────────────
create or replace function app.biometric_subscription_validity_sync()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_member uuid := coalesce(new.member_id, old.member_id);
begin
  begin
    -- Cheap exit for the vast majority of members: no door ID, nothing to do.
    if exists (select 1 from public.member_biometric_enrollments where member_id = v_member) then
      perform app.queue_member_validity(v_member);
    end if;
  exception when others then
    -- Never let the device side stop a membership being sold, frozen or cancelled.
    raise warning 'biometric_subscription_validity_sync failed for member %: %', v_member, sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists biometric_subscription_validity_sync on public.member_subscriptions;
create trigger biometric_subscription_validity_sync
  after insert or delete or update of status, start_date, end_date, deleted_at, member_id
  on public.member_subscriptions
  for each row
  execute function app.biometric_subscription_validity_sync();

-- ───────────────────────────────────────────────────────────────────────
-- 5. A new person is created with their window already in the row.
-- ───────────────────────────────────────────────────────────────────────
create or replace function public.queue_biometric_command(
  p_kind text,
  p_device_id uuid,
  p_member_id uuid default null,
  p_finger_id integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text;
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_ledger public.biometric_enrollment_ids%rowtype;
  v_enrollment text;
  v_text text;
  v_id uuid;
  v_credential text := app.biometric_credential_of(p_kind);
begin
  if p_kind not in ('info', 'sync_users', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint') then
    raise exception 'Unsupported command' using errcode = '22023';
  end if;
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  v_serial := v_dev.serial;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_dev.organization_id) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  -- Staff reach only the devices of their own branches.
  if not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;

  if p_kind = 'info' then
    if not app.is_owner(v_dev.organization_id) then
      raise exception 'Only the owner can read device information.' using errcode = '42501';
    end if;
    v_text := app.biometric_command_text_for(v_dev.push_dialect, 'info', null);
  elsif p_kind = 'sync_users' then
    -- Reading the device's users changes nothing on it, so staff of the branch may ask.
    v_text := app.biometric_command_text_for(v_dev.push_dialect, 'sync_users', null);
  else
    select * into v_member from public.members where id = p_member_id;
    if not found or v_member.deleted_at is not null or v_member.organization_id <> v_dev.organization_id then
      raise exception 'Member not found.' using errcode = 'P0002';
    end if;
    if not (v_member.branch_id = any (app.current_user_branch_ids())) then
      raise exception 'You cannot enroll this member.' using errcode = '42501';
    end if;

    -- A member's ID is the number MyFitDesk gives them the first time anything is queued for them:
    -- the lowest number nobody holds. "Nobody holds" has to mean nobody on the DEVICE, so the
    -- device's whole user list must have been read first (see 0126).
    select e.essl_enrollment_id into v_enrollment
      from public.member_biometric_enrollments e
     where e.integration_id = v_dev.integration_id and e.member_id = p_member_id;
    if v_enrollment is null then
      if v_dev.users_synced_at is null
         or exists (
           select 1 from public.biometric_device_commands c
            where c.integration_id = v_dev.integration_id and c.device_serial = v_serial
              and c.kind = 'sync_users' and c.status in ('queued', 'sent')) then
        raise exception 'MyFitDesk is reading the users on this device so it can pick a number nobody has. Try again in a minute.' using errcode = '55000';
      end if;
      v_enrollment := (public.allocate_biometric_enrollment(p_member_id, p_device_id) ->> 'enrollment_id');
    end if;
    select * into v_ledger from public.biometric_enrollment_ids
     where integration_id = v_dev.integration_id and enrollment_id = v_enrollment;

    -- upsert_user blanks the card, password and validity of an existing user, so it is only for IDs
    -- MyFitDesk created. Biometric enrollment only changes the biometrics of the person who holds the ID.
    if p_kind = 'upsert_user' and v_ledger.source <> 'allocated' then
      raise exception 'That ID already exists on the device, so MyFitDesk will not overwrite its details.' using errcode = '22023';
    end if;
    if p_kind = 'upsert_user' then
      v_text := app.biometric_upsert_text(v_dev.push_dialect, v_enrollment,
        concat_ws(' ', v_member.first_name, v_member.last_name), p_member_id);
    else
      v_text := app.biometric_command_text_for(
        v_dev.push_dialect, p_kind, v_enrollment,
        concat_ws(' ', v_member.first_name, v_member.last_name), p_finger_id);
    end if;

    -- A user MyFitDesk created has to exist on the device before it can be enrolled, so the first
    -- enrollment on a device queues the user first (and, on a door-control device, the permission to
    -- open the door). The queue runs them in order, one at a time.
    if p_kind in ('enroll_face', 'enroll_fingerprint') and v_ledger.source = 'allocated'
       and not exists (
         select 1 from public.biometric_device_users u
          where u.integration_id = v_dev.integration_id and u.device_serial = v_serial and u.enrollment_id = v_enrollment)
       and not exists (
         select 1 from public.biometric_device_commands c
          where c.integration_id = v_dev.integration_id and c.device_serial = v_serial
            and c.kind = 'upsert_user' and c.enrollment_id = v_enrollment and c.status in ('queued', 'sent')) then
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'upsert_user', v_enrollment, p_member_id,
              app.biometric_upsert_text(v_dev.push_dialect, v_enrollment, concat_ws(' ', v_member.first_name, v_member.last_name), p_member_id),
              auth.uid());
      if v_dev.push_dialect = 'acc' then
        begin
          insert into public.biometric_device_commands
            (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
          values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
                  app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
        exception when unique_violation then
          null; -- already waiting
        end;
      end if;
    end if;
  end if;

  begin
    insert into public.biometric_device_commands
      (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
    values (v_dev.organization_id, v_dev.integration_id, v_serial, p_kind, v_enrollment, p_member_id, v_text, auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'That is already waiting for the device.' using errcode = '23505';
  end;

  -- Creating a person on its own (no enrollment after it) still needs the door permission.
  if p_kind = 'upsert_user' and v_dev.push_dialect = 'acc' then
    begin
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
              app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
    exception when unique_violation then
      null;
    end;
  end if;

  if v_credential is not null then
    perform app.biometric_set_credential(v_dev.integration_id, v_enrollment, v_credential, 'pending');
  end if;
  return v_id;
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 6. The device: a validity update it took but never answered is asked again.
-- ───────────────────────────────────────────────────────────────────────
create or replace function public.claim_next_biometric_command(p_serial text)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_stale record;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found or v_dev.status <> 'active' or not app.smart_access_active(v_dev.organization_id) then
    return null;
  end if;

  -- A delete, or a change of dates, must not quietly lapse: ask again rather than expire it.
  -- (If a newer update is already waiting, the old one is simply dropped.)
  update public.biometric_device_commands c
     set status = 'cancelled', completed_at = now(), result_detail = 'A newer update replaced it.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind = 'set_validity' and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes'
     and exists (select 1 from public.biometric_device_commands n
                  where n.integration_id = c.integration_id and n.device_serial = c.device_serial
                    and n.enrollment_id is not distinct from c.enrollment_id
                    and n.kind = 'set_validity' and n.status = 'queued');
  update public.biometric_device_commands c
     set status = 'queued', sent_at = null, result_detail = 'The device did not answer; trying again.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind in ('delete_user', 'set_validity') and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes' and c.attempts < 5;

  for v_stale in
    update public.biometric_device_commands c
       set status = 'expired', completed_at = now(),
           result_detail = case when c.status = 'sent' then 'The device did not answer in time.' else 'Expired before the device picked it up.' end
     where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
       and ((c.status = 'queued' and c.expires_at < now())
         or (c.status = 'sent' and c.sent_at < now() - (case when c.kind in ('enroll_face', 'enroll_fingerprint')
                                                          then interval '10 minutes' else interval '2 minutes' end)))
    returning c.integration_id, c.enrollment_id, c.kind, c.sent_at
  loop
    if app.biometric_credential_of(v_stale.kind) is not null then
      if v_stale.sent_at is not null then
        perform app.biometric_set_credential(v_stale.integration_id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind), 'failed');
      else
        perform app.biometric_revert_credential(v_stale.integration_id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind));
      end if;
    end if;
  end loop;

  if exists (select 1 from public.biometric_device_commands
              where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'sent') then
    return null;
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'queued'
   order by created_at, device_cmd_id
   limit 1
   for update skip locked;
  if not found then
    return null;
  end if;

  update public.biometric_device_commands
     set status = 'sent', sent_at = now(), attempts = attempts + 1
   where id = v_cmd.id;
  if app.biometric_credential_of(v_cmd.kind) is not null then
    perform app.biometric_set_credential(v_cmd.integration_id, v_cmd.enrollment_id,
      app.biometric_credential_of(v_cmd.kind), 'awaiting_device');
  end if;

  return jsonb_build_object('id', v_cmd.id, 'device_cmd_id', v_cmd.device_cmd_id, 'command', v_cmd.command_text);
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 7. One-time backfill, by the owner, for people created before this.
-- ───────────────────────────────────────────────────────────────────────
create or replace function public.queue_validity_backfill(p_device_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_dev public.biometric_devices%rowtype;
  v_user record;
  v_count integer := 0;
begin
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner(v_dev.organization_id) then
    raise exception 'Only the owner can do this.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  if v_dev.push_dialect <> 'acc' then
    raise exception 'This device cannot enforce dates; it is in attendance mode.' using errcode = '22023';
  end if;

  for v_user in
    select distinct l.member_id
      from public.biometric_device_users u
      join public.biometric_enrollment_ids l
        on l.integration_id = u.integration_id and l.enrollment_id = u.enrollment_id
     where u.integration_id = v_dev.integration_id and u.device_serial = v_dev.serial
       and l.holder = 'member' and l.source = 'allocated' and l.member_id is not null
  loop
    v_count := v_count + app.queue_member_validity(v_user.member_id, v_dev.serial);
  end loop;
  return v_count;
end;
$$;

-- Both revokes (PUBLIC and the explicit anon/authenticated default grants).
revoke execute on function app.member_door_window(uuid) from public, anon, authenticated;
revoke execute on function app.biometric_door_date(date) from public, anon, authenticated;
revoke execute on function app.biometric_user_row_text(text, text, date, date) from public, anon, authenticated;
revoke execute on function app.biometric_upsert_text(text, text, text, uuid) from public, anon, authenticated;
revoke execute on function app.queue_member_validity(uuid, text) from public, anon, authenticated;
revoke execute on function app.biometric_subscription_validity_sync() from public, anon, authenticated;
revoke execute on function public.queue_biometric_command(text, uuid, uuid, integer) from public, anon;
grant execute on function public.queue_biometric_command(text, uuid, uuid, integer) to authenticated;
revoke execute on function public.claim_next_biometric_command(text) from public, anon, authenticated;
grant execute on function public.claim_next_biometric_command(text) to service_role;
revoke execute on function public.queue_validity_backfill(uuid) from public, anon;
grant execute on function public.queue_validity_backfill(uuid) to authenticated;

commit;
