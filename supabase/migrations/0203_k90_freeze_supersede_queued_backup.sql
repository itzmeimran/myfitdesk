-- Let a new freeze proceed if a prior freeze left a backup queued.
do $migration$
declare
  definition text := pg_get_functiondef('app.k90_reconcile_lifecycle(uuid,timestamptz)'::regprocedure);
  before_text text := $old$if backup_ready and wanted='freeze' and target.state='waiting_backup'$old$;
begin
  if length(definition) - length(replace(definition,before_text,'')) <> length(before_text) then
    raise exception 'Expected one queued backup supersession check';
  end if;
  execute replace(definition,before_text,$new$if backup_ready and wanted='freeze'$new$);
end;
$migration$;
