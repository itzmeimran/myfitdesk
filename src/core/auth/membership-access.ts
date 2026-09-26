/**
 * Migration 0089 added `staff_memberships.access_status`. App deployments
 * can briefly get ahead of either Supabase project, though, and a legacy
 * `select("*")` still succeeds without returning that new property. Treat
 * only that absent/null legacy value as active so a schema rollout cannot
 * lock every existing account out. Once the column exists, explicit
 * `invite_pending` and `disabled` values remain fail-closed.
 */
export function hasActiveMembershipAccess(membership: { access_status?: string | null }): boolean {
  return membership.access_status == null || membership.access_status === "active";
}
