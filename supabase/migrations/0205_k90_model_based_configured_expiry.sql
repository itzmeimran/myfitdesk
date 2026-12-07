-- On the opted-in K90 Pro, existing expiry targets continue to use their
-- configured expiry flag. Keep archive deletion on the regular queue.
do $migration$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('app.k90_lifecycle_desired_removal(uuid,uuid,timestamptz)', 1,
     $old$when m.deleted_at is not null then case when d.firmware = 'Ver 6.60 Apr 13 2022' then 'archive' end$old$,
     $new$when m.deleted_at is not null then
      case when d.firmware = 'Ver 6.60 Apr 13 2022' and not app.k90_model_freeze_enabled(d.id) then 'archive' end$new$),
    ('app.k90_lifecycle_desired_removal(uuid,uuid,timestamptz)', 1,
     $old$when d.firmware = 'Ver 6.60 Apr 13 2022' and t.expiry_enabled$old$,
     $new$when (d.firmware = 'Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id))
      and t.expiry_enabled$new$),
    ('app.biometric_member_archive_sync()', 1,
     $old$and d.firmware='Ver 6.60 Apr 13 2022' and d.validity_command_profile is null$old$,
     $new$and d.firmware='Ver 6.60 Apr 13 2022' and d.validity_command_profile is null
               and not app.k90_model_freeze_enabled(d.id)$new$),
    ('app.k90_reconcile_lifecycle(uuid,timestamptz)', 1,
     $old$if d.firmware='Ver 6.60 Apr 13 2022' then
    perform app.k90_track_frozen_enrollments(p_device_id,(p_now at time zone 'Asia/Kolkata')::date);
  else
    perform app.k90_track_model_freezes(p_device_id,(p_now at time zone 'Asia/Kolkata')::date);$old$,
     $new$if app.k90_model_freeze_enabled(d.id) then
    perform app.k90_track_model_freezes(p_device_id,(p_now at time zone 'Asia/Kolkata')::date);
  else
    perform app.k90_track_frozen_enrollments(p_device_id,(p_now at time zone 'Asia/Kolkata')::date);$new$),
    ('app.k90_reconcile_lifecycle(uuid,timestamptz)', 1,
     $old$and (d.firmware='Ver 6.60 Apr 13 2022' or t.reason='freeze'$old$,
     $new$and (d.firmware='Ver 6.60 Apr 13 2022' or t.reason='freeze'
           or (app.k90_model_freeze_enabled(d.id) and t.expiry_enabled)$new$),
    ('app.k90_reconcile_lifecycle(uuid,timestamptz)', 1,
     $old$and (wanted='freeze' or (target.reason='freeze' and target.removed_at is not null))$old$,
     $new$and (wanted='freeze' or (target.reason='freeze' and target.removed_at is not null)
                      or (target.expiry_enabled and (wanted='expiry'
                          or (target.reason='expiry' and target.removed_at is not null))))$new$),
    ('app.k90_model_freeze_job(uuid,uuid,bigint,text)', 1,
     $old$and t.reason = 'freeze'$old$,
     $new$and (t.reason = 'freeze' or (t.reason = 'expiry' and t.expiry_enabled
           and app.k90_model_freeze_enabled(p_device_id)))$new$),
    ('app.signal_k90_renewal_restore()', 1,
     $old$and d.firmware='Ver 6.60 Apr 13 2022'$old$,
     $new$and (d.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id))$new$)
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
