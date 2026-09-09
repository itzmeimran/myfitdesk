import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import type { SessionContext } from "@/core/auth/get-session-context";

export type PlanLimitResource = "branches" | "members" | "staff";

/** Singular and plural, because the Starter tier's branch cap is exactly 1 —
 * so the unpluralised form ("allows up to 1 branches") is what every Starter
 * customer sees on the upgrade prompt, not a rare edge case. */
const RESOURCE_LABEL: Record<PlanLimitResource, { one: string; many: string }> = {
  branches: { one: "branch", many: "branches" },
  members: { one: "member", many: "members" },
  staff: { one: "staff or trainer login", many: "staff and trainer logins" },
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
    const label = limit === 1 ? RESOURCE_LABEL[resource].one : RESOURCE_LABEL[resource].many;
    return `Your package allows up to ${limit} ${label}. Upgrade under Subscription to add more.`;
  }
  return null;
}

/**
 * How many of `resource` this organization is using.
 *
 * Counted through `plan_resource_count` (migration 0044), a SECURITY
 * DEFINER function, because three of the four counted tables are scoped
 * more narrowly than the organization the cap is expressed in:
 * `members_select` and `branches_select` are branch-scoped, and
 * `staff_invitations_select_org` is owner-only. Counting through the
 * caller's own client therefore compared a *branch* count against an
 * *organization* limit — measured on the live project as 36 against a real
 * 54, i.e. 18 members past a paid cap for anyone signed in as branch-scoped
 * staff (audit finding H-8).
 *
 * If the RPC is unavailable — the migration not applied on this deployment
 * yet, or a transient failure — this falls back to the old client-side
 * count. That is deliberately fail-open-ish: it is exactly the behaviour
 * that shipped before, so a deployment without 0044 is no worse off, while
 * failing closed would refuse to add a member at every gym the moment the
 * function was missing.
 */
async function countResource(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  resource: PlanLimitResource,
): Promise<number> {
  const { data, error } = await supabase.rpc("plan_resource_count", {
    p_org: organizationId,
    p_resource: resource,
  });
  if (!error && typeof data === "number") return data;
  if (error) {
    console.error(`plan_resource_count(${resource}) failed, falling back to a scoped count:`, error.message);
  }
  return countResourceThroughCallerScope(supabase, organizationId, resource);
}

async function countResourceThroughCallerScope(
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
