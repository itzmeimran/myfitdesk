-- AC fingerprint capture uses the same installation states as face capture.
-- 0139 started setting `installing` during template hand-back, but the older
-- fingerprint CHECK still rejected it. The resulting 23514 made the relay's
-- signed authorization return 503, so the device never received its template.
alter table public.biometric_device_enrollments
  drop constraint if exists biometric_device_enrollments_fingerprint_status_check;
alter table public.biometric_device_enrollments
  add constraint biometric_device_enrollments_fingerprint_status_check
  check (fingerprint_status in
    ('none','pending','awaiting_device','installing','unverified','enrolled','failed'));
