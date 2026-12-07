-- Remove the one-shot K90 Pro inventory pairing diagnostic.
do $migration$
declare
  signature regprocedure;
  source text;
  restored text;
begin
  foreach signature in array array[
    'public.claim_biometric_command_batch(text)'::regprocedure,
    'app.finish_biometric_inventory_read(uuid,integer)'::regprocedure
  ] loop
    source := pg_get_functiondef(signature);
    restored := regexp_replace(source, '^[ ]*-- BEGIN K90 inventory pair trial[^\n]*\n(.|\n)*?^[ ]*-- END K90 inventory pair trial[^\n]*\n', '', 'n');
    if restored = source then raise exception 'Inventory trial block missing in %', signature; end if;
    execute restored;
  end loop;
end;
$migration$;

drop table app.k90_inventory_pair_trial;
