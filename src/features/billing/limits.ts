import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import type { SessionContext } from "@/core/auth/get-session-context";

export type PlanLimitResource = "branches" | "members" | "staff";

const RESOURCE_LABEL: Record<PlanLimitResource, string> = {
  branches: "branches",
  members: "members",
  staff: "staff and trainer logins",
};

/**
 * Enforces the org's active package cap for one resource — the genuine,
 * code-checked difference between MyFitDesk's Starter/Growth/Pro packages
 * (platform_packages.max_branches/max_members/max_staff, migration 0028,
 * seeded with real numbers in migration 0031). Those columns existed since
 * 0028 but nothing ever read them outside the billing page's own display —
 * this is what makes a higher tier's higher cap a real reason to upgrade
 * rather than a number on a pricing card that has no effect.
 *
 * `ctx.billing.limits` is null/null/null (unlimited) for a gym on no
 * package yet — trialing, or a grandfathered pre-billing org — so caps
 * only start applying once an owner has actually chosen a package,
 * matching how canWrite itself only starts restricting after the trial
 * ends. Returns an error string when the resource is at (or over) its
 * cap; null when the write may proceed.
 */
export async function planLimitError(
  supabase: SupabaseClient<Database>,
  ctx: SessionContext,
  resource: PlanLimitResource,
): Promise<string | null> {
  const limit =
    resource === "branches"
      ? ctx.billing.limits.maxBranches
      : resource === "members"
        ? ctx.billing.limits.maxMembers
        : ctx.billing.limits.maxStaff;
  if (limit === null) return null;

  const count = await countResource(supabase, ctx.organization.id, resource);
  if (count >= limit) {
    return `Your package allows up to ${limit} ${RESOURCE_LABEL[resource]}. Upgrade under Subscription to add more.`;
  }
  return null;
}

async function countResource(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  resource: PlanLimitResource,
): Promise<number> {
  if (resource === "branches") {
    const { count } = await supabase
      .from("branches")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("status", "active");
    return count ?? 0;
  }

  if (resource === "members") {
    const { count } = await supabase
      .from("members")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .is("deleted_at", null);
    return count ?? 0;
  }

  // Staff cap covers accepted, non-owner memberships plus pending
  // invitations — otherwise an owner at the cap could sidestep it by
  // leaving invitations pending forever without ever "using" a seat.
  const [{ count: accepted }, { count: pending }] = await Promise.all([
    supabase
      .from("staff_memberships")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .neq("role", "owner"),
    supabase
      .from("staff_invitations")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("status", "pending"),
  ]);
  return (accepted ?? 0) + (pending ?? 0);
}
