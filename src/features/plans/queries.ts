import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export type PlanRow = Database["public"]["Tables"]["membership_plans"]["Row"];

export async function listPlans(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  gymId: string,
): Promise<PlanRow[]> {
  const { data, error } = await supabase
    .from("membership_plans")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("gym_id", gymId)
    .order("status", { ascending: true })
    .order("name", { ascending: true });

  if (error) {
    throw new Error(`Failed to load plans: ${error.message}`);
  }

  return data ?? [];
}
