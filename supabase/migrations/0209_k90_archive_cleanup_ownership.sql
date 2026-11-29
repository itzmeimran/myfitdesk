-- Both archive entry points must leave managed fingerprint identities to the
-- K90 lifecycle, including while the first backup is waiting for the relay.
create function app.k90_owns_archive_removal(e public.biometric_device_enrollments, d public.biometric_devices)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
  select coalesce(e.device_id=d.id and e.organization_id=d.organization_id and e.member_id is not null
    and d.device_model='eSSL K90 Pro' and d.push_dialect='tna' and d.validity_command_profile is null
    and (d.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id))
    and e.card_status='none' and e.face_status='none'
    and exists (select 1 from app.k90_fingerprint_relays r where r.device_id=d.id and r.enabled_at is not null)
    and ((e.fingerprint_status='enrolled' and e.fingerprint_enrolled_at is not null)
      or exists (select 1 from app.k90_lifecycle_targets t where t.device_id=d.id and t.member_id=e.member_id
        and (t.enrollment_id is null or t.enrollment_id=e.id))),false);
$$;
revoke all on function app.k90_owns_archive_removal(public.biometric_device_enrollments,public.biometric_devices)
  from public,anon,authenticated,service_role;

do $migration$
declare
  change record;
  definition text;
begin
  for change in select * from (values
    ('app.biometric_member_archive_sync()',
     $old$and not exists(select 1 from app.k90_lifecycle_targets t
             join app.k90_fingerprint_relays r on r.device_id=t.device_id and r.enabled_at is not null
             where t.device_id=d.id and t.member_id=new.id
               and d.device_model='eSSL K90 Pro' and d.push_dialect='tna'
               and (d.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id))
               and d.validity_command_profile is null and e.card_status='none' and e.face_status='none'
               and (t.enrollment_id is null or t.enrollment_id=e.id))$old$,
     $new$and not app.k90_owns_archive_removal(e,d)$new$),
    ('app.queue_archived_device_removals(uuid)',
     $old$and m.deleted_at is not null and e.is_present and app.smart_access_active(e.organization_id)$old$,
     $new$and m.deleted_at is not null and e.is_present and app.smart_access_active(e.organization_id)
     and not app.k90_owns_archive_removal(e,d)$new$)
  ) edits(signature,before_text,after_text)
  loop
    definition:=replace(pg_get_functiondef(change.signature::regprocedure),chr(13)||chr(10),chr(10));
    if length(definition)-length(replace(definition,change.before_text,''))<>length(change.before_text) then
      raise exception 'Expected one archive cleanup guard in %',change.signature;
    end if;
    execute replace(definition,change.before_text,change.after_text);
  end loop;
end;
$migration$;
