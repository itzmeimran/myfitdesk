-- 0133 — Authenticated relay admission, replay protection, rate limits and one-use face hand-back.
-- Requires 0121, 0122 and 0131. No biometric content or secret is stored here.
-- The app verifies an HMAC first; only then may its service-role client call these RPCs.

create table if not exists app.biometric_relay_requests (
  nonce uuid primary key,
  device_serial text not null,
  received_at timestamptz not null default clock_timestamp()
);
create index if not exists biometric_relay_requests_device_time
  on app.biometric_relay_requests (device_serial, received_at);
create index if not exists biometric_relay_requests_cleanup
  on app.biometric_relay_requests (received_at);
alter table app.biometric_relay_requests enable row level security;
alter table app.biometric_relay_requests force row level security;
revoke all on app.biometric_relay_requests from public, anon, authenticated, service_role;

alter table public.biometric_device_commands
  add column if not exists handback_authorized_at timestamptz;

create or replace function public.accept_biometric_relay_request(
  p_serial text, p_nonce uuid, p_sent_at timestamptz
)
returns text
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_now timestamptz := clock_timestamp();
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_serial !~ '^[A-Z0-9_-]{1,64}$' or p_nonce is null or p_sent_at is null
     or abs(extract(epoch from (v_now - p_sent_at))) > 60 then
    return 'stale';
  end if;
  if not exists (
    select 1 from public.biometric_devices d
     where d.serial = v_serial and d.status = 'active' and app.smart_access_active(d.organization_id)
  ) then
    return 'inactive';
  end if;
  -- Serialize per device so parallel requests cannot race through the rate limit.
  perform pg_advisory_xact_lock(hashtextextended('essl-relay:' || v_serial, 0));
  if exists (select 1 from app.biometric_relay_requests where nonce = p_nonce) then
    return 'replay';
  end if;
  if (select count(*) from app.biometric_relay_requests
       where device_serial = v_serial and received_at >= v_now - interval '1 minute') >= 240 then
    return 'rate_limited';
  end if;
  insert into app.biometric_relay_requests(nonce, device_serial, received_at)
  values (p_nonce, v_serial, v_now) on conflict (nonce) do nothing;
  if not found then return 'replay'; end if;
  -- Keep nonces longer than the signed envelope's lifetime, including allowed clock skew.
  delete from app.biometric_relay_requests where received_at < v_now - interval '5 minutes';
  return 'accepted';
end;
$$;

create or replace function public.authorize_biometric_handback(p_serial text, p_pin text)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_id uuid;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_pin is null or p_pin !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then return null; end if;
  -- Capture may be posted just before or just after its command result. Both are allowed, but
  -- only for the exact linked device/PIN/member and once for that attempt. Failed/cancelled,
  -- old, archived-member and inactive-device attempts cannot authorize a template write.
  update public.biometric_device_commands c
     set handback_authorized_at = clock_timestamp()
   where c.id = (
     select q.id from public.biometric_device_commands q
       join public.biometric_devices d on d.serial = q.device_serial
         and d.integration_id = q.integration_id and d.organization_id = q.organization_id
       join public.members m on m.id = q.member_id and m.organization_id = q.organization_id
       join public.biometric_enrollment_ids l on l.integration_id = q.integration_id
         and l.enrollment_id = q.enrollment_id and l.member_id = q.member_id and l.holder = 'member'
      where d.serial = upper(btrim(coalesce(p_serial, ''))) and d.status = 'active' and d.push_dialect = 'acc'
        and app.smart_access_active(d.organization_id) and m.deleted_at is null
        and q.kind = 'enroll_face' and q.enrollment_id = p_pin
        and q.status in ('sent', 'succeeded')
        and q.sent_at >= clock_timestamp() - interval '10 minutes'
        and q.handback_authorized_at is null
      order by q.sent_at desc, q.device_cmd_id desc
      limit 1
      for update of q
   ) and c.handback_authorized_at is null
   returning c.id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.accept_biometric_relay_request(text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.accept_biometric_relay_request(text, uuid, timestamptz) to service_role;
revoke execute on function public.authorize_biometric_handback(text, text) from public, anon, authenticated;
grant execute on function public.authorize_biometric_handback(text, text) to service_role;
