-- 0186: Wake the existing relay when a K90 restore can advance, then keep the normal poll as fallback.
create function app.wake_biometric_device(p_serial text)
returns bigint language plpgsql security definer set search_path=pg_catalog as $$
declare
  v_url text;
  v_secret text;
begin
  if p_serial is null then return null; end if;
  select rtrim(decrypted_secret,'/') into v_url from vault.decrypted_secrets where name='essl_desk_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name='essl_desk_secret';
  if nullif(btrim(coalesce(v_url,'')),'') is null or nullif(btrim(coalesce(v_secret,'')),'') is null then
    return null;
  end if;
  return net.http_post(
    url:=v_url||'/_desk/signal',
    body:=jsonb_build_object('serial',p_serial),
    headers:=jsonb_build_object('Content-Type','application/json','x-desk-secret',v_secret),
    timeout_milliseconds:=5000);
exception when others then
  -- A failed wake must not stop a renewal, a queue update, or a terminal acknowledgement.
  return null;
end;
$$;

create or replace function app.signal_device_desk()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  if new.status='queued' then perform app.wake_biometric_device(new.device_serial); end if;
  return null;
end;
$$;

create function app.signal_k90_restore_enrollment()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  perform app.wake_biometric_device(d.serial)
  from public.biometric_device_enrollments e
  join public.biometric_devices d on d.id=e.device_id
  join app.k90_fingerprint_relays r on r.device_id=d.id and r.enabled_at is not null
  where e.id=new.enrollment_id and d.status='active' and d.device_model='eSSL K90 Pro'
    and d.push_dialect='tna' and d.firmware='Ver 6.60 Apr 13 2022' and d.writes_quarantined_at is null;
  return null;
end;
$$;

create trigger signal_k90_archive_restore_ready
after insert or update of removal_command_id on app.k90_archive_restore_requests
for each row execute function app.signal_k90_restore_enrollment();

-- Acknowledgements in the private K90 queue transition the same job back to queued.
create trigger signal_k90_next_restore_step
after update of status on app.k90_fingerprint_jobs
for each row when (old.status is distinct from new.status and new.status='queued'
  and new.phase in ('restore_fingerprint','verify_restore'))
execute function app.signal_k90_restore_enrollment();

create function app.signal_k90_renewal_restore()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  perform app.wake_biometric_device(d.serial)
  from app.k90_lifecycle_targets t
  join public.biometric_devices d on d.id=t.device_id and d.organization_id=new.organization_id
  join app.k90_fingerprint_relays r on r.device_id=d.id and r.enabled_at is not null
  where t.member_id=new.member_id and t.expiry_enabled and t.state='removed'
    and d.status='active' and d.device_model='eSSL K90 Pro' and d.push_dialect='tna'
    and d.firmware='Ver 6.60 Apr 13 2022' and d.writes_quarantined_at is null
    and app.k90_membership_current(t.member_id,clock_timestamp());
  return null;
end;
$$;

create trigger signal_k90_renewal_restore
after insert or update of status,start_date,end_date,deleted_at on public.member_subscriptions
for each row when (new.status='active' and new.deleted_at is null)
execute function app.signal_k90_renewal_restore();

revoke all on function app.wake_biometric_device(text),app.signal_k90_restore_enrollment(),app.signal_k90_renewal_restore()
from public,anon,authenticated,service_role;

