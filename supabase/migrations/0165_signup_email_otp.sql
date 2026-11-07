-- 0165: signup email verification by 6-digit code instead of a link.
--
-- One row per unverified account. Issuing a new code replaces the row, so
-- only the newest code can ever be accepted. Codes live 15 minutes; a new
-- one can be requested 5 minutes after the last. Only a hash is stored.
-- Service-role only: no anon/authenticated access at all.

create table if not exists public.signup_email_otps (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  otp_hash text not null,
  sent_at timestamptz not null default now(),
  expires_at timestamptz not null,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 20)
);

create unique index if not exists signup_email_otps_email_uq on public.signup_email_otps (lower(email));
create index if not exists signup_email_otps_expiry_idx on public.signup_email_otps (expires_at);

alter table public.signup_email_otps enable row level security;
alter table public.signup_email_otps force row level security;
revoke all on public.signup_email_otps from public, anon, authenticated;
grant select, insert, update, delete on public.signup_email_otps to service_role;

-- Issue (or replace) the code. Refuses inside the cooldown and returns the
-- row either way, so the caller knows when the next code is allowed.
create or replace function public.issue_signup_email_otp(
  p_user_id uuid,
  p_email text,
  p_otp_hash text,
  p_ttl_seconds integer default 900,
  p_cooldown_seconds integer default 300
)
returns table (issued boolean, sent_at timestamptz, expires_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.signup_email_otps%rowtype;
begin
  if p_ttl_seconds < 60 or p_cooldown_seconds < 0 then
    raise exception 'Invalid OTP timing.' using errcode = '22023';
  end if;

  insert into public.signup_email_otps as o (user_id, email, otp_hash, sent_at, expires_at, attempt_count)
  values (p_user_id, lower(p_email), p_otp_hash, now(), now() + make_interval(secs => p_ttl_seconds), 0)
  on conflict (user_id) do update
    set email = excluded.email,
        otp_hash = excluded.otp_hash,
        sent_at = excluded.sent_at,
        expires_at = excluded.expires_at,
        attempt_count = 0
    where o.sent_at <= now() - make_interval(secs => p_cooldown_seconds)
  returning o.* into v_row;

  if found then
    return query select true, v_row.sent_at, v_row.expires_at;
    return;
  end if;

  select * into v_row from public.signup_email_otps o where o.user_id = p_user_id;
  return query select false, v_row.sent_at, v_row.expires_at;
end;
$$;

-- Check a code. A match deletes the row (one use) and returns the user;
-- a miss counts an attempt. Status: ok | invalid | expired | locked | missing.
create or replace function public.verify_signup_email_otp(p_email text, p_otp_hash text)
returns table (status text, user_id uuid)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.signup_email_otps%rowtype;
begin
  select * into v_row from public.signup_email_otps o
  where lower(o.email) = lower(p_email)
  for update;

  if not found then
    return query select 'missing'::text, null::uuid;
    return;
  end if;
  if v_row.expires_at <= now() then
    return query select 'expired'::text, null::uuid;
    return;
  end if;
  if v_row.attempt_count >= v_row.max_attempts then
    return query select 'locked'::text, null::uuid;
    return;
  end if;
  if v_row.otp_hash <> p_otp_hash then
    update public.signup_email_otps o set attempt_count = o.attempt_count + 1 where o.user_id = v_row.user_id;
    return query select 'invalid'::text, null::uuid;
    return;
  end if;

  delete from public.signup_email_otps o where o.user_id = v_row.user_id;
  return query select 'ok'::text, v_row.user_id;
end;
$$;

-- Look up an account by email for signup/resend (auth.users is not exposed
-- through PostgREST). Service-role only.
create or replace function public.signup_user_by_email(p_email text)
returns table (user_id uuid, email_confirmed boolean)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select u.id, u.email_confirmed_at is not null
  from auth.users u
  where lower(u.email) = lower(p_email)
  limit 1;
$$;

-- Both revokes: EXECUTE goes to PUBLIC by default and Supabase's default
-- privileges add direct anon/authenticated grants on top.
revoke all on function public.issue_signup_email_otp(uuid, text, text, integer, integer) from public, anon, authenticated;
revoke all on function public.verify_signup_email_otp(text, text) from public, anon, authenticated;
grant execute on function public.issue_signup_email_otp(uuid, text, text, integer, integer) to service_role;
grant execute on function public.verify_signup_email_otp(text, text) to service_role;
revoke all on function public.signup_user_by_email(text) from public, anon, authenticated;
grant execute on function public.signup_user_by_email(text) to service_role;
