import "server-only";
import { cookies } from "next/headers";
import { currentBearerToken, currentBearerWorkspace } from "@/core/auth/bearer-session";
import { hasActiveMembershipAccess } from "@/core/auth/membership-access";
import { createClient } from "@/core/db/server-client";

/** Match the workspace that sent the caller here, including shared identities.
 * getSessionContext cannot be used because it redirects back to this page. */
export async function getRecoveryMembership(supabase: Awaited<ReturnType<typeof createClient>>, userId: string) {
  const { data, error } = await supabase.from("staff_memberships")
    .select("organization_id,role,deletion_requested_at,access_status")
    .eq("user_id", userId);
  if (error || !data) return null;
  const memberships = data.filter(hasActiveMembershipAccess);
  const selected = currentBearerToken()
    ? currentBearerWorkspace()
    : (await cookies()).get("myfitdesk-workspace")?.value;
  return selected
    ? memberships.find(membership => membership.organization_id === selected) ?? null
    : memberships.length === 1 ? memberships[0] : null;
}
