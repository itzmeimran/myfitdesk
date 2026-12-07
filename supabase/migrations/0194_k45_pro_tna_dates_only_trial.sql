-- One dates-only T&A update for the previously created dummy PIN 9902.
-- Applying the migration does not arm or send the command.
begin;

alter table app.k45_expiry_diagnostic
  add column tna_dates_queued_at timestamptz,
  add column tna_dates_sent_at timestamptz,
  add column tna_dates_command_id bigint unique,
  add column tna_dates_finished_at timestamptz,
  add column tna_dates_result integer,
  add column tna_dates_outcome text
    check (tna_dates_outcome in ('acknowledged','rejected','missing','linked','expired'));

create function app.claim_k45_tna_dates(d public.biometric_devices) returns jsonb
language plpgsql set search_path = pg_catalog as $$
declare
  trial app.k45_expiry_diagnostic%rowtype;
  normal jsonb;
  fresh_inventory uuid;
  command_number bigint;
  trial_day date;
begin
  select * into trial from app.k45_expiry_diagnostic
    where device_id = d.id and pin = 9902 and outcome = 'acknowledged'
      and tna_dates_queued_at is not null and tna_dates_outcome is null;
  if not found then return app.claim_next_biometric_command(d.serial); end if;
  if trial.tna_dates_queued_at < clock_timestamp() - interval '5 minutes'
     or trial.tna_dates_sent_at < clock_timestamp() - interval '2 minutes' then
    update app.k45_expiry_diagnostic set tna_dates_outcome = 'expired', tna_dates_finished_at = clock_timestamp()
      where id = trial.id;
    return app.claim_next_biometric_command(d.serial);
  end if;
  if trial.tna_dates_sent_at is not null then return null; end if;

  normal := app.claim_next_biometric_command(d.serial);
  if normal is not null or d.serial is distinct from 'WED3254700917'
     or lower(d.device_model) is distinct from 'zkteco k45 pro'
     or d.status <> 'active' or d.push_dialect is distinct from 'tna' or d.writes_quarantined_at is not null
     or not app.smart_access_active(d.organization_id)
     or exists (select 1 from public.biometric_device_commands c where c.device_serial = d.serial
       and c.integration_id = d.integration_id and c.status = 'sent') then return normal; end if;

  select r.command_id into fresh_inventory from app.biometric_inventory_reads r
    join public.biometric_device_commands c on c.id = r.command_id
    where r.device_id = d.id and r.started_at > trial.tna_dates_queued_at
      and r.completed_at > clock_timestamp() - interval '90 seconds'
      and c.command_text = app.biometric_command_text_for('tna','sync_users',null);
  if fresh_inventory is null or not app.biometric_inventory_ready(d.id) then
    perform app.ensure_biometric_inventory_read(d.id);
    return null;
  end if;
  if exists (select 1 from public.biometric_device_enrollments where device_id = d.id and enrollment_id = '9902') then
    update app.k45_expiry_diagnostic set tna_dates_outcome = 'linked', tna_dates_finished_at = clock_timestamp()
      where id = trial.id;
    return null;
  end if;
  if not exists (select 1 from app.biometric_inventory_read_ids
      where command_id = fresh_inventory and enrollment_id = '9902') then
    update app.k45_expiry_diagnostic set tna_dates_outcome = 'missing', tna_dates_finished_at = clock_timestamp()
      where id = trial.id;
    return null;
  end if;

  command_number := nextval(pg_get_serial_sequence('public.biometric_device_commands', 'device_cmd_id')::regclass);
  trial_day := (trial.tna_dates_queued_at at time zone 'Asia/Kolkata')::date;
  update app.k45_expiry_diagnostic set tna_dates_command_id = command_number, tna_dates_sent_at = clock_timestamp()
    where id = trial.id;
  return jsonb_build_object('id', trial.id, 'device_cmd_id', command_number, 'kind', 'k45_tna_dates',
    'command', 'DATA UPDATE USERINFO PIN=9902'
      || E'\tStartDatetime=' || app.biometric_x990_datetime(trial_day - 1, false)
      || E'\tEndDatetime=' || app.biometric_x990_datetime(trial_day + 2, true));
end $$;
revoke all on function app.claim_k45_tna_dates(public.biometric_devices) from public, anon, authenticated, service_role;

do $migration$
declare
  definition text;
  claim_anchor text := $old$  if found and (d.push_dialect = 'acc' or ($old$;
  complete_anchor text := $old$    update app.k45_expiry_diagnostic a set
      acc_probe_result =$old$;
begin
  definition := pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure);
  if strpos(definition, claim_anchor) = 0 then raise exception 'Expected the K45 diagnostic branch'; end if;
  execute replace(definition, claim_anchor, $new$  if found and d.push_dialect = 'tna' and exists (
    select 1 from app.k45_expiry_diagnostic trial where trial.device_id = d.id and trial.pin = 9902
      and trial.tna_dates_queued_at is not null and trial.tna_dates_outcome is null
  ) then
    return app.claim_k45_tna_dates(d);
  end if;
$new$ || claim_anchor);

  definition := pg_get_functiondef('public.complete_biometric_command(text,bigint,integer,text)'::regprocedure);
  if strpos(definition, complete_anchor) = 0 then raise exception 'Expected the K45 acknowledgement branch'; end if;
  execute replace(definition, complete_anchor, $new$    update app.k45_expiry_diagnostic a set
      tna_dates_outcome = case when p_return_code = 0 then 'acknowledged' else 'rejected' end,
      tna_dates_result = p_return_code, tna_dates_finished_at = clock_timestamp()
      from public.biometric_devices d where d.id = a.device_id and d.serial = 'WED3254700917'
        and a.pin = 9902 and a.tna_dates_command_id = p_device_cmd_id and a.tna_dates_outcome is null;
    if found then return jsonb_build_object('found', true, 'changed', true); end if;
$new$ || complete_anchor);
end $migration$;
commit;
