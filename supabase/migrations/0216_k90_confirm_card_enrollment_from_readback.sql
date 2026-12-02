-- The command acknowledgment dates the enrollment attempt. Only the relay's
-- authenticated readback for that same attempt establishes a saved K90 card.
begin;

alter table public.biometric_device_enrollments
  drop constraint if exists biometric_device_enrollments_card_status_check,
  add constraint biometric_device_enrollments_card_status_check
    check (card_status in ('none','pending','awaiting_device','unverified','enrolled','failed'));

create function app.k90_card_readback_confirmed(p_enrollment uuid,p_version timestamptz)
returns boolean language sql stable set search_path=pg_catalog as $$
  select exists (
    select 1 from app.biometric_k90_pro_backups b
    where b.device_enrollment_id=p_enrollment and b.card_enrollment_version=p_version
      and b.card_ciphertext is not null and b.card_captured_at>=p_version
      and not exists (
        select 1 from app.k90_fingerprint_jobs j
        where j.enrollment_id=p_enrollment and j.card_enrollment_version=p_version and j.card_step='capture'
          and j.status='failed' and j.sent_at>=b.card_captured_at
          and j.error_code in ('device_-4101','device_-4102','device_-4103','device_-4104','device_-4105','device_-4106')
      )
  );
$$;

create function app.k90_require_card_readback()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  -- Older app versions also display a failed retry with a previous timestamp as enrolled.
  if new.member_id is not null and (new.card_status='enrolled' or (new.card_status='failed' and new.card_enrolled_at is not null))
     and exists(select 1 from public.biometric_devices d where d.id=new.device_id and d.device_model='eSSL K90 Pro')
     and not app.k90_card_readback_confirmed(new.id,new.card_enrolled_at) then
    new.card_status:='unverified';
  end if;
  return new;
end;
$$;
create trigger k90_require_card_readback before insert or update of card_status,card_enrolled_at,device_id,member_id
on public.biometric_device_enrollments for each row execute function app.k90_require_card_readback();

create function app.k90_record_card_readback()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  if new.status='done' or new.error_code in
      ('device_-4101','device_-4102','device_-4103','device_-4104','device_-4105','device_-4106') then
    update public.biometric_device_enrollments e set
      card_status=case when new.status='done' then 'enrolled' else 'unverified' end
      where e.id=new.enrollment_id and e.device_id=new.device_id and e.member_id is not null and e.enabled and e.is_present
        and e.card_enrolled_at=new.card_enrollment_version and e.card_status in ('enrolled','unverified');
  end if;
  return null;
end;
$$;
-- Run before k90_after_backup_commit reconciles expiry in the same transaction.
create trigger confirm_k90_card_readback after update of status on app.k90_fingerprint_jobs
for each row when (old.status='sent' and new.status in ('done','failed') and new.card_step='capture')
execute function app.k90_record_card_readback();
revoke all on function app.k90_card_readback_confirmed(uuid,timestamptz),
  app.k90_require_card_readback(),app.k90_record_card_readback() from public,anon,authenticated,service_role;

-- Keep unconfirmed cards in the capture queue and protect them from archive
-- cleanup. Removal and restore readiness still require the confirmed state.
do $migration$
declare
  track regprocedure:='app.k90_track_cards(uuid)'::regprocedure;
  exchange regprocedure:='app.k90_card_exchange(public.biometric_devices,public.biometric_device_enrollments,app.k90_fingerprint_jobs,text,text,integer,integer,text)'::regprocedure;
  owns regprocedure:='app.k90_owns_archive_removal(public.biometric_device_enrollments,public.biometric_devices)'::regprocedure;
  patch record;
  definition text;
begin
  for patch in select * from (values
    (track,2,$old$e.card_status='enrolled'$old$,$new$e.card_status in ('unverified','enrolled')$new$),
    (track,1,$old$and (b.card_ciphertext is null$old$,$new$and (e.card_status='unverified' or b.card_ciphertext is null$new$),
    (track,1,$old$and j.status='failed' and greatest$old$,$new$and j.card_enrollment_version=e.card_enrolled_at and j.status='failed' and greatest$new$),
    (exchange,1,$old$enrollment.card_status<>'enrolled'$old$,$new$enrollment.card_status not in ('unverified','enrolled')$new$),
    (owns,1,$old$e.card_status in ('none','enrolled')$old$,$new$e.card_status in ('none','unverified','enrolled')$new$),
    (owns,1,$old$e.card_status='enrolled'$old$,$new$e.card_status in ('unverified','enrolled')$new$)
  ) edits(signature,occurrences,before_text,after_text)
  loop
    definition:=pg_get_functiondef(patch.signature);
    if length(definition)-length(replace(definition,patch.before_text,''))<>patch.occurrences*length(patch.before_text) then
      raise exception 'Expected K90 readback patch point in %',patch.signature;
    end if;
    execute replace(definition,patch.before_text,patch.after_text);
  end loop;
end;
$migration$;

update public.biometric_device_enrollments e set card_status='unverified'
from public.biometric_devices d
where d.id=e.device_id and d.device_model='eSSL K90 Pro' and e.member_id is not null
  and (e.card_status='enrolled' or (e.card_status='failed' and e.card_enrolled_at is not null))
  and not app.k90_card_readback_confirmed(e.id,e.card_enrolled_at);
commit;
