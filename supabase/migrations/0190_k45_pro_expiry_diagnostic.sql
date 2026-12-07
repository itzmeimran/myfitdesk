-- One-time K45 Pro T&A diagnostic. The signed relay uses its existing claim
-- and acknowledgement RPCs, including their usual command envelope.
begin;

create table app.k45_expiry_diagnostic (
  device_id uuid not null references public.biometric_devices(id) on delete cascade,
  pin integer not null check (pin between 9901 and 9905),
  id uuid not null default gen_random_uuid() unique,
  device_cmd_id bigint unique,
  queued_at timestamptz not null default clock_timestamp(),
  sent_at timestamptz,
  finished_at timestamptz,
  result_code integer,
  outcome text check (outcome in ('acknowledged', 'rejected', 'occupied', 'expired')),
  primary key (device_id, pin)
);
alter table app.k45_expiry_diagnostic enable row level security;
alter table app.k45_expiry_diagnostic force row level security;
revoke all on app.k45_expiry_diagnostic from public, anon, authenticated, service_role;

create function public.queue_k45_expiry_diagnostic() returns void
language plpgsql security definer set search_path = pg_catalog as $$
declare
  d public.biometric_devices%rowtype;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('essl-claim:WED3254700917', 0));
  select * into d from public.biometric_devices where serial = 'WED3254700917' for update;
  if not found or lower(d.device_model) is distinct from 'zkteco k45 pro'
     or d.status <> 'active' or d.push_dialect is distinct from 'tna'
     or d.writes_quarantined_at is not null or not app.smart_access_active(d.organization_id) then
    raise exception 'Expected the active K45 Pro in T&A mode';
  end if;
  insert into app.k45_expiry_diagnostic(device_id, pin)
    select d.id, pin from generate_series(9901, 9905) as p(pin)
    on conflict (device_id, pin) do nothing;
  perform app.ensure_biometric_inventory_read(d.id);
  perform app.wake_biometric_device(d.serial);
end $$;

create function public.k45_expiry_diagnostic_status()
returns table (pin integer, status text, result_code integer, present boolean)
language plpgsql security definer set search_path = pg_catalog as $$
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  return query
    select t.pin, coalesce(t.outcome, case when t.sent_at is null then 'queued' else 'sent' end),
      t.result_code,
      case when r.completed_at > t.finished_at and app.biometric_inventory_ready(d.id) then
        exists (select 1 from app.biometric_inventory_read_ids i
          where i.command_id = r.command_id and i.enrollment_id = t.pin::text) end
    from app.k45_expiry_diagnostic t
    join public.biometric_devices d on d.id = t.device_id and d.serial = 'WED3254700917'
    left join app.biometric_inventory_reads r on r.device_id = d.id
    order by (t.pin <> 9902), t.pin;
end $$;

alter function public.claim_next_biometric_command(text) set schema app;
revoke execute on function app.claim_next_biometric_command(text) from public, anon, authenticated, service_role;

create function public.claim_next_biometric_command(p_serial text) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  d public.biometric_devices%rowtype;
  t app.k45_expiry_diagnostic%rowtype;
  normal jsonb;
  command text;
  dummy_name text;
  numbering bigint;
  trial_date date;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if upper(btrim(p_serial)) is distinct from 'WED3254700917' then
    return app.claim_next_biometric_command(p_serial);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('essl-claim:WED3254700917', 0));
  select * into d from public.biometric_devices where serial = 'WED3254700917';
  if not found or not exists (select 1 from app.k45_expiry_diagnostic a
      where a.device_id = d.id and a.outcome is null) then
    return app.claim_next_biometric_command(p_serial);
  end if;
  update app.k45_expiry_diagnostic a set outcome = 'expired', finished_at = clock_timestamp()
    where a.device_id = d.id and a.outcome is null
      and (a.queued_at < clock_timestamp() - interval '15 minutes'
        or a.sent_at < clock_timestamp() - interval '2 minutes');
  if exists (select 1 from app.k45_expiry_diagnostic a
      where a.device_id = d.id and a.outcome is null and a.sent_at is not null) then
    return null;
  end if;
  normal := app.claim_next_biometric_command(p_serial);
  if normal is not null or lower(d.device_model) is distinct from 'zkteco k45 pro'
     or d.status <> 'active' or d.push_dialect is distinct from 'tna'
     or d.writes_quarantined_at is not null or not app.smart_access_active(d.organization_id)
     or exists (select 1 from public.biometric_device_commands c where c.device_serial = d.serial
       and c.integration_id = d.integration_id and c.status = 'sent') then
    return normal;
  end if;
  select * into t from app.k45_expiry_diagnostic a
    where a.device_id = d.id and a.outcome is null
    order by (a.pin <> 9902), a.pin limit 1;
  if not found then return null; end if;
  if not app.biometric_inventory_ready(d.id) or not exists (
      select 1 from app.biometric_inventory_reads r where r.device_id = d.id
        and r.completed_at > t.queued_at
        and r.completed_at > clock_timestamp() - interval '90 seconds'
        and not exists (select 1 from app.k45_expiry_diagnostic prior
          where prior.device_id = d.id and prior.sent_at is not null
            and prior.finished_at >= r.completed_at)) then
    perform app.ensure_biometric_inventory_read(d.id);
    return null;
  end if;
  if exists (select 1 from app.biometric_inventory_reads r
      join app.biometric_inventory_read_ids i on i.command_id = r.command_id
      where r.device_id = d.id and i.enrollment_id = t.pin::text)
     or exists (select 1 from public.biometric_device_enrollments e
      where e.device_id = d.id and e.enrollment_id = t.pin::text)
     or exists (select 1 from public.biometric_device_users u
      where u.integration_id = d.integration_id and u.device_serial = d.serial and u.enrollment_id = t.pin::text) then
    update app.k45_expiry_diagnostic set outcome = 'occupied', finished_at = clock_timestamp() where id = t.id;
    perform app.wake_biometric_device(d.serial);
    return null;
  end if;
  trial_date := (t.queued_at at time zone 'Asia/Kolkata')::date;
  dummy_name := 'MFD K45 ' || t.pin;
  command := case when t.pin = 9905 then
      'DATA USER PIN=' || t.pin || E'\tName=' || dummy_name || E'\tPri=0\tVerify=0\tCard=\tGrp=1\tPasswd='
    else
      replace(app.biometric_command_text_for('tna', 'upsert_user', t.pin::text, dummy_name),
        E'\tStartDatetime=0\tEndDatetime=0', '')
    end;
  command := command
    || case t.pin when 9902 then E'\tExpires=1' when 9903 then E'\tExpireType=1'
      when 9904 then E'\tValid=1' when 9905 then E'\tExpires=1' else '' end
    || E'\tStartDatetime=' || app.biometric_x990_datetime(trial_date, false)
    || E'\tEndDatetime=' || app.biometric_x990_datetime(trial_date + 3, true);
  numbering := nextval(pg_get_serial_sequence('public.biometric_device_commands', 'device_cmd_id')::regclass);
  update app.k45_expiry_diagnostic set device_cmd_id = numbering, sent_at = clock_timestamp() where id = t.id;
  return jsonb_build_object('id', t.id, 'device_cmd_id', numbering, 'command', command, 'kind', 'k45_expiry_diagnostic');
end $$;

alter function public.complete_biometric_command(text, bigint, integer, text) set schema app;
revoke execute on function app.complete_biometric_command(text, bigint, integer, text) from public, anon, authenticated, service_role;

create function public.complete_biometric_command(
  p_serial text, p_device_cmd_id bigint, p_return_code integer, p_detail text default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  t app.k45_expiry_diagnostic%rowtype;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if upper(btrim(p_serial)) = 'WED3254700917' then
    select a.* into t from app.k45_expiry_diagnostic a
      join public.biometric_devices d on d.id = a.device_id and d.serial = 'WED3254700917'
      where a.device_cmd_id = p_device_cmd_id;
    if found then
      perform pg_advisory_xact_lock(hashtextextended('essl-claim:WED3254700917', 0));
      update app.k45_expiry_diagnostic set
        outcome = case when p_return_code = 0 then 'acknowledged' else 'rejected' end,
        result_code = p_return_code, finished_at = clock_timestamp()
        where id = t.id and outcome is null;
      if found then
        perform app.invalidate_biometric_inventory(t.device_id);
        perform app.ensure_biometric_inventory_read(t.device_id);
        return jsonb_build_object('found', true, 'changed', true);
      end if;
      return jsonb_build_object('found', true, 'changed', false);
    end if;
  end if;
  return app.complete_biometric_command(p_serial, p_device_cmd_id, p_return_code, p_detail);
end $$;

revoke all on function public.queue_k45_expiry_diagnostic(), public.k45_expiry_diagnostic_status(),
  public.claim_next_biometric_command(text), public.complete_biometric_command(text, bigint, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.queue_k45_expiry_diagnostic(), public.k45_expiry_diagnostic_status(),
  public.claim_next_biometric_command(text), public.complete_biometric_command(text, bigint, integer, text)
  to service_role;

notify pgrst, 'reload schema';
commit;
