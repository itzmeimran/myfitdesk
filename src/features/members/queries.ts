import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export type MemberRow = Database["public"]["Tables"]["members"]["Row"];

export async function listMembers(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
): Promise<MemberRow[]> {
  const { data, error } = await supabase
    .from("members")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    throw new Error(`Failed to load members: ${error.message}`);
  }

  return data ?? [];
}

export async function getMemberById(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  memberId: string,
): Promise<MemberRow | null> {
  const { data, error } = await supabase
    .from("members")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("id", memberId)
    .is("deleted_at", null)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to load member: ${error.message}`);
  }

  return data;
}
