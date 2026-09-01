import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export type PlanRow = Database["public"]["Tables"]["membership_plans"]["Row"];
export type SubscriptionRow = Database["public"]["Tables"]["member_subscriptions"]["Row"];

export async function listActivePlans(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  gymId: string,
): Promise<PlanRow[]> {
  const { data, error } = await supabase
    .from("membership_plans")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("gym_id", gymId)
    .eq("status", "active")
    .order("name", { ascending: true });

  if (error) {
    throw new Error(`Failed to load plans: ${error.message}`);
  }

  return data ?? [];
}

export async function listSubscriptionsForMember(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  memberId: string,
): Promise<SubscriptionRow[]> {
  const { data, error } = await supabase
    .from("member_subscriptions")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("member_id", memberId)
    .is("deleted_at", null)
    .order("start_date", { ascending: false });

  if (error) {
    throw new Error(`Failed to load memberships: ${error.message}`);
  }

  return data ?? [];
}
