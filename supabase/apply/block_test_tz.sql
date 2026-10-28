-- One-off block TEST, not a migration. Run on DEV (pgedlnxuuelmtpmbkdwm) in the SQL Editor.
-- Needs nothing applied beyond Smart Access itself.
--
-- Question: does the door device refuse a face when the user's time zone (TZ) is "no time zone"?
-- Everything else sent over push (Verify=3, Grp=100, expiry fields) stored fine and still let the
-- face in (SMART-ACCESS.md). TZ is the last untried value. Low odds on an attendance firmware.
--
-- Use a user whose face is enrolled and who you can test at the door: your own is fine.
-- DATA UPDATE USERINFO rewrites the user, so set the name EXACTLY as it is on the device (it is
-- sent back as written) and use a user with no card or password set.
--
--   1. Set v_pin and v_name below. v_mode = 'grp100' sends eSSL's own block (Grp=100, TZ unchanged);
--      'block' sends TZ with no time zone (Grp unchanged). Run, wait for the SELECT to show succeeded.
--   2. Try the face at the door. Note whether it opens.
--   3. Set v_mode to 'restore' and run again. That puts Grp and TZ back to what MyFitDesk always sends.
--
-- Queues one command for one ID per run. A second run while the first is waiting is refused.

do $$
declare
  v_serial constant text := 'NYU7252101091';
  v_pin    constant text := '139';        -- CHANGE: the user to test
  v_name   constant text := 'Phatan';  -- CHANGE: the user's name as shown on the device
  v_mode   constant text := 'grp100';     -- 'grp100' (eSSL's own block), 'block' (TZ none), or 'restore'
  v_tz     text := '0000000100000000';    -- what MyFitDesk sends for every member
  v_grp    text := '1';                   -- what MyFitDesk sends for every member
  v_dev public.biometric_devices%rowtype;
begin
  if v_name = 'CHANGE ME' then
    raise exception 'Set v_name to the name shown on the device first.';
  end if;
  if v_pin !~ '^[0-9]{1,10}$' then
    raise exception 'The ID must be digits only.';
  end if;
  if v_mode = 'grp100' then
    v_grp := '100';                  -- eSSL's own "Block User": an access group that does not exist
  elsif v_mode = 'block' then
    v_tz := '0000000000000000';      -- no time zone at all
  elsif v_mode <> 'restore' then
    raise exception 'v_mode must be grp100, block or restore.';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found or v_dev.status <> 'active' then
    raise exception 'Device % is not an active device on this project. Are you on dev?', v_serial;
  end if;

  -- Same shape as the upsert MyFitDesk sends, with TZ changed. Carried in a query_user row so no
  -- enrollment or credential bookkeeping runs when the device answers.
  insert into public.biometric_device_commands
    (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, expires_at)
  values
    (v_dev.organization_id, v_dev.integration_id, v_serial, 'query_user', v_pin, null,
     'DATA UPDATE USERINFO PIN=' || v_pin
       || E'\tName=' || app.biometric_safe_name(v_name)
       || E'\tPri=0\tPasswd=\tCard=\tGrp=' || v_grp || E'\tTZ=' || v_tz || E'\tVerify=0\tViceCard=\tStartDatetime=0\tEndDatetime=0',
     now() + interval '1 hour');
end;
$$;

select status, attempts, result_code, result_detail, created_at, completed_at,
       substring(command_text from 'Grp=[0-9]+') as grp_sent, substring(command_text from 'TZ=[0-9]+') as tz_sent
  from public.biometric_device_commands
 where command_text like 'DATA UPDATE USERINFO%' and kind = 'query_user'
 order by created_at desc
 limit 3;
