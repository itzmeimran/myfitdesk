-- One-shot, read-only K90 Pro inventory pairing diagnostic.
create table app.k90_inventory_pair_trial (
  device_id uuid primary key,
  firmware text not null,
  info_id uuid not null unique,
  roster_id uuid not null unique,
  expires_at timestamptz not null
);
alter table app.k90_inventory_pair_trial enable row level security;
revoke all on app.k90_inventory_pair_trial from public, anon, authenticated, service_role;

do $migration$
declare
  source text;
  anchor text;
  addition text;
begin
  source := pg_get_functiondef('public.claim_biometric_command_batch(text)'::regprocedure);
  anchor := $anchor$  if v_cmd.kind <> 'upsert_user' or not app.biometric_batch_allowed(v_dev.id, v_cmd.member_id) then$anchor$;
  addition := $trial$  -- BEGIN K90 inventory pair trial
  if v_cmd.kind = 'info' and v_dev.device_model = 'eSSL K90 Pro'
     and v_dev.push_dialect = 'tna' and v_dev.status = 'active'
     and v_dev.writes_quarantined_at is null then
    update public.biometric_device_commands c
       set status = 'sent', sent_at = v_cmd.sent_at, attempts = c.attempts + 1,
           batch_lead_id = v_cmd.id
      from app.k90_inventory_pair_trial t
     where t.device_id = v_dev.id and t.firmware = v_dev.firmware
       and t.info_id = v_cmd.id and t.roster_id = c.id and t.expires_at > clock_timestamp()
       and c.device_serial = v_dev.serial and c.organization_id = v_dev.organization_id
       and c.integration_id = v_dev.integration_id and c.kind = 'sync_users' and c.status = 'queued'
       and c.expires_at > clock_timestamp() and c.attempts = 0
       and not exists (select 1 from app.k90_fingerprint_jobs j
                       where j.device_id = v_dev.id and j.status in ('queued', 'sent'))
       and not exists (select 1 from app.biometric_removal_checks q
                       where q.device_id = v_dev.id and q.status in ('awaiting_result', 'awaiting_read'))
    returning c.* into v_next;
    if found then
      perform app.begin_biometric_inventory_read(v_next.id);
      -- Require a new count from the terminal for this trial.
      update app.biometric_inventory_reads set expected_count = null where command_id = v_next.id;
      return v_lead || jsonb_build_object('batch', jsonb_build_array(jsonb_build_object(
        'id', v_next.id, 'device_cmd_id', v_next.device_cmd_id,
        'command', v_next.command_text, 'kind', v_next.kind)));
    end if;
  end if;
  -- END K90 inventory pair trial
$trial$;
  if strpos(source, anchor) = 0 then raise exception 'Inventory trial claim anchor missing'; end if;
  execute replace(source, anchor, addition || anchor);

  source := pg_get_functiondef('app.finish_biometric_inventory_read(uuid,integer)'::regprocedure);
  anchor := $anchor$ if not app.finish_biometric_inventory_before_removal(p_command,p_return) then return false; end if;$anchor$;
  addition := $trial$ -- BEGIN K90 inventory pair trial
 perform pg_advisory_xact_lock(hashtextextended('essl-inventory:' || t.device_id::text, 0))
 from app.k90_inventory_pair_trial t
 join public.biometric_device_commands c on c.id=t.roster_id and c.batch_lead_id=t.info_id
 where t.roster_id=p_command;
 update app.biometric_inventory_reads r
 set expected_count = d.reported_user_count
 from app.k90_inventory_pair_trial t
 join public.biometric_devices d on d.id=t.device_id and d.firmware=t.firmware
 join public.biometric_device_commands i on i.id=t.info_id and i.status='succeeded'
 join public.biometric_device_commands c on c.id=t.roster_id and c.batch_lead_id=i.id
 where t.roster_id=p_command and r.command_id=c.id and r.device_id=d.id and r.status='collecting'
   and t.expires_at > clock_timestamp() and d.reported_user_count_at>=i.sent_at
   and d.reported_user_count_at<=i.completed_at + interval '1 second';
 -- END K90 inventory pair trial
$trial$;
  if strpos(source, anchor) = 0 then raise exception 'Inventory trial validation anchor missing'; end if;
  execute replace(source, anchor, addition || anchor);
end;
$migration$;
