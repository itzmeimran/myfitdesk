-- 0183: Enable fingerprint backup when a K90 Pro relay is provisioned.
-- Relay authentication and the verified model, firmware and Push mode guards still apply.
alter table app.k90_fingerprint_relays alter column enabled_at set default now();

update app.k90_fingerprint_relays r
set enabled_at=now()
from public.biometric_devices d
where d.id=r.device_id and r.enabled_at is null
  and d.device_model='eSSL K90 Pro' and d.push_dialect='tna' and d.status='active'
  and d.firmware='Ver 6.60 Apr 13 2022' and d.writes_quarantined_at is null;

