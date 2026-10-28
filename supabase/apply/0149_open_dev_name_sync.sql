-- DEV ONLY (pgedlnxuuelmtpmbkdwm). Opens name sync for every member on this exact device and firmware.
-- Run ONLY after 0149_arm_name_trial.sql has been tried on the test member and BOTH face and
-- fingerprint still verified afterwards.
--
-- Effect once open: the next time the device polls, every member on it whose name was never sent
-- gets one small name update (alongside their dates), and later renames follow automatically.
-- To close it again: update public.biometric_devices set name_update_verified_at=null where serial='NYU7252101091';
update public.biometric_devices
   set name_update_firmware = firmware, name_update_verified_at = clock_timestamp()
 where serial = 'NYU7252101091' and status = 'active' and push_dialect = 'acc'
   and firmware = 'ZAM70-NF24HA-Ver3.3.11' and validity_update_verified_at is not null
   and writes_quarantined_at is null
returning serial, firmware, name_update_firmware, name_update_verified_at;
