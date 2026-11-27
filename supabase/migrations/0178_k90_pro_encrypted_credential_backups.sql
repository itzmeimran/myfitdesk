-- 0178: private, ciphertext-only backup storage for eSSL K90 Pro member enrollments.
-- No API grants, capture or restore functions, backfill, or expiry writes.

create table app.biometric_k90_pro_backups (
  device_enrollment_id uuid primary key
    references public.biometric_device_enrollments(id) on delete cascade,
  source_firmware text not null check (btrim(source_firmware) <> ''),
  encryption_key_id text not null check (btrim(encryption_key_id) <> ''),
  fingerprint_ciphertext bytea check (octet_length(fingerprint_ciphertext) > 28),
  card_ciphertext bytea check (octet_length(card_ciphertext) > 28),
  captured_at timestamptz not null default now(),
  check (num_nonnulls(fingerprint_ciphertext, card_ciphertext) > 0)
);

comment on table app.biometric_k90_pro_backups is
  'Private, device-bound member backups. Encrypt in the trusted writer before insert. Do not store plaintext or encryption keys here.';
comment on column app.biometric_k90_pro_backups.fingerprint_ciphertext is
  'AES-256-GCM envelope: 12-byte nonce, encrypted fingerprint slot bundle, 16-byte tag. Bind to the enrollment ID and credential type as associated data.';
comment on column app.biometric_k90_pro_backups.card_ciphertext is
  'AES-256-GCM envelope: 12-byte nonce, encrypted card credential, 16-byte tag. Bind to the enrollment ID and credential type as associated data.';

alter table app.biometric_k90_pro_backups enable row level security;
alter table app.biometric_k90_pro_backups force row level security;
revoke all on table app.biometric_k90_pro_backups from public, anon, authenticated, service_role;

create function app.guard_biometric_k90_pro_backup()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if tg_op = 'UPDATE' and new.device_enrollment_id is distinct from old.device_enrollment_id then
    raise exception 'A backup cannot be reassigned to another enrollment.' using errcode = '23514';
  end if;

  -- Lock the device against concurrent changes to its identity or model.
  perform 1
  from public.biometric_device_enrollments e
  join public.biometric_devices d on d.id = e.device_id
  where e.id = new.device_enrollment_id
    and e.member_id is not null
    and d.device_model = 'eSSL K90 Pro'
    and d.push_dialect = 'tna'
    and d.firmware = new.source_firmware
  for share of d;

  if not found then
    raise exception 'Backup requires a K90 Pro T&A member enrollment and matching firmware.'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function app.guard_biometric_k90_pro_backup() from public, anon, authenticated, service_role;

create trigger guard_biometric_k90_pro_backup
  before insert or update on app.biometric_k90_pro_backups
  for each row execute function app.guard_biometric_k90_pro_backup();

create function app.guard_biometric_k90_pro_backup_device()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if exists (
    select 1
    from public.biometric_device_enrollments e
    join app.biometric_k90_pro_backups b on b.device_enrollment_id = e.id
    where e.device_id = old.id
  ) then
    raise exception 'Clear this device''s credential backups before changing its identity or model.'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function app.guard_biometric_k90_pro_backup_device() from public, anon, authenticated, service_role;

create trigger guard_biometric_k90_pro_backup_device
  before update of device_model, push_dialect, serial, organization_id, integration_id on public.biometric_devices
  for each row
  when (old.device_model = 'eSSL K90 Pro' and (
    old.device_model is distinct from new.device_model
    or old.push_dialect is distinct from new.push_dialect
    or old.serial is distinct from new.serial
    or old.organization_id is distinct from new.organization_id
    or old.integration_id is distinct from new.integration_id
  ))
  execute function app.guard_biometric_k90_pro_backup_device();
