-- ═══════════════════════════════════════════════════════════════════════
-- 0113 — Smart Access (eSSL biometric integration), foundation.
--
-- Additive only. No existing table is dropped, recreated or rewritten; the
-- one change to an existing table is a defaulted-false column on
-- platform_packages, so every gym behaves exactly as before until a platform
-- admin both (a) marks a package as including Smart Access and (b) approves,
-- configures and enables that gym's integration.
--
-- Two separate concepts, deliberately never merged:
--
--   ENTITLEMENT  app.smart_access_entitled(org): the gym's current package
--                includes Smart Access and its paid period (plus grace) has
--                not run out. Derived from dates at read time, never a
--                stored flag, the same rule as resolveBillingAccess().
--   ACTIVATION   app.smart_access_active(org): entitled AND the gym's
--                integration has been enabled by a platform admin AND its
--                connection has been verified.
--
-- Every premium read (enrollment mappings, attendance) is gated on
-- smart_access_active() IN RLS, so a downgraded gym cannot fetch its
-- attendance through a hand-written PostgREST call, while the rows
-- themselves are preserved untouched for a later re-upgrade.
--
-- Downgrade / door behaviour (decided here, documented in SMART-ACCESS.md):
-- MyFitDesk sends NO device commands today. On downgrade nothing is pushed to
-- the device: it stays in whatever state it was last in ("fail-static") and
-- keeps working standalone with its own enrollments. Attendance ingestion and
-- any future sync stop server-side. A safe shutdown is an explicit platform
-- admin action (suspend the integration), never a side effect of billing.
--
-- Platform-admin RPCs (review, enable, issue ingest token, package flag) live
-- in AdminMyFitdesk's 1032_smart_access_admin.sql, which depends on this.
-- ═══════════════════════════════════════════════════════════════════════

-- ───────────────────────────────────────────────────────────────────────
-- 1. Entitlement flag on the existing package catalogue (legacy and dynamic
--    rows alike). Off for every existing package.
-- ───────────────────────────────────────────────────────────────────────
alter table public.platform_packages
  add column if not exists includes_smart_access boolean not null default false;

-- ───────────────────────────────────────────────────────────────────────
-- 2. biometric_integrations — one per gym per provider. No client write
--    policy: only platform-admin RPCs and the service role change it.
-- ───────────────────────────────────────────────────────────────────────
create table if not exists public.biometric_integrations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  provider text not null default 'essl' check (provider in ('essl')),
  integration_name text not null default 'eSSL'
    check (char_length(btrim(integration_name)) between 1 and 80),
  configuration_status text not null default 'pending_setup'
    check (configuration_status in ('pending_setup', 'configuring', 'connected', 'verified', 'failed', 'suspended')),
  is_enabled boolean not null default false,
  -- Everything up to this instant has been received. Advanced only by the
  -- ingest function from the connector's own "covered until" claim, capped
  -- at now(). Days after it are "data unavailable", never "absent".
  last_successful_sync_at timestamptz,
  last_sync_error text check (last_sync_error is null or char_length(last_sync_error) <= 500),
  last_event_received_at timestamptz,
  activated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint biometric_integrations_id_org_key unique (id, organization_id),
  constraint biometric_integrations_org_provider_key unique (organization_id, provider)
);

create trigger set_updated_at before update on public.biometric_integrations
  for each row execute function app.set_updated_at();

-- Ingest credential. Only a SHA-256 hash is stored; the plaintext token is
-- shown once to the platform admin who issues it. No policies at all:
-- service role only (the webhook looks a token up by its hash).
create table if not exists public.biometric_integration_credentials (
  integration_id uuid primary key references public.biometric_integrations(id) on delete restrict,
  organization_id uuid not null,
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  token_hint text not null check (char_length(token_hint) between 1 and 8),
  issued_by uuid references auth.users(id) on delete restrict,
  issued_at timestamptz not null default now(),
  constraint biometric_integration_credentials_token_key unique (token_hash),
  foreign key (integration_id, organization_id)
    references public.biometric_integrations (id, organization_id) on delete restrict
);

-- When attendance tracking was actually running. Opened/closed by a trigger
-- whenever an integration becomes (or stops being) enabled + verified. A day
-- outside every period can never be classified absent.
create table if not exists public.biometric_tracking_periods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  integration_id uuid not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  check (ended_at is null or ended_at >= started_at),
  foreign key (integration_id, organization_id)
    references public.biometric_integrations (id, organization_id) on delete restrict
);
create index if not exists biometric_tracking_periods_integration_idx
  on public.biometric_tracking_periods (integration_id, started_at);
create unique index if not exists biometric_tracking_periods_one_open
  on public.biometric_tracking_periods (integration_id) where ended_at is null;

-- ───────────────────────────────────────────────────────────────────────
-- 3. Predicates. SECURITY DEFINER so they can read subscription/package and
--    integration rows regardless of the caller's own visibility; they only
--    ever answer yes/no about one organization.
-- ───────────────────────────────────────────────────────────────────────
create or replace function app.smart_access_entitled(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public, app, pg_temp
as $$
  select exists (
    select 1
    from public.organization_subscriptions s
    join public.platform_packages p on p.id = s.package_id
    where s.organization_id = p_org
      and p.includes_smart_access
      and s.current_period_end + make_interval(days => s.grace_days) > now()
  );
$$;

create or replace function app.smart_access_active(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public, app, pg_temp
as $$
  select app.smart_access_entitled(p_org)
     and exists (
       select 1 from public.biometric_integrations i
       where i.organization_id = p_org
         and i.is_enabled
         and i.configuration_status = 'verified'
     );
$$;

revoke execute on function app.smart_access_entitled(uuid) from public, anon;
revoke execute on function app.smart_access_active(uuid) from public, anon;
grant execute on function app.smart_access_entitled(uuid) to authenticated, service_role;
grant execute on function app.smart_access_active(uuid) to authenticated, service_role;

-- Tracking periods follow enabled+verified. activated_at is stamped BEFORE
-- the write; the period row is written AFTER it (its FK needs the row).
create or replace function app.biometric_integration_stamp_activation()
returns trigger
language plpgsql
set search_path = public, app, pg_temp
as $$
begin
  if new.is_enabled and new.configuration_status = 'verified' and new.activated_at is null then
    new.activated_at := now();
  end if;
  return new;
end;
$$;

create or replace function app.biometric_tracking_period_sync()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_was boolean := tg_op = 'UPDATE' and old.is_enabled and old.configuration_status = 'verified';
  v_now boolean := new.is_enabled and new.configuration_status = 'verified';
begin
  if v_now and not v_was then
    insert into public.biometric_tracking_periods (organization_id, integration_id)
    values (new.organization_id, new.id)
    on conflict do nothing;
  elsif v_was and not v_now then
    update public.biometric_tracking_periods
       set ended_at = now()
     where integration_id = new.id and ended_at is null;
  end if;
  return null;
end;
$$;

drop trigger if exists biometric_integration_stamp_activation on public.biometric_integrations;
create trigger biometric_integration_stamp_activation
  before insert or update of is_enabled, configuration_status on public.biometric_integrations
  for each row execute function app.biometric_integration_stamp_activation();
drop trigger if exists biometric_tracking_period_sync on public.biometric_integrations;
create trigger biometric_tracking_period_sync
  after insert or update of is_enabled, configuration_status on public.biometric_integrations
  for each row execute function app.biometric_tracking_period_sync();

-- ───────────────────────────────────────────────────────────────────────
-- 4. smart_access_requests — a gym owner asks; only a platform admin decides.
-- ───────────────────────────────────────────────────────────────────────
create table if not exists public.smart_access_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  requested_by uuid not null references auth.users(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  owner_note text check (owner_note is null or char_length(owner_note) <= 500),
  requested_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id) on delete restrict,
  reviewed_at timestamptz,
  rejection_reason text check (rejection_reason is null or char_length(rejection_reason) <= 500),
  admin_notes text check (admin_notes is null or char_length(admin_notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'rejected' or rejection_reason is not null),
  check ((status in ('approved', 'rejected')) = (reviewed_at is not null and reviewed_by is not null))
);

-- One live request per gym: a pending one, or an approval still standing.
create unique index if not exists smart_access_requests_one_live
  on public.smart_access_requests (organization_id) where status in ('pending', 'approved');
create index if not exists smart_access_requests_status_idx
  on public.smart_access_requests (status, requested_at desc);

create trigger set_updated_at before update on public.smart_access_requests
  for each row execute function app.set_updated_at();

-- ───────────────────────────────────────────────────────────────────────
-- 5. member_biometric_enrollments — member ↔ eSSL enrollment ID, per
--    integration. Composite FKs make a cross-gym link impossible.
-- ───────────────────────────────────────────────────────────────────────
create table if not exists public.member_biometric_enrollments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  member_id uuid not null,
  integration_id uuid not null,
  essl_enrollment_id text not null
    check (essl_enrollment_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint member_biometric_enrollments_enrollment_key unique (integration_id, essl_enrollment_id),
  constraint member_biometric_enrollments_member_key unique (integration_id, member_id),
  foreign key (member_id, organization_id) references public.members (id, organization_id) on delete restrict,
  foreign key (integration_id, organization_id)
    references public.biometric_integrations (id, organization_id) on delete restrict
);
create index if not exists member_biometric_enrollments_member_idx
  on public.member_biometric_enrollments (member_id);

create trigger set_updated_at before update on public.member_biometric_enrollments
  for each row execute function app.set_updated_at();

-- A mapping may change its enrollment ID, never which member/gym it is for.
create or replace function app.member_biometric_enrollments_immutable_keys()
returns trigger
language plpgsql
set search_path = public, app, pg_temp
as $$
begin
  if new.member_id is distinct from old.member_id
     or new.organization_id is distinct from old.organization_id
     or new.integration_id is distinct from old.integration_id then
    raise exception 'An enrollment mapping cannot be moved to another member or gym.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger member_biometric_enrollments_immutable_keys
  before update on public.member_biometric_enrollments
  for each row execute function app.member_biometric_enrollments_immutable_keys();

-- ───────────────────────────────────────────────────────────────────────
-- 6. member_attendance_events — genuine device punches. member_id is fixed
--    at receipt time, so changing an enrollment ID later never remaps
--    history. Written only by ingest_biometric_attendance (service role).
-- ───────────────────────────────────────────────────────────────────────
create table if not exists public.member_attendance_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  member_id uuid not null,
  integration_id uuid not null,
  essl_enrollment_id text not null,
  device_id text check (device_id is null or char_length(device_id) <= 64),
  event_type text not null default 'unknown' check (event_type in ('check_in', 'check_out', 'unknown')),
  event_timestamp timestamptz not null,
  received_at timestamptz not null default now(),
  external_event_id text check (external_event_id is null or char_length(external_event_id) <= 128),
  created_at timestamptz not null default now(),
  foreign key (member_id, organization_id) references public.members (id, organization_id) on delete restrict,
  foreign key (integration_id, organization_id)
    references public.biometric_integrations (id, organization_id) on delete restrict
);
create unique index if not exists member_attendance_events_external_uq
  on public.member_attendance_events (integration_id, external_event_id) where external_event_id is not null;
create unique index if not exists member_attendance_events_natural_uq
  on public.member_attendance_events (integration_id, essl_enrollment_id, coalesce(device_id, ''), event_timestamp);
create index if not exists member_attendance_events_member_ts_idx
  on public.member_attendance_events (member_id, event_timestamp);

-- ───────────────────────────────────────────────────────────────────────
-- 7. biometric_sync_jobs (+ per-record items). A job is only ever
--    'completed' when every record it was given was accounted for.
-- ───────────────────────────────────────────────────────────────────────
create table if not exists public.biometric_sync_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  integration_id uuid not null,
  requested_by uuid references auth.users(id) on delete restrict,
  sync_type text not null check (sync_type in ('attendance_push', 'access_sync', 'member_sync', 'connection_test')),
  status text not null default 'pending'
    check (status in ('pending', 'running', 'completed', 'partially_failed', 'failed')),
  total_records integer not null default 0 check (total_records >= 0),
  successful_records integer not null default 0 check (successful_records >= 0),
  failed_records integer not null default 0 check (failed_records >= 0),
  started_at timestamptz,
  completed_at timestamptz,
  error_summary text check (error_summary is null or char_length(error_summary) <= 1000),
  created_at timestamptz not null default now(),
  constraint biometric_sync_jobs_id_org_key unique (id, organization_id),
  foreign key (integration_id, organization_id)
    references public.biometric_integrations (id, organization_id) on delete restrict
);
create index if not exists biometric_sync_jobs_org_idx
  on public.biometric_sync_jobs (organization_id, created_at desc);

create table if not exists public.biometric_sync_job_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  job_id uuid not null,
  member_id uuid,
  essl_enrollment_id text,
  command text not null check (char_length(command) between 1 and 40),
  status text not null check (status in ('pending', 'succeeded', 'failed', 'skipped')),
  error text check (error is null or char_length(error) <= 300),
  created_at timestamptz not null default now(),
  foreign key (job_id, organization_id) references public.biometric_sync_jobs (id, organization_id) on delete restrict,
  foreign key (member_id, organization_id) references public.members (id, organization_id) on delete restrict
);
create index if not exists biometric_sync_job_items_job_idx on public.biometric_sync_job_items (job_id);

-- ───────────────────────────────────────────────────────────────────────
-- 8. RLS. Every table enabled + forced. Client writes exist only for
--    enrollment mappings (owner/staff, active gyms, visible members) and the
--    owner's own pending request.
-- ───────────────────────────────────────────────────────────────────────
alter table public.biometric_integrations enable row level security;
alter table public.biometric_integrations force row level security;
alter table public.biometric_integration_credentials enable row level security;
alter table public.biometric_integration_credentials force row level security;
alter table public.biometric_tracking_periods enable row level security;
alter table public.biometric_tracking_periods force row level security;
alter table public.smart_access_requests enable row level security;
alter table public.smart_access_requests force row level security;
alter table public.member_biometric_enrollments enable row level security;
alter table public.member_biometric_enrollments force row level security;
alter table public.member_attendance_events enable row level security;
alter table public.member_attendance_events force row level security;
alter table public.biometric_sync_jobs enable row level security;
alter table public.biometric_sync_jobs force row level security;
alter table public.biometric_sync_job_items enable row level security;
alter table public.biometric_sync_job_items force row level security;

revoke all on public.biometric_integration_credentials from anon, authenticated;
revoke insert, update, delete on public.biometric_integrations, public.biometric_tracking_periods,
  public.member_attendance_events, public.biometric_sync_jobs, public.biometric_sync_job_items
  from anon, authenticated;

-- Status only (no secrets live on this table). Any member of the gym may see
-- whether Smart Access is running.
create policy biometric_integrations_select on public.biometric_integrations
  for select to authenticated
  using (organization_id = any (app.current_user_org_ids()));

create policy biometric_tracking_periods_select on public.biometric_tracking_periods
  for select to authenticated
  using (organization_id = any (app.current_user_org_ids()));

create policy smart_access_requests_select_owner on public.smart_access_requests
  for select to authenticated
  using (organization_id = any (app.current_user_org_ids()) and app.is_owner(organization_id));
-- Inserts/cancellations go through request_/cancel_smart_access_request
-- below; a direct update would let an owner write status = 'approved'.
revoke insert, update, delete on public.smart_access_requests from anon, authenticated;

-- Members RLS (branch scope) applies inside the EXISTS, so staff only ever
-- see mappings/attendance for members of branches they can see.
create policy member_biometric_enrollments_select on public.member_biometric_enrollments
  for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.smart_access_active(organization_id)
    and exists (select 1 from public.members m where m.id = member_id and m.organization_id = organization_id)
  );
create policy member_biometric_enrollments_insert on public.member_biometric_enrollments
  for insert to authenticated
  with check (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner_or_staff(organization_id)
    and app.smart_access_active(organization_id)
    and exists (
      select 1 from public.members m
      where m.id = member_id and m.organization_id = organization_id and m.deleted_at is null
    )
  );
create policy member_biometric_enrollments_update on public.member_biometric_enrollments
  for update to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner_or_staff(organization_id)
    and app.smart_access_active(organization_id)
    and exists (select 1 from public.members m where m.id = member_id and m.organization_id = organization_id)
  )
  with check (organization_id = any (app.current_user_org_ids()));
create policy member_biometric_enrollments_delete on public.member_biometric_enrollments
  for delete to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner_or_staff(organization_id)
    and app.smart_access_active(organization_id)
    and exists (select 1 from public.members m where m.id = member_id and m.organization_id = organization_id)
  );

create policy member_attendance_events_select on public.member_attendance_events
  for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.smart_access_active(organization_id)
    and exists (select 1 from public.members m where m.id = member_id and m.organization_id = organization_id)
  );

create policy biometric_sync_jobs_select_owner on public.biometric_sync_jobs
  for select to authenticated
  using (organization_id = any (app.current_user_org_ids()) and app.is_owner(organization_id));
create policy biometric_sync_job_items_select_owner on public.biometric_sync_job_items
  for select to authenticated
  using (organization_id = any (app.current_user_org_ids()) and app.is_owner(organization_id));

grant select on public.biometric_integrations, public.biometric_tracking_periods, public.smart_access_requests,
  public.member_attendance_events, public.biometric_sync_jobs, public.biometric_sync_job_items to authenticated;
grant select, insert, update, delete on public.member_biometric_enrollments to authenticated;
grant all on public.biometric_integrations, public.biometric_integration_credentials, public.biometric_tracking_periods,
  public.smart_access_requests, public.member_biometric_enrollments, public.member_attendance_events,
  public.biometric_sync_jobs, public.biometric_sync_job_items to service_role;

-- Gym-side audit trail (owner-readable Activity screen).
create trigger audit_member_biometric_enrollments after insert or update or delete on public.member_biometric_enrollments
  for each row execute function app.write_audit();
create trigger audit_smart_access_requests after insert or update or delete on public.smart_access_requests
  for each row execute function app.write_audit();
create trigger audit_biometric_integrations after insert or update or delete on public.biometric_integrations
  for each row execute function app.write_audit();

-- ───────────────────────────────────────────────────────────────────────
-- 9. Gym-side functions.
-- ───────────────────────────────────────────────────────────────────────

-- What a gym's screens need to know, in one round trip. Request detail is
-- owner-only; admin_notes are internal and never returned to a gym.
create or replace function public.smart_access_state(p_org uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_is_owner boolean;
  v_request jsonb;
  v_integration jsonb;
begin
  if not (p_org = any (app.current_user_org_ids())) then
    raise exception 'Not a member of this gym.' using errcode = '42501';
  end if;
  v_is_owner := app.is_owner(p_org);

  if v_is_owner then
    select jsonb_build_object(
             'id', r.id, 'status', r.status, 'requested_at', r.requested_at,
             'reviewed_at', r.reviewed_at, 'rejection_reason', r.rejection_reason, 'owner_note', r.owner_note)
      into v_request
      from public.smart_access_requests r
     where r.organization_id = p_org
     order by (r.status in ('pending', 'approved')) desc, r.requested_at desc
     limit 1;
  end if;

  select jsonb_build_object(
           'id', i.id, 'provider', i.provider, 'name', i.integration_name,
           'configuration_status', i.configuration_status, 'is_enabled', i.is_enabled,
           'last_successful_sync_at', i.last_successful_sync_at,
           'last_event_received_at', i.last_event_received_at,
           'activated_at', i.activated_at,
           'last_sync_error', case when v_is_owner then i.last_sync_error end)
    into v_integration
    from public.biometric_integrations i
   where i.organization_id = p_org
   order by i.created_at
   limit 1;

  return jsonb_build_object(
    'entitled', app.smart_access_entitled(p_org),
    'active', app.smart_access_active(p_org),
    'is_owner', v_is_owner,
    'request', v_request,
    'integration', v_integration
  );
end;
$$;

create or replace function public.request_smart_access(p_org uuid, p_note text default null)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_id uuid;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if auth.uid() is null or not (p_org = any (app.current_user_org_ids())) or not app.is_owner(p_org) then
    raise exception 'Only the gym owner can request Smart Access.' using errcode = '42501';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'Keep the note under 500 characters.' using errcode = '22023';
  end if;

  -- Idempotent: an existing pending request or standing approval is returned.
  select id into v_id from public.smart_access_requests
   where organization_id = p_org and status in ('pending', 'approved')
   for update;
  if v_id is not null then
    return v_id;
  end if;

  insert into public.smart_access_requests (organization_id, requested_by, owner_note)
  values (p_org, auth.uid(), v_note)
  returning id into v_id;
  return v_id;
exception when unique_violation then
  select id into v_id from public.smart_access_requests
   where organization_id = p_org and status in ('pending', 'approved');
  return v_id;
end;
$$;

create or replace function public.cancel_smart_access_request(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_org uuid;
begin
  select organization_id into v_org from public.smart_access_requests where id = p_request_id;
  if v_org is null or not (v_org = any (app.current_user_org_ids())) or not app.is_owner(v_org) then
    raise exception 'Request not found.' using errcode = '42501';
  end if;
  update public.smart_access_requests
     set status = 'cancelled'
   where id = p_request_id and status = 'pending';
  if not found then
    raise exception 'Only a pending request can be cancelled.' using errcode = '22023';
  end if;
end;
$$;

-- Member + mapping in ONE statement (one transaction). SECURITY INVOKER:
-- members_insert and the enrollment insert policy both still apply, so this
-- grants nothing the caller didn't already have.
create or replace function public.create_member_with_biometric_enrollment(
  p_org uuid,
  p_branch_id uuid,
  p_first_name text,
  p_last_name text,
  p_phone_e164 text,
  p_email text,
  p_gender text,
  p_enrollment_id text
)
returns uuid
language plpgsql
security invoker
set search_path = public, app, pg_temp
as $$
declare
  v_member uuid;
  v_integration uuid;
  v_enrollment text := btrim(coalesce(p_enrollment_id, ''));
begin
  if v_enrollment = '' then
    raise exception 'Enter an eSSL enrollment ID.' using errcode = '22023';
  end if;
  select id into v_integration from public.biometric_integrations
   where organization_id = p_org and provider = 'essl';
  if v_integration is null or not app.smart_access_active(p_org) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;

  insert into public.members (organization_id, branch_id, first_name, last_name, phone_e164, email, gender)
  values (p_org, p_branch_id, p_first_name, p_last_name, p_phone_e164, p_email, p_gender)
  returning id into v_member;

  insert into public.member_biometric_enrollments (organization_id, member_id, integration_id, essl_enrollment_id)
  values (p_org, v_member, v_integration, v_enrollment);

  return v_member;
end;
$$;

-- Attendance ingestion from an authenticated connector (service role only —
-- the webhook route resolves the integration from a hashed bearer token
-- first). Never trusts an organization id from the payload: every event is
-- mapped through THIS integration's own enrollments.
create or replace function public.ingest_biometric_attendance(
  p_integration_id uuid,
  p_events jsonb,
  p_covered_until timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_int public.biometric_integrations%rowtype;
  v_job uuid;
  v_event jsonb;
  v_total integer := 0;
  v_accepted integer := 0;
  v_duplicates integer := 0;
  v_failed integer := 0;
  v_enrollment text;
  v_ts_text text;
  v_ts timestamptz;
  v_type text;
  v_member uuid;
  v_reason text;
  v_rows integer;
  v_status text;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_events is null or jsonb_typeof(p_events) <> 'array' then
    raise exception 'events must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_events) > 1000 then
    raise exception 'At most 1000 events per request' using errcode = '22023';
  end if;

  select * into v_int from public.biometric_integrations where id = p_integration_id for update;
  if not found then
    raise exception 'Unknown integration' using errcode = 'P0002';
  end if;
  if not v_int.is_enabled
     or v_int.configuration_status not in ('connected', 'verified')
     or not app.smart_access_entitled(v_int.organization_id) then
    raise exception 'Integration is not accepting events' using errcode = 'P0001';
  end if;

  insert into public.biometric_sync_jobs (organization_id, integration_id, sync_type, status, started_at)
  values (v_int.organization_id, v_int.id, 'attendance_push', 'running', now())
  returning id into v_job;

  for v_event in select value from jsonb_array_elements(p_events) loop
    v_total := v_total + 1;
    v_reason := null;
    v_member := null;
    v_enrollment := btrim(coalesce(v_event ->> 'enrollment_id', ''));
    v_ts_text := btrim(coalesce(v_event ->> 'timestamp', ''));
    v_type := coalesce(nullif(v_event ->> 'type', ''), 'unknown');

    if v_enrollment = '' then
      v_reason := 'missing_enrollment_id';
    elsif v_ts_text !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$' then
      v_reason := 'timestamp_needs_utc_offset';
    elsif v_type not in ('check_in', 'check_out', 'unknown') then
      v_reason := 'unknown_event_type';
    else
      begin
        v_ts := v_ts_text::timestamptz;
      exception when others then
        v_reason := 'invalid_timestamp';
      end;
      if v_reason is null and v_ts > now() + interval '10 minutes' then
        v_reason := 'future_timestamp';
      end if;
    end if;

    if v_reason is null then
      select e.member_id into v_member
        from public.member_biometric_enrollments e
       where e.integration_id = v_int.id and e.essl_enrollment_id = v_enrollment;
      if v_member is null then
        v_reason := 'unknown_enrollment';
      end if;
    end if;

    if v_reason is not null then
      v_failed := v_failed + 1;
      insert into public.biometric_sync_job_items (organization_id, job_id, essl_enrollment_id, command, status, error)
      values (v_int.organization_id, v_job, nullif(left(v_enrollment, 32), ''), 'ingest_event', 'failed', v_reason);
      continue;
    end if;

    insert into public.member_attendance_events
      (organization_id, member_id, integration_id, essl_enrollment_id, device_id, event_type, event_timestamp, external_event_id)
    values
      (v_int.organization_id, v_member, v_int.id, v_enrollment,
       nullif(left(btrim(coalesce(v_event ->> 'device_id', '')), 64), ''),
       v_type, v_ts,
       nullif(left(btrim(coalesce(v_event ->> 'external_id', '')), 128), ''))
    on conflict do nothing;
    get diagnostics v_rows = row_count;
    if v_rows = 1 then
      v_accepted := v_accepted + 1;
    else
      v_duplicates := v_duplicates + 1;
    end if;
  end loop;

  v_status := case
    when v_failed = 0 then 'completed'
    when v_failed = v_total then 'failed'
    else 'partially_failed'
  end;

  update public.biometric_sync_jobs
     set status = v_status,
         total_records = v_total,
         successful_records = v_accepted + v_duplicates,
         failed_records = v_failed,
         completed_at = now(),
         error_summary = case when v_failed > 0 then v_failed || ' event(s) could not be matched or were invalid.' end
   where id = v_job;

  update public.biometric_integrations
     set last_event_received_at = case when v_total > 0 then now() else last_event_received_at end,
         last_successful_sync_at = case
           when p_covered_until is null then last_successful_sync_at
           else greatest(coalesce(last_successful_sync_at, '-infinity'::timestamptz), least(p_covered_until, now()))
         end,
         last_sync_error = null
   where id = v_int.id;

  return jsonb_build_object('job_id', v_job, 'status', v_status, 'total', v_total,
    'accepted', v_accepted, 'duplicates', v_duplicates, 'failed', v_failed);
end;
$$;

-- Both revokes (PUBLIC and the explicit anon/authenticated default grants),
-- per the trap recorded in 0038/0040.
revoke execute on function public.smart_access_state(uuid) from public, anon;
revoke execute on function public.request_smart_access(uuid, text) from public, anon;
revoke execute on function public.cancel_smart_access_request(uuid) from public, anon;
revoke execute on function public.create_member_with_biometric_enrollment(uuid, uuid, text, text, text, text, text, text) from public, anon;
revoke execute on function public.ingest_biometric_attendance(uuid, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.smart_access_state(uuid) to authenticated;
grant execute on function public.request_smart_access(uuid, text) to authenticated;
grant execute on function public.cancel_smart_access_request(uuid) to authenticated;
grant execute on function public.create_member_with_biometric_enrollment(uuid, uuid, text, text, text, text, text, text) to authenticated;
grant execute on function public.ingest_biometric_attendance(uuid, jsonb, timestamptz) to service_role;
revoke execute on function app.biometric_tracking_period_sync() from public, anon, authenticated;
revoke execute on function app.biometric_integration_stamp_activation() from public, anon, authenticated;
revoke execute on function app.member_biometric_enrollments_immutable_keys() from public, anon, authenticated;
