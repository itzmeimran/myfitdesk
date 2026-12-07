-- Allow one explicitly armed Orcus date command for K45 Pro WED3254700917,
-- PIN 9901. The relay's normal device mode and the workflow stay as detected.
begin;

alter table app.k45_expiry_diagnostic add column acc_force boolean not null default false;

do $migration$
declare
  definition text;
  claim_anchor text := $old$  if found and d.push_dialect = 'acc' then$old$;
  inventory_anchor text := $old$app.biometric_command_text_for('acc', 'sync_users', null)$old$;
begin
  definition := pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure);
  if strpos(definition, claim_anchor) = 0 then raise exception 'Expected the K45 expiry claim branch'; end if;
  execute replace(definition, claim_anchor, $new$  if found and (d.push_dialect = 'acc' or (
    d.push_dialect = 'tna' and exists (
      select 1 from app.k45_expiry_diagnostic trial where trial.device_id = d.id and trial.pin = 9901
        and trial.acc_force and trial.acc_queued_at is not null and trial.acc_outcome is null
    ))) then$new$);

  definition := pg_get_functiondef('app.claim_k45_acc_expiry(public.biometric_devices)'::regprocedure);
  if strpos(definition, inventory_anchor) = 0 then raise exception 'Expected the mode-specific inventory check'; end if;
  -- Verify the dummy PIN through the detected protocol before sending only the
  -- expiry command in the requested A&C format. The existing linked-PIN check,
  -- acknowledgement, lock, timeout and no-retry behavior remain in force.
  execute replace(definition, inventory_anchor, $new$app.biometric_command_text_for(
    case when t.acc_force then d.push_dialect else 'acc' end, 'sync_users', null)$new$);
end $migration$;
commit;
