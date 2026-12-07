-- Unarchiving an already removed K90 member can reuse that enrollment's verified delete.
-- An unsent archive restore waits for the terminal and refreshes its roster when needed.
do $migration$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('app.queue_k90_archive_restore(uuid,timestamptz)', 1,
     $old$      and c.created_at>=p_archived_at and c.sent_at is not null
      and (c.status='sent' or (c.status='succeeded' and proof.status='verified' and proof.observed_read_id is not null))$old$,
     $new$      and c.sent_at is not null
      and (
        (c.created_at>=p_archived_at and (
          c.status='sent' or (c.status='succeeded' and proof.status='verified' and proof.observed_read_id is not null)
        ))
        or (app.k90_model_freeze_enabled(d.id) and c.created_at<p_archived_at
          and not e.is_present and e.disabled_reason='removed'
          and c.status='succeeded' and proof.status='verified' and proof.observed_read_id is not null
          and b.captured_at<=proof.checked_at
          and not exists (
            select 1 from public.biometric_device_commands newer
            where newer.device_enrollment_id=e.id and newer.kind='upsert_user' and newer.status='succeeded'
              and newer.completed_at>proof.checked_at
          )
          and not exists (
            select 1 from app.k90_fingerprint_jobs newer
            where newer.enrollment_id=e.id and newer.device_id=d.id
              and newer.phase='verify_restore' and newer.status='done' and newer.sent_at>proof.checked_at
          )
        )
      )$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)', 1,
     $old$or (j.status='queued' and j.created_at<clock_timestamp()-interval '30 minutes'));$old$,
     $new$or (j.status='queued' and j.created_at<clock_timestamp()-interval '30 minutes'
          and not (j.phase='restore_user'
                   and app.k90_model_archive_restore_job(j.device_id,j.enrollment_id,j.archive_restore_command_id,j.phase))));$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)', 1,
     $old$  elsif p_operation='claim' and job.phase='restore_user' then
    if enrollment.is_present$old$,
     $new$  elsif p_operation='claim' and job.phase='restore_user' then
    if app.k90_model_archive_restore_job(device.id,job.enrollment_id,job.archive_restore_command_id,job.phase)
       and app.k90_inventory_snapshot(device.id,clock_timestamp()-interval '5 minutes') is null then
      perform app.ensure_biometric_inventory_read(device.id);
      return null;
    end if;
    if enrollment.is_present$new$)
  ) as changes(signature, expected_matches, before_text, after_text)
  loop
    definition := pg_get_functiondef(patch.signature::regprocedure);
    if length(definition) - length(replace(definition,patch.before_text,'')) <>
       patch.expected_matches * length(patch.before_text) then
      raise exception 'Unexpected K90 model patch point in %', patch.signature;
    end if;
    execute replace(definition,patch.before_text,patch.after_text);
  end loop;
end;
$migration$;
