begin;
-- ═══════════════════════════════════════════════════════════════════════
-- 0124 — Smart Access: numbering of new enrollment IDs starts at 1 (1, 2, 3 …)
-- instead of 1001.
--
-- REQUIRES 0122. The allocator already takes the lowest free number at or above
-- the gym's enrollment_id_floor and skips every ID the ledger holds (including
-- ones seen on the device, like 9001), so only the floor changes.
--
-- Plain numbers, not zero-padded: a device may treat "0001" and "1" as two
-- different users, so padding would only ever be cosmetic and could break a
-- match. Gyms whose floor was deliberately set to something else are left alone.
alter table public.biometric_integrations
  alter column enrollment_id_floor set default 1;

update public.biometric_integrations
   set enrollment_id_floor = 1
 where enrollment_id_floor = 1001;

notify pgrst, 'reload schema';
commit;
