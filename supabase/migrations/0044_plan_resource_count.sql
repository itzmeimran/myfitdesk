-- Audit finding H-8 (high): the package member/branch/staff caps are
-- enforced against a count taken through the *caller's* RLS client, and
-- three of the four counted tables are narrower than the organization the
-- limit is expressed in:
--
--   * members_select  — organization AND branch (0001)
--   * branches_select — organization AND branch (0001)
--   * staff_invitations_select_org — owner only (0002)
--
-- So a branch-scoped staff member counts only their own branch's members
-- and compares that against an ORGANIZATION-wide cap. Measured on the live
-- project: an owner session counts 54 members where a staff session counts
-- 36, which is 18 free members past a paid cap — direct SaaS revenue
-- leakage, and it grows with every branch a gym adds.
--
-- The count therefore has to be taken with the organization's own
-- authority, not the caller's. This is a SECURITY DEFINER counting
-- function rather than a widened policy for the same reason 0041 answered
-- M-4 with a boolean: widening members_select to org scope would undo the
-- branch isolation the whole app is built on, to fix a billing count.
--
-- It returns a single integer for one resource in ONE organization, and
-- only for an organization the caller actually belongs to — so it cannot
-- be used to size up another tenant, and it discloses nothing about who
-- those members are.

create or replace function public.plan_resource_count(
  p_org uuid,
  p_resource text
)
returns integer
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  -- The caller may only count their own organization. Without this the
  -- definer rights would make this a cross-tenant size oracle.
  if p_org is null or not (p_org = any (app.current_user_org_ids())) then
    raise exception 'plan_resource_count: not a member of that organization'
      using errcode = '42501';
  end if;

  if p_resource = 'members' then
    select count(*)::integer into v_count
    from public.members m
    where m.organization_id = p_org
      and m.deleted_at is null;

  elsif p_resource = 'branches' then
    select count(*)::integer into v_count
    from public.branches b
    where b.organization_id = p_org
      and b.status = 'active';

  elsif p_resource = 'staff' then
    -- Accepted non-owner memberships plus still-pending invitations —
    -- otherwise an owner at the cap could sidestep it by leaving
    -- invitations pending forever without ever "using" a seat. Mirrors
    -- countResource() in src/features/billing/limits.ts exactly; the two
    -- must agree or the cap moves depending on who is signed in, which is
    -- the bug this migration exists to remove.
    select
      (
        select count(*)
        from public.staff_memberships s
        where s.organization_id = p_org
          and s.role <> 'owner'
      )
      +
      (
        select count(*)
        from public.staff_invitations i
        where i.organization_id = p_org
          and i.status = 'pending'
      )
    into v_count;

  else
    raise exception 'plan_resource_count: unknown resource %', p_resource
      using errcode = '22023';
  end if;

  return coalesce(v_count, 0);
end;
$$;

-- Both revokes, per the lesson recorded in 0038/0040: EXECUTE is granted to
-- PUBLIC by default AND Supabase's default privileges add explicit role
-- grants, so revoking only one of the two silently leaves the function
-- open. Verify with has_function_privilege() after applying.
revoke execute on function public.plan_resource_count(uuid, text) from public, anon;
grant execute on function public.plan_resource_count(uuid, text) to authenticated, service_role;
