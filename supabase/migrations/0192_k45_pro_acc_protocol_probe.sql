-- Read-only A&C protocol probe for the single K45 Pro. It does not change
-- the device's registered mode, enrollment inventory, or expiry settings.
begin;

alter table app.k45_expiry_diagnostic
  add column acc_probe_queued_at timestamptz,
  add column acc_probe_sent_at timestamptz,
  add column acc_probe_command_id bigint unique,
  add column acc_probe_finished_at timestamptz,
  add column acc_probe_result integer;

create function app.claim_k45_acc_probe(d public.biometric_devices) returns jsonb
language plpgsql set search_path = pg_catalog as $$
declare
  t app.k45_expiry_diagnostic%rowtype;
  command_number bigint;
begin
  if d.serial is distinct from 'WED3254700917' or lower(d.device_model) is distinct from 'zkteco k45 pro'
     or d.status <> 'active' or d.writes_quarantined_at is not null
     or not app.smart_access_active(d.organization_id) then return null; end if;

  select * into t from app.k45_expiry_diagnostic where device_id = d.id and pin = 9901
    and outcome = 'acknowledged' and acc_probe_queued_at >= clock_timestamp() - interval '5 minutes'
    and acc_probe_sent_at is null;
  if not found or exists (select 1 from public.biometric_device_commands c where c.device_serial = d.serial
      and c.integration_id = d.integration_id and c.status in ('queued','sent')) then return null; end if;

  command_number := nextval(pg_get_serial_sequence('public.biometric_device_commands', 'device_cmd_id')::regclass);
  update app.k45_expiry_diagnostic set acc_probe_command_id = command_number, acc_probe_sent_at = clock_timestamp()
    where id = t.id;
  return jsonb_build_object('id', t.id, 'device_cmd_id', command_number, 'kind', 'k45_acc_probe',
    'command', 'DATA QUERY tablename=user,fielddesc=Pin,filter=Pin=9901');
end $$;
revoke all on function app.claim_k45_acc_probe(public.biometric_devices) from public, anon, authenticated, service_role;

do $migration$
declare
  definition text;
  claim_anchor text := $old$  if found and d.push_dialect = 'acc' then$old$;
  complete_anchor text := $old$    update app.k45_expiry_diagnostic a set
      acc_outcome =$old$;
begin
  definition := pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure);
  if strpos(definition, claim_anchor) = 0 then raise exception 'Expected the 0191 K45 claim branch'; end if;
  execute replace(definition, claim_anchor, $new$  if found then
    normal := app.claim_k45_acc_probe(d);
    if normal is not null then return normal; end if;
    if exists (select 1 from app.k45_expiry_diagnostic a where a.device_id = d.id and a.pin = 9901
      and a.acc_probe_sent_at > clock_timestamp() - interval '30 seconds' and a.acc_probe_finished_at is null)
    then return null; end if;
  end if;
$new$ || claim_anchor);

  definition := pg_get_functiondef('public.complete_biometric_command(text,bigint,integer,text)'::regprocedure);
  if strpos(definition, complete_anchor) = 0 then raise exception 'Expected the 0191 K45 acknowledgement branch'; end if;
  execute replace(definition, complete_anchor, $new$    update app.k45_expiry_diagnostic a set
      acc_probe_result = p_return_code, acc_probe_finished_at = clock_timestamp()
      from public.biometric_devices d where d.id = a.device_id and d.serial = 'WED3254700917'
        and a.pin = 9901 and a.acc_probe_command_id = p_device_cmd_id and a.acc_probe_finished_at is null;
    if found then return jsonb_build_object('found', true, 'changed', true); end if;
$new$ || complete_anchor);
end $migration$;
commit;
