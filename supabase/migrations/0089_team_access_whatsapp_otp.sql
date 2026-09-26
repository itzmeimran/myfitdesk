-- WhatsApp-first team access and login.
--
-- Access identities remain staff_memberships rows. The ordinary gym-customer
-- table (members) is deliberately not involved in authentication.

alter table public.staff_memberships
  add column if not exists access_status text not null default 'active',
  add column if not exists invited_at timestamptz,
  add column if not exists invitation_message_id text,
  add column if not exists activated_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.staff_memberships'::regclass
      and conname = 'staff_memberships_access_status_check'
  ) then
    alter table public.staff_memberships
      add constraint staff_memberships_access_status_check
      check (access_status in ('invite_pending', 'active', 'disabled'));
  end if;
end $$;

create index if not exists staff_memberships_phone_idx
  on public.staff_memberships (phone_e164)
  where phone_e164 is not null;

create index if not exists staff_memberships_org_access_status_idx
  on public.staff_memberships (organization_id, access_status);

-- A phone number is one login identity, but that identity may legitimately
-- hold memberships in multiple gyms. A plain UNIQUE(phone_e164) would block
-- that, so a trigger prevents only the unsafe case: the same number pointing
-- at two different auth users. The advisory lock closes the concurrent-insert
-- race between two owners adding the same number at the same time.
create or replace function app.enforce_staff_phone_identity()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.phone_e164 is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.phone_e164, 0));
  if exists (
    select 1 from public.staff_memberships s
    where s.phone_e164 = new.phone_e164
      and s.user_id <> new.user_id
      and s.id <> new.id
  ) then
    raise exception 'This mobile number is already linked to another login.'
      using errcode = 'unique_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_staff_phone_identity on public.staff_memberships;
create trigger enforce_staff_phone_identity
  before insert or update of phone_e164, user_id on public.staff_memberships
  for each row execute function app.enforce_staff_phone_identity();

-- Disabled access must disappear from every existing tenancy/RBAC predicate,
-- not merely from the UI. Pending rows become active before the OTP endpoint
-- establishes the browser session, so only disabled needs excluding here.
create or replace function app.current_user_org_ids()
returns uuid[] language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(array_agg(distinct organization_id), '{}'::uuid[])
  from public.staff_memberships
  where user_id = (select auth.uid())
    and access_status = 'active'
$$;

create or replace function app.current_user_branch_ids()
returns uuid[] language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(array_agg(distinct b.id), '{}'::uuid[])
  from public.branches b
  join public.staff_memberships m on m.organization_id = b.organization_id
  where m.user_id = (select auth.uid())
    and m.access_status = 'active'
    and (m.branch_id is null or m.branch_id = b.id)
$$;

create or replace function app.is_owner(p_org uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.staff_memberships
    where user_id = (select auth.uid())
      and organization_id = p_org
      and role = 'owner'
      and access_status = 'active'
  )
$$;

create or replace function app.is_owner_or_staff(p_org uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.staff_memberships
    where user_id = (select auth.uid())
      and organization_id = p_org
      and role in ('owner', 'staff')
      and access_status = 'active'
  )
$$;

-- The privacy-safe directory remains the source for non-owner people
-- pickers, but pending/disabled identities are not usable choices.
create or replace function public.org_staff_directory(p_org uuid)
returns table (
  id uuid,
  user_id uuid,
  first_name text,
  last_name text,
  role text,
  branch_id uuid
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if p_org is null or not (p_org = any (app.current_user_org_ids())) then
    raise exception 'org_staff_directory: not a member of that organization'
      using errcode = '42501';
  end if;
  return query
  select s.id, s.user_id, s.first_name, s.last_name, s.role, s.branch_id
  from public.staff_memberships s
  where s.organization_id = p_org and s.access_status = 'active'
  order by s.created_at;
end;
$$;

-- OTPs are intentionally inaccessible to anon/authenticated PostgREST.
-- Only server-side service-role code can issue and verify them.
create table if not exists public.auth_otp_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  phone_number text not null,
  otp_hash text not null,
  expires_at timestamptz not null,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.auth_otp_codes enable row level security;
revoke all on public.auth_otp_codes from public, anon, authenticated;
grant select, insert, update, delete on public.auth_otp_codes to service_role;

create index if not exists auth_otp_codes_phone_created_idx
  on public.auth_otp_codes (phone_number, created_at desc);
create index if not exists auth_otp_codes_expiry_idx
  on public.auth_otp_codes (expires_at);
create unique index if not exists auth_otp_codes_one_unconsumed_uq
  on public.auth_otp_codes (phone_number)
  where consumed_at is null;

-- Atomic invalidation + insert means concurrent resends cannot leave two
-- usable codes. The plaintext code never enters Postgres or function logs.
create or replace function public.issue_auth_otp(
  p_user_id uuid,
  p_phone_number text,
  p_otp_hash text,
  p_expires_at timestamptz,
  p_max_attempts integer default 5
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_id uuid;
begin
  update public.auth_otp_codes
    set consumed_at = coalesce(consumed_at, now())
    where phone_number = p_phone_number and consumed_at is null;

  insert into public.auth_otp_codes
    (user_id, phone_number, otp_hash, expires_at, max_attempts)
  values
    (p_user_id, p_phone_number, p_otp_hash, p_expires_at, p_max_attempts)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.record_auth_otp_failure(p_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_attempts integer;
begin
  update public.auth_otp_codes
    set attempt_count = attempt_count + 1,
        consumed_at = case
          when attempt_count + 1 >= max_attempts then now()
          else consumed_at
        end
    where id = p_id and consumed_at is null
    returning attempt_count into v_attempts;
  return v_attempts;
end;
$$;

revoke execute on function public.issue_auth_otp(uuid, text, text, timestamptz, integer)
  from public, anon, authenticated;
revoke execute on function public.record_auth_otp_failure(uuid)
  from public, anon, authenticated;
grant execute on function public.issue_auth_otp(uuid, text, text, timestamptz, integer)
  to service_role;
grant execute on function public.record_auth_otp_failure(uuid)
  to service_role;

-- Existing audit infrastructure now records team creation, invitation
-- delivery metadata, activation, role/branch edits and disable/reactivate.
-- OTP rows are deliberately not audited because even hashes are auth data.
