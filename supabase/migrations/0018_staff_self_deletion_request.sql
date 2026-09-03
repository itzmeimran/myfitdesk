-- requestAccountDeletion (src/features/settings/account-actions.ts) has a
-- staff/trainer branch that does a bare
-- `update staff_memberships set deletion_requested_at = ... where user_id = ...`
-- through the RLS-scoped client. staff_memberships (0001) only has two
-- policies — staff_memberships_select and staff_memberships_write_owner
-- (owner-scoped) — plus the invite-accept insert policy (0002). There has
-- never been a policy letting a non-owner update their own row (0012's own
-- comment already says this explicitly for the same table). RLS silently
-- filters the UPDATE to zero matched rows rather than erroring, so a
-- staff/trainer's deletion request has always been a no-op: the action
-- returns { ok: true } and signs them out, but deletion_requested_at is
-- never actually set — the exact bug shape 0011 fixed for
-- staff_invitations' delete policy.
--
-- Fixed the same way 0012 fixed "clear your own must_change_password": a
-- narrow SECURITY DEFINER RPC that flips exactly one column on the
-- caller's own row, rather than a general "update your own row" policy.

create or replace function public.request_own_staff_deletion()
returns void language sql security definer
set search_path = public, pg_temp as $$
  update staff_memberships
  set deletion_requested_at = now()
  where user_id = auth.uid();
$$;
grant execute on function public.request_own_staff_deletion() to authenticated;
