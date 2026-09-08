import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export type StaffMembershipRow = Database["public"]["Tables"]["staff_memberships"]["Row"];
export type StaffInvitationRow = Database["public"]["Tables"]["staff_invitations"]["Row"];

/** Names, roles and branch scope for everyone in the organization — and
 * deliberately nothing else.
 *
 * Since migration 0052 `staff_memberships_select` is owner-or-self, because
 * the row carries every colleague's personal mobile, personal email and
 * login username (audit M-15). The things a non-owner still legitimately
 * needs from it are names: the trainer picker on Add/Edit member, the
 * "Collected by" line on a receipt, and the per-role headcount on the Roles
 * screen. Those come from here.
 *
 * Use this by default. Reach for `listStaffMemberships` only where the
 * caller is already owner-gated and genuinely needs contact details. */
export type StaffDirectoryEntry = {
  id: string;
  user_id: string;
  first_name: string | null;
  last_name: string | null;
  role: string;
  branch_id: string | null;
};

export async function listStaffDirectory(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<StaffDirectoryEntry[]> {
  const { data, error } = await supabase.rpc("org_staff_directory", { p_org: organizationId });

  if (error) {
    // A directory that cannot be read must not take a page down with it —
    // the worst case is a receipt showing no "Collected by" name and an
    // empty trainer picker, which is what the callers already render when
    // a name is missing.
    console.error(`Failed to load the staff directory: ${error.message}`);
    return [];
  }

  return (data ?? []) as StaffDirectoryEntry[];
}

/** The full row, contact details included. Owner-gated by RLS since 0052:
 * a non-owner gets only their own row back, so every caller must either be
 * owner-only or tolerate that. Today the only caller is the Roles screen's
 * staff list, which is already `isOwner`-gated in the page itself. */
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
