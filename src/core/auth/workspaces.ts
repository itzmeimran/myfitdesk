import "server-only";
import { createClient } from "@/core/db/server-client";
import { isMissingColumnError } from "@/core/db/missing-table";
export type WorkspaceMembership = { organization_id: string; role: "owner" | "staff" | "trainer"; organization: { name: string } | null };
/** Shared RLS-scoped workspace list, including the existing rolling-deploy fallback. */
export async function listWorkspaces(userId: string): Promise<WorkspaceMembership[]> {
  const supabase = await createClient();
  let result = await supabase
    .from("staff_memberships")
    .select("organization_id, role, organization:organizations(name)")
    .eq("user_id", userId)
    .eq("access_status", "active")
    .order("created_at");

  // During a rolling deploy the app can be ahead of migration 0089. Retry
  // without the new filter only when PostgREST confirms that the column is
  // absent; every other query error remains visible, and a migrated schema
  // still excludes disabled memberships in the database.
  if (isMissingColumnError(result.error)) {
    result = await supabase
      .from("staff_memberships")
      .select("organization_id, role, organization:organizations(name)")
      .eq("user_id", userId)
      .order("created_at");
  }
  if (result.error) throw new Error(`Failed to load workspaces: ${result.error.message}`);

  return (result.data ?? []) as unknown as WorkspaceMembership[];
}
