begin;
-- ═══════════════════════════════════════════════════════════════════════
-- 0129 — Smart Access: a failed re-enroll no longer erases a credential that was already enrolled.
--
-- REQUIRES 0122 (biometric_enrollment_ids, app.biometric_set_credential).
--
-- Re-enrolling a face or fingerprint replaces the stored one only when the device succeeds. When the
-- device failed (or never answered), the ledger was overwritten with status 'failed', so the member
-- looked un-enrolled even though their earlier enrollment was still on the device. The panel then
-- offered "Enroll" as if nothing was stored, and anything reading face_status = 'enrolled'
-- (the numbers the device reported, for one) stopped seeing it.
--
-- A credential that has ever succeeded has its *_enrolled_at stamped, and only a success stamps it.
-- So a failure on such a credential now keeps status 'enrolled' and records that the latest attempt
-- failed in *_retry_failed_at (cleared by the next attempt or a success). A credential that was never
-- enrolled still goes to 'failed', exactly as before. Rows already left 'failed' over an enrolled
-- credential are put back.

alter table public.biometric_enrollment_ids
  add column if not exists face_retry_failed_at timestamptz,
  add column if not exists fingerprint_retry_failed_at timestamptz;

create or replace function app.biometric_set_credential(
  p_integration uuid,
  p_enrollment_id text,
  p_credential text,
  p_status text,
  p_stamp boolean default false
)
returns void
language sql
set search_path = public, app, pg_temp
as $$
  update public.biometric_enrollment_ids
     set face_status = case when p_credential = 'face'
           then case when p_status = 'failed' and face_enrolled_at is not null then 'enrolled' else p_status end
           else face_status end,
         face_enrolled_at = case when p_credential = 'face' and p_stamp then now() else face_enrolled_at end,
         face_retry_failed_at = case when p_credential = 'face'
           then case when p_status = 'failed' and face_enrolled_at is not null then now()
                     when p_status = 'pending' or p_stamp then null
                     else face_retry_failed_at end
           else face_retry_failed_at end,
         fingerprint_status = case when p_credential = 'fingerprint'
           then case when p_status = 'failed' and fingerprint_enrolled_at is not null then 'enrolled' else p_status end
           else fingerprint_status end,
         fingerprint_enrolled_at = case when p_credential = 'fingerprint' and p_stamp then now() else fingerprint_enrolled_at end,
         fingerprint_retry_failed_at = case when p_credential = 'fingerprint'
           then case when p_status = 'failed' and fingerprint_enrolled_at is not null then now()
                     when p_status = 'pending' or p_stamp then null
                     else fingerprint_retry_failed_at end
           else fingerprint_retry_failed_at end
   where integration_id = p_integration and enrollment_id = p_enrollment_id;
$$;

-- Put back what earlier failures already overwrote.
update public.biometric_enrollment_ids
   set face_status = 'enrolled', face_retry_failed_at = coalesce(face_retry_failed_at, now())
 where face_status = 'failed' and face_enrolled_at is not null;
update public.biometric_enrollment_ids
   set fingerprint_status = 'enrolled', fingerprint_retry_failed_at = coalesce(fingerprint_retry_failed_at, now())
 where fingerprint_status = 'failed' and fingerprint_enrolled_at is not null;

commit;
