-- Audit findings M-15 (medium) and L-5 (low).
--
-- ─────────────────────────────────────────────────────────────────────────
-- M-15: every member of an organization can read every colleague's row
-- ─────────────────────────────────────────────────────────────────────────
--
-- `staff_memberships_select` (0001) is `organization_id = any
-- (app.current_user_org_ids())` — the whole row, for everyone in the org.
-- When that policy was written the table held only user_id/role/branch_id.
-- It has since grown `email` (0002), `first_name`/`last_name` (0008),
-- `phone_e164` (0010), `username` and `must_change_password` (0012), and
-- `deletion_requested_at` (0017).
--
-- So a trainer's own token, on a plain `select=*` through PostgREST, returns
-- every colleague's personal mobile number, personal email address, their
-- LOGIN USERNAME, and whether they are mid-way through deleting their
-- account. Same row-level-not-column-level problem as M-14, and the app's
-- own care about which columns it selects is again just a convention that
-- PostgREST does not have to follow.
--
-- Narrowed to owner-or-self. That is genuinely all the row is needed for:
--   * getSessionContext reads the caller's OWN row (it has filtered on
--     user_id since P0.2 fixed the privilege-escalation bug there).
--   * the Roles screen's staff list, with emails, is already `isOwner`-gated
--     in dashboard/staff/page.tsx.
--
-- What a non-owner still legitimately needs is names — the trainer picker
-- on Add/Edit member, and resolving `payments.recorded_by` into a
-- "Collected by" line — plus the per-role headcount on the Roles screen,
-- which every role can see. None of that needs contact details, so it is
-- served by a narrow SECURITY DEFINER function instead of by widening the
-- policy back out. Same reasoning as 0041 (M-4) and 0044 (H-8): answer the
-- question the app actually asks, rather than handing out the row it could
-- be answered from.

drop policy if exists staff_memberships_select on public.staff_memberships;
create policy staff_memberships_select on public.staff_memberships for select to authenticated
  using (
    user_id = (select auth.uid())
    or app.is_owner(organization_id)
  );

-- Names, roles and branch scope for one organization the caller belongs to.
-- Deliberately returns NO email, phone, username, must_change_password or
-- deletion_requested_at — those are the columns M-15 is about, and nothing
-- outside the owner-gated Roles list ever displayed them.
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
  -- Definer rights, so the membership check has to be explicit or this
  -- becomes a cross-tenant staff directory.
  if p_org is null or not (p_org = any (app.current_user_org_ids())) then
    raise exception 'org_staff_directory: not a member of that organization'
      using errcode = '42501';
  end if;

  return query
  select s.id, s.user_id, s.first_name, s.last_name, s.role, s.branch_id
  from public.staff_memberships s
  where s.organization_id = p_org
  order by s.created_at;
end;
$$;

-- Both revokes, per the lesson recorded in 0038/0040.
revoke execute on function public.org_staff_directory(uuid) from public, anon;
grant execute on function public.org_staff_directory(uuid) to authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────
-- L-5: SECURITY DEFINER functions still executable by `anon`
-- ─────────────────────────────────────────────────────────────────────────
--
-- Four functions were granted to `authenticated` and left otherwise alone,
-- which does NOT keep `anon` out — this is exactly the trap 0038 and 0040
-- were written to correct. EXECUTE is granted to PUBLIC by default, AND
-- Supabase's default privileges add an explicit `anon` grant, so a function
-- is only closed once BOTH revokes have run.
--
-- `complete_gym_signup` had `revoke all ... from public` but never from
-- anon, so the explicit role grant survived it. It is SECURITY DEFINER and
-- creates an organization, gym, branch and owner membership.
--
-- Each of these does check auth.uid() internally, so an anon call should
-- fail on its own guard rather than do damage — but "reachable and then
-- refused" is a weaker position than "not reachable", and an unauthenticated
-- caller should not be able to reach a definer function at all.
--
-- Confirm afterwards with, for each:
--   select has_function_privilege('anon', 'public.<fn>(<args>)', 'execute');  -- expect false

revoke execute on function public.complete_gym_signup(text, citext, text, text, text, text, text) from public, anon;
grant execute on function public.complete_gym_signup(text, citext, text, text, text, text, text) to authenticated;

revoke execute on function public.clear_must_change_password() from public, anon;
grant execute on function public.clear_must_change_password() to authenticated;

revoke execute on function public.clear_own_staff_deletion() from public, anon;
grant execute on function public.clear_own_staff_deletion() to authenticated;

revoke execute on function public.request_own_staff_deletion() from public, anon;
grant execute on function public.request_own_staff_deletion() to authenticated;

-- Not SECURITY DEFINER (it runs as the caller, so RLS already returns
-- nothing to anon) but granted the same way and flagged by the same linter
-- rule — closed here rather than left as the one exception.
revoke execute on function public.unread_notification_count(uuid) from public, anon;
grant execute on function public.unread_notification_count(uuid) to authenticated, service_role;
