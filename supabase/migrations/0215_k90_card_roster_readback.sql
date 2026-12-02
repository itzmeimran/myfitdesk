-- Some K90s only report the card in a full USERINFO read. Return the pending
-- PIN to the approved relay so it selects just that member from a batched upload.
do $migration$
declare
  fn regprocedure:='app.k90_card_exchange(public.biometric_devices,public.biometric_device_enrollments,app.k90_fingerprint_jobs,text,text,integer,integer,text)'::regprocedure;
  definition text:=pg_get_functiondef(fn);
  before_text text:=$old$    return jsonb_build_object('id',wire_id,'pin',enrollment.enrollment_id,'cardAction',job.card_step);$old$;
begin
  if length(definition)-length(replace(definition,before_text,''))<>length(before_text) then
    raise exception 'Expected 0214 card claim';
  end if;
  execute replace(definition,before_text,$new$    return jsonb_build_object('id',wire_id,'pin',enrollment.enrollment_id,'cardAction',job.card_step,
      'readRoster',job.card_step='verify' or exists(select 1 from app.k90_fingerprint_jobs old
        where old.enrollment_id=enrollment.id and old.card_step='capture' and old.status='failed'));
  end if;
  if op='card_target' and job.status='sent' then
    return jsonb_build_object('id',wire_id,'pin',enrollment.enrollment_id);$new$);
end;
$migration$;
