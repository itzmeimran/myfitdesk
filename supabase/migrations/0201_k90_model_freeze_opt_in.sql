-- An explicitly enabled K90 Pro can use model-based membership freeze.
-- Its fingerprint backup and complete terminal readback still use the existing workflow.
create table app.k90_model_freeze_devices (
  device_id uuid primary key references public.biometric_devices(id) on delete cascade,
  enabled_at timestamptz not null default clock_timestamp()
);
alter table app.k90_model_freeze_devices enable row level security;
revoke all on app.k90_model_freeze_devices from public, anon, authenticated, service_role;

create function app.k90_model_freeze_enabled(p_device_id uuid)
returns boolean language sql stable security definer set search_path = pg_catalog
as $$
  select exists (
    select 1 from app.k90_model_freeze_devices config
    join public.biometric_devices d on d.id = config.device_id
    where d.id = p_device_id and d.device_model = 'eSSL K90 Pro' and d.push_dialect = 'tna'
      and d.status = 'active' and d.writes_quarantined_at is null and d.validity_command_profile is null
  );
$$;

create function app.k90_model_freeze_job(p_device_id uuid, p_enrollment_id uuid, p_job_id bigint, p_phase text)
returns boolean language sql stable security definer set search_path = pg_catalog
as $$
  select exists (
    select 1 from app.k90_lifecycle_targets t
    where t.device_id = p_device_id and t.enrollment_id = p_enrollment_id and t.reason = 'freeze'
      and (
        (p_phase = 'backup' and t.state = 'waiting_backup')
        or (p_phase = 'remove_user' and t.removal_job_id = p_job_id)
        or (p_phase in ('restore_user', 'restore_fingerprint', 'verify_restore')
            and t.state = 'restoring' and t.removed_at is not null)
      )
  );
$$;

create function app.k90_track_model_freezes(p_device_id uuid, p_today date)
returns void language sql security definer set search_path = pg_catalog
as $$
  insert into app.k90_lifecycle_targets (device_id, member_id, enrollment_id, expiry_enabled, freeze_only)
  select d.id, m.id, e.id, false, true
  from public.biometric_devices d
  join public.biometric_device_enrollments e on e.device_id=d.id and e.organization_id=d.organization_id
  join public.members m on m.id=e.member_id and m.organization_id=d.organization_id
    and m.branch_id=d.branch_id and m.deleted_at is null
  where d.id=p_device_id and app.k90_model_freeze_enabled(d.id)
    and e.enabled and e.is_present and e.fingerprint_status='enrolled' and e.fingerprint_enrolled_at is not null
    and e.face_status='none' and e.card_status='none' and app.k90_membership_frozen(m.id,p_today)
  on conflict (device_id, member_id) do nothing;
$$;

revoke all on function app.k90_model_freeze_enabled(uuid),
  app.k90_model_freeze_job(uuid,uuid,bigint,text), app.k90_track_model_freezes(uuid,date)
  from public, anon, authenticated, service_role;

do $migration$
declare
  patch record;
  signature text;
  definition text;
begin
  for patch in select * from (values
    ('app.k90_lifecycle_desired_removal(uuid,uuid,timestamptz)',
     $old$when m.deleted_at is not null then 'archive'$old$,
     $new$when m.deleted_at is not null then case when d.firmware = 'Ver 6.60 Apr 13 2022' then 'archive' end$new$),
    ('app.k90_lifecycle_desired_removal(uuid,uuid,timestamptz)',
     $old$when t.expiry_enabled and not app.k90_membership_current$old$,
     $new$when d.firmware = 'Ver 6.60 Apr 13 2022' and t.expiry_enabled and not app.k90_membership_current$new$),
    ('app.k90_lifecycle_desired_removal(uuid,uuid,timestamptz)',
     $old$and d.firmware = 'Ver 6.60 Apr 13 2022' and d.status = 'active'$old$,
     $new$and (d.firmware = 'Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id)) and d.status = 'active'$new$),
    ('app.k90_reconcile_lifecycle(uuid,timestamptz)',
     $old$and d0.firmware='Ver 6.60 Apr 13 2022' and d0.status='active'$old$,
     $new$and (d0.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d0.id)) and d0.status='active'$new$),
    ('app.k90_reconcile_lifecycle(uuid,timestamptz)',
     $old$  perform app.k90_track_frozen_enrollments(p_device_id,(p_now at time zone 'Asia/Kolkata')::date);
  for target in select * from app.k90_lifecycle_targets t where t.device_id=p_device_id for update loop$old$,
     $new$  if d.firmware='Ver 6.60 Apr 13 2022' then
    perform app.k90_track_frozen_enrollments(p_device_id,(p_now at time zone 'Asia/Kolkata')::date);
  else
    perform app.k90_track_model_freezes(p_device_id,(p_now at time zone 'Asia/Kolkata')::date);
  end if;
  for target in
    select * from app.k90_lifecycle_targets t where t.device_id=p_device_id
      and (d.firmware='Ver 6.60 Apr 13 2022' or t.reason='freeze'
           or (t.removal_job_id is null and t.removed_at is null
               and app.k90_membership_frozen(t.member_id,(p_now at time zone 'Asia/Kolkata')::date)))
    for update
  loop$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)',
     $old$and d.device_model='eSSL K90 Pro' and d.push_dialect='tna' and d.firmware='Ver 6.60 Apr 13 2022'$old$,
     $new$and d.device_model='eSSL K90 Pro' and d.push_dialect='tna'
    and (d.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id))$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)',
     $old$where j.device_id=device.id and ((j.status='sent'$old$,
     $new$where j.device_id=device.id
      and (device.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_job(device.id,j.enrollment_id,j.id,j.phase))
      and ((j.status='sent'$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)',
     $old$    perform app.k90_process_archive_restores(device.id);$old$,
     $new$    if device.firmware='Ver 6.60 Apr 13 2022' then
      perform app.k90_process_archive_restores(device.id);
    end if;$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)',
     $old$    select * into job from app.k90_fingerprint_jobs where device_id=device.id and status='queued' order by id limit 1 for update;$old$,
     $new$    select * into job from app.k90_fingerprint_jobs j where j.device_id=device.id and j.status='queued'
      and (device.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_job(device.id,j.enrollment_id,j.id,j.phase))
      order by j.id limit 1 for update;$new$),
    ('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)',
     $old$    select * into job from app.k90_fingerprint_jobs where device_id=device.id and status='sent' for update;$old$,
     $new$    select * into job from app.k90_fingerprint_jobs j where j.device_id=device.id and j.status='sent'
      and (device.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_job(device.id,j.enrollment_id,j.id,j.phase))
      for update;$new$),
    ('app.signal_k90_membership_freeze()',
     $old$and d.push_dialect='tna' and d.firmware='Ver 6.60 Apr 13 2022'$old$,
     $new$and d.push_dialect='tna' and (d.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id))$new$),
    ('app.signal_k90_lifecycle_inventory()',
     $old$and d.push_dialect='tna' and d.firmware='Ver 6.60 Apr 13 2022'$old$,
     $new$and d.push_dialect='tna' and (d.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id))$new$),
    ('app.signal_k90_restore_enrollment()',
     $old$and d.push_dialect='tna' and d.firmware='Ver 6.60 Apr 13 2022'$old$,
     $new$and d.push_dialect='tna' and (d.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id))$new$)
  ) as changes(function_signature, before_text, after_text)
  loop
    signature := patch.function_signature;
    definition := pg_get_functiondef(signature::regprocedure);
    if length(definition) - length(replace(definition,patch.before_text,'')) <> length(patch.before_text) then
      raise exception 'Expected one freeze lifecycle patch point in %', signature;
    end if;
    execute replace(definition,patch.before_text,patch.after_text);
  end loop;
end;
$migration$;
