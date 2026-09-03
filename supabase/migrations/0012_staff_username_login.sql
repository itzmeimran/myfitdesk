-- Owner-provisioned login for staff/trainers with no email and no SMS
-- provider to reach them through (see CLAUDE.md's onboarding discussion).
-- Instead of emailing an invite link, the owner picks a username and this
-- app generates a temp password, creates the auth.users row directly via
-- the service client (no email sent, no PKCE/token_hash link involved at
-- all), and shows the credentials once for the owner to relay however's
-- convenient (WhatsApp, verbally, written down).
--
-- The account still needs *some* unique identifier for Supabase Auth — a
-- synthetic email (`<username>@staff.myfitdesk.internal`, built in
-- src/core/auth/staff-login.ts) fills that role. `username` is the real,
-- owner-chosen identifier; `email` keeps its existing NOT NULL contract by
-- storing the synthetic address for these rows (same column real-email
-- accounts already use).

alter table staff_memberships
  add column username citext,
  add column must_change_password boolean not null default false;

-- Case-insensitive, globally unique (it maps 1:1 to an auth.users email).
create unique index staff_memberships_username_uq on staff_memberships (username)
  where username is not null;

-- Lets the signed-in user clear their own must_change_password flag once
-- they've actually set a real password (src/features/onboarding/actions.ts,
-- setInitialPassword). A narrow SECURITY DEFINER RPC rather than a new RLS
-- policy — staff_memberships otherwise has no "update your own row" policy
-- (only staff_memberships_write_owner, owner-scoped), and this needs to
-- flip exactly one column, not open the row up generally. Same pattern as
-- complete_gym_signup (0004_gym_signup.sql).
create or replace function public.clear_must_change_password()
returns void language sql security definer
set search_path = public, pg_temp as $$
  update staff_memberships set must_change_password = false where user_id = auth.uid();
$$;
grant execute on function public.clear_must_change_password() to authenticated;
