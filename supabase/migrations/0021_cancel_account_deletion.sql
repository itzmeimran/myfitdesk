-- requestAccountDeletion (0017) had no way back: the staff/trainer branch
-- immediately signs the caller out, and getSessionContext() re-signs out
-- and redirects to /account-deactivated on every subsequent request for
-- as long as deletion_requested_at is set — there was no path to a
-- "cancel this request" action while still authenticated. Fixed by no
-- longer signing out at request time or at every getSessionContext()
-- check (see the matching code change); /account-deactivated now renders
-- for a still-authenticated user and offers a real cancel action.
--
-- Same reasoning as request_own_staff_deletion (0018) for why this is a
-- narrow SECURITY DEFINER RPC rather than a new RLS policy:
-- staff_memberships has no "update your own row" policy for non-owners.
create or replace function public.clear_own_staff_deletion()
returns void language sql security definer
set search_path = public, pg_temp as $$
  update staff_memberships
  set deletion_requested_at = null
  where user_id = auth.uid();
$$;
grant execute on function public.clear_own_staff_deletion() to authenticated;
