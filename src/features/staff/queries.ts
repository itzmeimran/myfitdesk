import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export type StaffMembershipRow = Database["public"]["Tables"]["staff_memberships"]["Row"];
export type StaffInvitationRow = Database["public"]["Tables"]["staff_invitations"]["Row"];

export async function listStaffMemberships(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<StaffMembershipRow[]> {
  const { data, error } = await supabase
    .from("staff_memberships")
    .select("*")
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: true });

  if (error) {
    throw new Error(`Failed to load staff: ${error.message}`);
  }

  return data ?? [];
}

export async function listPendingInvitations(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<StaffInvitationRow[]> {
  const { data, error } = await supabase
    .from("staff_invitations")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("status", "pending")
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(`Failed to load invitations: ${error.message}`);
  }

  return data ?? [];
}
