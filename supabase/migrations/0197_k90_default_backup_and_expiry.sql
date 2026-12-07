-- Default to backup and expiry for linked members on the verified K90 Pro relay.
begin;

create or replace function app.k90_track_frozen_enrollments(p_device_id uuid, p_today date)
returns void language sql security definer set search_path = pg_catalog as $$
  insert into app.k90_lifecycle_targets as target
    (device_id, member_id, enrollment_id, expiry_enabled, freeze_only)
  select d.id, e.member_id, e.id, true, false
  from public.biometric_devices d
  join app.k90_fingerprint_relays r on r.device_id = d.id and r.enabled_at is not null
  join public.biometric_device_enrollments e on e.device_id = d.id and e.organization_id = d.organization_id
  join public.members m on m.id = e.member_id and m.organization_id = d.organization_id and m.branch_id = d.branch_id
  left join app.k90_lifecycle_targets t on t.device_id = d.id and t.member_id = m.id
  where d.id = p_device_id and d.device_model = 'eSSL K90 Pro' and d.push_dialect = 'tna'
    and d.firmware = 'Ver 6.60 Apr 13 2022' and d.status = 'active'
    and d.writes_quarantined_at is null and d.validity_command_profile is null
    and app.smart_access_active(d.organization_id)
    and e.enabled and e.is_present and e.fingerprint_status = 'enrolled'
    and e.fingerprint_enrolled_at is not null and e.face_status = 'none' and e.card_status = 'none'
    and m.deleted_at is null
    and (t.member_id is null or (t.state = 'watching' and
      (not t.expiry_enabled or t.enrollment_id is distinct from e.id)))
  on conflict (device_id, member_id) do update
    set enrollment_id = excluded.enrollment_id, expiry_enabled = true, freeze_only = false
    where target.state = 'watching' and target.removal_job_id is null and target.removed_at is null;

  -- Capture older fingerprints even while their membership is active. The
  -- enrollment trigger already queues fresh scans, and manual retry covers failures.
  insert into app.k90_fingerprint_jobs (device_id, enrollment_id, phase, fingerprint_enrolled_at)
  select d.id, e.id, 'backup', e.fingerprint_enrolled_at
  from app.k90_lifecycle_targets t
  join public.biometric_devices d on d.id = t.device_id
  join app.k90_fingerprint_relays r on r.device_id = d.id and r.enabled_at is not null
  join public.biometric_device_enrollments e on e.id = t.enrollment_id and e.device_id = d.id
    and e.organization_id = d.organization_id and e.member_id = t.member_id
  join public.members m on m.id = t.member_id and m.organization_id = d.organization_id and m.branch_id = d.branch_id
  left join app.biometric_k90_pro_backups b on b.device_enrollment_id = e.id
  where t.device_id = p_device_id and t.expiry_enabled and t.state = 'watching'
    and d.device_model = 'eSSL K90 Pro' and d.push_dialect = 'tna'
    and d.firmware = 'Ver 6.60 Apr 13 2022' and d.status = 'active'
    and d.writes_quarantined_at is null and d.validity_command_profile is null
    and app.smart_access_active(d.organization_id)
    and e.enabled and e.is_present and e.fingerprint_status = 'enrolled'
    and e.fingerprint_enrolled_at is not null and e.face_status = 'none' and e.card_status = 'none'
    and m.deleted_at is null and b.card_ciphertext is null
    and (b.fingerprint_ciphertext is null or b.source_firmware is distinct from d.firmware
      or b.captured_at < e.fingerprint_enrolled_at)
    and not exists (
      select 1 from app.k90_fingerprint_jobs j
      where j.enrollment_id = e.id and j.phase = 'backup'
        and j.fingerprint_enrolled_at = e.fingerprint_enrolled_at
    )
    and not exists (
      select 1 from app.k90_fingerprint_jobs j
      where j.device_id = d.id and j.status in ('queued', 'sent')
    )
  order by e.id
  limit 1
  on conflict do nothing;
$$;

create or replace function app.k90_lifecycle_desired_removal(p_device_id uuid, p_member_id uuid, p_now timestamptz)
returns text language sql stable security definer set search_path = pg_catalog as $$
  select case
    when m.deleted_at is not null then 'archive'
    when app.k90_membership_frozen(m.id, (p_now at time zone 'Asia/Kolkata')::date) then 'freeze'
    when t.expiry_enabled and not app.k90_membership_current(m.id, p_now)
      and exists (
        select 1 from public.member_subscriptions s
        where s.member_id = m.id and s.organization_id = m.organization_id
          and s.deleted_at is null and s.status in ('active', 'expired')
          and s.end_date < (p_now at time zone 'Asia/Kolkata')::date
      ) then 'expiry'
  end
  from app.k90_lifecycle_targets t
  join public.members m on m.id = t.member_id
  join public.biometric_devices d on d.id = t.device_id and d.organization_id = m.organization_id and d.branch_id = m.branch_id
  join app.k90_fingerprint_relays r on r.device_id = d.id and r.enabled_at is not null
  where t.device_id = p_device_id and t.member_id = p_member_id
    and d.device_model = 'eSSL K90 Pro' and d.push_dialect = 'tna'
    and d.firmware = 'Ver 6.60 Apr 13 2022' and d.status = 'active'
    and d.writes_quarantined_at is null and d.validity_command_profile is null
    and app.smart_access_active(d.organization_id);
$$;

-- Each removal compares the entire resulting inventory to its own preflight
-- snapshot. Wait for that proof before queuing the next deletion on the device.
create function app.serialize_k90_lifecycle_removal()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
begin
  if exists (
    select 1 from app.k90_lifecycle_targets t
    where t.device_id = new.device_id and t.removal_job_id is not null and t.state <> 'review'
  ) then
    return null;
  end if;
  return new;
end;
$$;

revoke all on function app.serialize_k90_lifecycle_removal() from public, anon, authenticated, service_role;

create trigger serialize_k90_lifecycle_removal
before insert on app.k90_fingerprint_jobs for each row
when (new.phase = 'remove_user')
execute function app.serialize_k90_lifecycle_removal();

commit;
