-- Follow-up to 0190: send the existing Orcus date format to dummy PIN 9901.
-- Applying this migration does not arm the diagnostic or send commands.
begin;

alter table app.k45_expiry_diagnostic
  add column acc_queued_at timestamptz,
  add column acc_sent_at timestamptz,
  add column acc_device_cmd_id bigint unique,
  add column acc_finished_at timestamptz,
  add column acc_result_code integer,
  add column acc_outcome text check (acc_outcome in ('acknowledged', 'rejected', 'missing', 'linked', 'expired'));

create function app.claim_k45_acc_expiry(d public.biometric_devices) returns jsonb
language plpgsql set search_path = pg_catalog as $$
declare
  t app.k45_expiry_diagnostic%rowtype;
  normal jsonb;
  inventory_id uuid;
  command_number bigint;
  trial_date date;
begin
  select * into t from app.k45_expiry_diagnostic
    where device_id = d.id and pin = 9901 and outcome = 'acknowledged'
      and acc_queued_at is not null and acc_outcome is null;
  if not found then return app.claim_next_biometric_command(d.serial); end if;

  if t.acc_queued_at < clock_timestamp() - interval '10 minutes'
     or t.acc_sent_at < clock_timestamp() - interval '2 minutes' then
    update app.k45_expiry_diagnostic set acc_outcome = 'expired', acc_finished_at = clock_timestamp()
      where id = t.id;
    return app.claim_next_biometric_command(d.serial);
  end if;
  if t.acc_sent_at is not null then return null; end if;

  normal := app.claim_next_biometric_command(d.serial);
  if normal is not null or lower(d.device_model) is distinct from 'zkteco k45 pro'
     or d.status <> 'active' or d.writes_quarantined_at is not null
     or not app.smart_access_active(d.organization_id)
     or exists (select 1 from public.biometric_device_commands c
       where c.device_serial = d.serial and c.integration_id = d.integration_id and c.status = 'sent') then
    return normal;
  end if;

  select r.command_id into inventory_id from app.biometric_inventory_reads r
    join public.biometric_device_commands c on c.id = r.command_id
    where r.device_id = d.id and r.started_at > t.acc_queued_at
      and r.completed_at > clock_timestamp() - interval '90 seconds'
      and c.kind = 'sync_users'
      and c.command_text = app.biometric_command_text_for('acc', 'sync_users', null);
  if inventory_id is null or not app.biometric_inventory_ready(d.id) then
    perform app.ensure_biometric_inventory_read(d.id);
    return null;
  end if;

  if exists (select 1 from public.biometric_device_enrollments where device_id = d.id and enrollment_id = '9901') then
    update app.k45_expiry_diagnostic set acc_outcome = 'linked', acc_finished_at = clock_timestamp() where id = t.id;
    return null;
  end if;
  if not exists (select 1 from app.biometric_inventory_read_ids where command_id = inventory_id and enrollment_id = '9901') then
    update app.k45_expiry_diagnostic set acc_outcome = 'missing', acc_finished_at = clock_timestamp() where id = t.id;
    return null;
  end if;

  trial_date := (t.acc_queued_at at time zone 'Asia/Kolkata')::date;
  command_number := nextval(pg_get_serial_sequence('public.biometric_device_commands', 'device_cmd_id')::regclass);
  update app.k45_expiry_diagnostic set acc_device_cmd_id = command_number, acc_sent_at = clock_timestamp() where id = t.id;
  return jsonb_build_object('id', t.id, 'device_cmd_id', command_number, 'kind', 'k45_acc_expiry',
    'command', app.biometric_validity_text('9901', trial_date - 1, trial_date + 2));
end $$;

revoke all on function app.claim_k45_acc_expiry(public.biometric_devices) from public, anon, authenticated, service_role;

-- Extend only the K45 branches installed by 0190. Keep the other serials'
-- dispatch, public signatures and existing grants.
do $migration$
declare
  definition text;
  claim_anchor text := $old$  if not found or not exists (select 1 from app.k45_expiry_diagnostic a$old$;
  complete_anchor text := $old$    select a.* into t from app.k45_expiry_diagnostic a$old$;
begin
  definition := pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure);
  if strpos(definition, claim_anchor) = 0 then raise exception 'Expected the 0190 K45 claim branch'; end if;
  execute replace(definition, claim_anchor, $new$  if found and d.push_dialect = 'acc' then
    return app.claim_k45_acc_expiry(d);
  end if;
$new$ || claim_anchor);

  definition := pg_get_functiondef('public.complete_biometric_command(text,bigint,integer,text)'::regprocedure);
  if strpos(definition, complete_anchor) = 0 then raise exception 'Expected the 0190 K45 acknowledgement branch'; end if;
  execute replace(definition, complete_anchor, $new$    perform pg_advisory_xact_lock(hashtextextended('essl-claim:WED3254700917', 0));
    update app.k45_expiry_diagnostic a set
      acc_outcome = case when p_return_code = 0 then 'acknowledged' else 'rejected' end,
      acc_result_code = p_return_code, acc_finished_at = clock_timestamp()
      from public.biometric_devices d where d.id = a.device_id and d.serial = 'WED3254700917'
        and a.pin = 9901 and a.acc_device_cmd_id = p_device_cmd_id and a.acc_outcome is null;
    if found then return jsonb_build_object('found', true, 'changed', true); end if;
$new$ || complete_anchor);
end $migration$;

notify pgrst, 'reload schema';
commit;
