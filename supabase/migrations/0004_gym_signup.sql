-- Self-service signup (plan.md §18.4: "/signup → creates Org + Gym + Branch
-- in one transaction"). A brand-new user has no staff_memberships row, so
-- none of the existing RLS policies let them create anything — this is
-- exactly the "signup RPC" carve-out plan.md and the service-client comment
-- in eslint.config.mjs already name. Implemented as a SECURITY DEFINER
-- Postgres function rather than a service-role call from Next.js: it runs
-- as one real transaction (all four inserts commit or none do), and the
-- privilege bypass is scoped to this one narrow operation instead of handing
-- the whole service-role key to application code.

create or replace function public.complete_gym_signup(
  p_org_name text,
  p_org_slug citext,
  p_gym_name text,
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

  insert into staff_memberships (organization_id, user_id, branch_id, role, email)
  values (v_org_id, v_user_id, null, 'owner', v_email);

  return v_org_id;
end;
$$;

revoke all on function public.complete_gym_signup(text, citext, text, text) from public;
grant execute on function public.complete_gym_signup(text, citext, text, text) to authenticated;
