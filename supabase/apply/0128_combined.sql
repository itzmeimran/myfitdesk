begin;
-- ═══════════════════════════════════════════════════════════════════════
-- 0128 — Smart Access: tell the relay's front desk the moment a command is queued.
--
-- REQUIRES 0122 (the command queue). Needs the pg_net extension (already used by the WhatsApp
-- dispatch) and two Vault secrets, set once by the owner:
--   essl_desk_url      https://push.myfitdesk.app
--   essl_desk_secret   the same value as the relay's DESK_SECRET
--
-- The relay answers a device's routine check-ins itself, so a device can call every few
-- seconds without using the app. It forwards a check-in when it knows there is work. This is
-- how it finds out: after every insert of a queued command, the database posts the device's
-- serial to the relay's /_desk/signal endpoint. Doing it here (not in the app) covers every
-- way a command can be queued: the enroll button, the background read, and a manual insert.
--
-- It is best effort and never blocks or fails the insert: with the secrets missing, pg_net
-- unavailable or the relay down, nothing happens, and the relay's own once-a-minute heartbeat
-- still hands the command over (as slowly as it always was).

create or replace function app.signal_device_desk()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_url text;
  v_secret text;
begin
  if new.status <> 'queued' then
    return null;
  end if;
  begin
    select rtrim(decrypted_secret, '/') into v_url from vault.decrypted_secrets where name = 'essl_desk_url';
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'essl_desk_secret';
    if nullif(trim(coalesce(v_url, '')), '') is null or nullif(trim(coalesce(v_secret, '')), '') is null then
      return null;
    end if;
    perform net.http_post(
      url := v_url || '/_desk/signal',
      body := jsonb_build_object('serial', new.device_serial),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-desk-secret', v_secret),
      timeout_milliseconds := 5000);
  exception when others then
    -- Never let a transport or configuration fault stop a command from being queued, and
    -- never write the exception text anywhere: it could carry the secret.
    null;
  end;
  return null;
end;
$$;

drop trigger if exists signal_device_desk on public.biometric_device_commands;
create trigger signal_device_desk
  after insert on public.biometric_device_commands
  for each row execute function app.signal_device_desk();

revoke execute on function app.signal_device_desk() from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
