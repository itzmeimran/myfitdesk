import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/core/db/server-client";
import type { Database } from "@/core/db/database.types";

type Organization = Database["public"]["Tables"]["organizations"]["Row"];
type Branch = Database["public"]["Tables"]["branches"]["Row"];
type StaffMembership = Database["public"]["Tables"]["staff_memberships"]["Row"];

export type SessionContext = {
  userId: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  organization: Organization;
  role: StaffMembership["role"];
  branches: Branch[];
  currentBranch: Branch | null;
};

/**
 * Resolves who is signed in and which organization/branches they can see.
 * Everything here runs through the RLS-scoped server client — a user with
 * no staff_memberships row simply gets empty results, not an error, because
 * that's what the database actually allows them to see.
 *
 * `requestedBranchId` is the `?branch=` search param from the calling page
 * (plan.md §6.4: active scope lives in the URL, not a cookie). It's resolved
 * against the branches this user can actually see — an unknown or omitted id
 * falls back to the first branch, so a stale/forged id can't smuggle in scope
 * the RLS-scoped query above didn't already return.
 *
 * Single-org assumption for now (the demo seeds exactly one). Once a user
 * can belong to multiple organizations, this becomes an org picker plus a
 * scope resolved from the URL rather than "take the first one".
 */
export async function getSessionContext(requestedBranchId?: string): Promise<SessionContext> {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: memberships, error: membershipsError } = await supabase
    .from("staff_memberships")
    .select("*")
    .limit(1);

  if (membershipsError) {
    throw new Error(`Failed to load staff membership: ${membershipsError.message}`);
  }

  const membership = memberships?.[0];
  if (!membership) {
    // Signed in but not part of any gym yet — mid-signup (see /onboarding),
    // an unaccepted invite, or a seed/admin gap. /onboarding/finish sorts
    // out which of those it is and what to show.
    redirect("/onboarding/finish");
  }

  if (membership.must_change_password) {
    // Owner-provisioned login (dashboard/staff/actions.ts, createStaffLogin)
    // still on its temp password — force a real one before anything else.
    redirect("/onboarding/set-password");
  }

  const { data: organization, error: orgError } = await supabase
    .from("organizations")
    .select("*")
    .eq("id", membership.organization_id)
    .single();

  if (orgError || !organization) {
    throw new Error(`Failed to load organization: ${orgError?.message ?? "not found"}`);
  }

  const { data: branches, error: branchesError } = await supabase
    .from("branches")
    .select("*")
    .eq("organization_id", membership.organization_id)
    .order("created_at", { ascending: true });

  if (branchesError) {
    throw new Error(`Failed to load branches: ${branchesError.message}`);
  }

  const currentBranch =
    (requestedBranchId ? branches?.find((b) => b.id === requestedBranchId) : undefined) ??
    branches?.[0] ??
    null;

  return {
    userId: user.id,
    email: user.email ?? null,
    firstName: membership.first_name,
    lastName: membership.last_name,
    organization,
    role: membership.role,
    branches: branches ?? [],
    currentBranch,
  };
}
