-- staff_memberships had no name field at all — only `email` (added in
-- migration 0002), because there was nowhere to type one in: self-service
-- signup only asked for a gym name, and invite-accept only asked for a
-- password. dashboard/page.tsx's Overview greeting has carried an explicit
-- comment about this ("No name field exists on staff_memberships ... derive
-- a display name from the email's local part rather than fabricate one")
-- since the pass that added it. This closes that gap at the source instead
-- of continuing to paper over it downstream.
alter table staff_memberships
  add column first_name text,
  add column last_name text;

-- complete_gym_signup (0004) needs new required parameters — a changed
-- signature creates a new overload rather than replacing the old one, so
-- the old 4-arg version has to be dropped explicitly first.
drop function if exists public.complete_gym_signup(text, citext, text, text);

create or replace function public.complete_gym_signup(
  p_org_name text,
  p_org_slug citext,
  p_gym_name text,
  p_first_name text,
  p_last_name text,
  p_branch_name text default 'Main Branch'
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid;
  v_gym_id uuid;
  v_user_id uuid := auth.uid();
  v_email text;
begin
  if v_user_id is null then
    raise exception 'You must be signed in to finish setting up a gym.';
  end if;

  -- Single-org assumption for now (see get-session-context.ts) — this RPC is
  -- for a *fresh* account only, not a way for an existing member to spawn a
  -- second org for themselves.
  if exists (select 1 from staff_memberships where user_id = v_user_id) then
    raise exception 'This account already belongs to an organization.';
  end if;

  select email into v_email from auth.users where id = v_user_id;

  insert into organizations (slug, name) values (p_org_slug, p_org_name)
  returning id into v_org_id;

  insert into gyms (organization_id, slug, name) values (v_org_id, 'main', p_gym_name)
  returning id into v_gym_id;

  insert into branches (organization_id, gym_id, name) values (v_org_id, v_gym_id, p_branch_name);

  insert into staff_memberships (organization_id, user_id, branch_id, role, email, first_name, last_name)
  values (v_org_id, v_user_id, null, 'owner', v_email, p_first_name, p_last_name);

  return v_org_id;
end;
$$;

revoke all on function public.complete_gym_signup(text, citext, text, text, text, text) from public;
grant execute on function public.complete_gym_signup(text, citext, text, text, text, text) to authenticated;
