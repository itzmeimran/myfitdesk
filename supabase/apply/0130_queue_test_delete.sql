-- One-off, needs NOTHING else applied: queue a single `DATA DELETE USERINFO PIN=7860` for the door device.
-- Run on DEV (pgedlnxuuelmtpmbkdwm) in the SQL Editor. Change the two values below if needed.
--
-- Before 0130 the queue has no "delete_user" kind, so this rides in a `query_user` row (the same
-- table, the same relay, the same pickup and result handling). Only the command text differs, and
-- the relay passes it to the device as written. 0130 is not needed and is not touched.
--
-- It queues exactly one command for exactly one ID. Nothing is archived, edited or enrolled.
-- Run it once; a second run while the first is waiting is refused by the queue's own
-- "one outstanding" index. To see the outcome later, run only the SELECT at the bottom.

do $$
declare
  v_serial constant text := 'NYU7252101091';  -- the device
  v_pin    constant text := '7860';           -- the one ID to remove (digits only)
  v_dev public.biometric_devices%rowtype;
begin
  if v_pin !~ '^[0-9]{1,10}$' then
    raise exception 'The ID must be digits only.';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found then
    raise exception 'Device % is not registered on this project. Are you on dev?', v_serial;
  end if;
  if v_dev.status <> 'active' then
    raise exception 'Device % is % (not active).', v_serial, v_dev.status;
  end if;

  insert into public.biometric_device_commands
    (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, expires_at)
  values
    (v_dev.organization_id, v_dev.integration_id, v_serial, 'query_user', v_pin, null,
     'DATA DELETE USERINFO PIN=' || v_pin, now() + interval '1 hour');
end;
$$;

-- The outcome: queued -> sent -> succeeded, with result_code 0 when the device removed the user.
select command_text, status, attempts, result_code, result_detail, created_at, sent_at, completed_at
  from public.biometric_device_commands
 where command_text = 'DATA DELETE USERINFO PIN=7860'
 order by created_at desc
 limit 3;
