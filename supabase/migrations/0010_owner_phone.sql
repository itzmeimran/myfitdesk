-- Signup captures first/last name (0008) but never a phone number, even
-- though members and the demo seed both treat phone as core contact info.
-- Adds the column and threads it through complete_gym_signup and the
-- "confirm your details" finish-signup step, the same way first/last name
-- already flow through both.

alter table staff_memberships
  add column phone_e164 text;

-- Adding a parameter changes the signature, so CREATE OR REPLACE would
-- create a second overload instead of replacing this one — drop it
-- explicitly first, same as 0008 did for the 4-arg version before it.
drop function if exists public.complete_gym_signup(text, citext, text, text, text, text);

create function public.complete_gym_signup(
  p_org_name text,
  p_org_slug citext,
  p_gym_name text,
  p_first_name text,
  p_last_name text,
  p_branch_name text default 'Main Branch',
  p_owner_phone text default null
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

  insert into staff_memberships (organization_id, user_id, branch_id, role, email, first_name, last_name, phone_e164)
  values (v_org_id, v_user_id, null, 'owner', v_email, p_first_name, p_last_name, p_owner_phone);

  return v_org_id;
end;
$$;

revoke all on function public.complete_gym_signup(text, citext, text, text, text, text, text) from public;
grant execute on function public.complete_gym_signup(text, citext, text, text, text, text, text) to authenticated;
