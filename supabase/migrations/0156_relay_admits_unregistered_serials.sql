-- Smart Access: the relay admission gate (0133) refused every serial that was not already an
-- active registered device, so a brand-new device could never reach the check-in that records it
-- as "unclaimed", and so never appeared in Platform Admin's Add device list.
--
-- A serial with NO row in biometric_devices is now admitted (it is signed by the relay, replay
-- checked and rate limited like any other). The receiver only records it as unclaimed and ingests
-- nothing for it. A serial that HAS a row is still refused unless it is active and its gym has
-- Smart Access switched on, exactly as before.
--
-- Needs 0133. Replaces the function in place, so existing grants stay.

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
  if exists (select 1 from public.biometric_devices d where d.serial = v_serial)
     and not exists (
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
