import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export type PaymentRow = Database["public"]["Tables"]["payments"]["Row"];

export async function listPaymentsForBranch(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
): Promise<PaymentRow[]> {
  const { data, error } = await supabase
    .from("payments")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .order("paid_at", { ascending: false })
    .limit(100);

  if (error) {
    throw new Error(`Failed to load payments: ${error.message}`);
  }

  return data ?? [];
}

export async function listPaymentsForMember(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  memberId: string,
): Promise<PaymentRow[]> {
  const { data, error } = await supabase
    .from("payments")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("member_id", memberId)
    .order("paid_at", { ascending: false });

  if (error) {
    throw new Error(`Failed to load payments: ${error.message}`);
  }

  return data ?? [];
}
