-- DEV ONLY (pgedlnxuuelmtpmbkdwm). Lets ONE new member's enrollment go to the device as one combined
-- reply (create user + door permission + scan) for the next 60 minutes. Everyone else is unchanged.
--
-- Pick a member who is NOT on the device yet. Run this, open Enroll, choose Fingerprint (or Face) for
-- that member and watch the device. Then run 0152_trial_result.sql.
--   Pass:  the scan prompt appears about 1-2 s after the click, the member then appears in User Mgt,
--          their scan verifies, and the door permission works.
--   Fail:  the prompt still takes ~6-11 s, or the result script shows 'ignored'. Nothing is lost: the
--          unrun steps were sent one at a time automatically.
do $$
declare
  v_code text := 'REPLACE_WITH_MEMBER_CODE';   -- e.g. GS96938C: the test member's member code
  v_device public.biometric_devices%rowtype;
  v_member public.members%rowtype;
begin
  select * into strict v_device from public.biometric_devices
   where serial = 'NYU7252101091' and status = 'active' and push_dialect = 'acc'
     and firmware = 'ZAM70-NF24HA-Ver3.3.11';
  select * into strict v_member from public.members
   where organization_id = v_device.organization_id and member_code = v_code and deleted_at is null;
  if exists(select 1 from public.biometric_device_enrollments
             where device_id = v_device.id and member_id = v_member.id and is_present) then
    raise exception 'This member is already on the device. The trial needs a member who is not.';
  end if;
  insert into app.biometric_batch_trials(device_id, member_id, firmware, expires_at)
  values (v_device.id, v_member.id, v_device.firmware, clock_timestamp() + interval '60 minutes')
  on conflict (device_id, member_id) do update
    set firmware = excluded.firmware, created_at = clock_timestamp(), expires_at = excluded.expires_at,
        used_at = null, outcome = null, outcome_at = null;
  raise notice 'Combined-reply trial armed for % until %', v_code, clock_timestamp() + interval '60 minutes';
end $$;
