import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

/** One branch-scoped batch. Null indicates the migration is still pending. */
export async function getSubscriptionPaidTotals(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  subscriptionIds: string[],
): Promise<Map<string, number> | null> {
  if (subscriptionIds.length === 0) return new Map();
  const { data, error } = await supabase.rpc("subscription_paid_totals", {
    p_organization_id: organizationId,
    p_branch_id: branchId,
    p_subscription_ids: subscriptionIds,
  });
  if (error?.code === "PGRST202") return null;
  if (error) throw error;
  return new Map((data ?? []).map((row) => [row.subscription_id, Number(row.paid_minor)]));
}

/** Compatibility path while the batch RPC rolls out. Keep concurrent reads bounded. */
export async function getLegacySubscriptionPaidTotals(
  supabase: SupabaseClient<Database>,
  subscriptionIds: string[],
): Promise<Map<string, number>> {
  const totals = new Map<string, number>();
  for (let start = 0; start < subscriptionIds.length; start += 8) {
    await Promise.all(subscriptionIds.slice(start, start + 8).map(async (id) => {
      const { data, error } = await supabase.rpc("subscription_paid_minor", { p_subscription_id: id });
      if (!error && data !== null) totals.set(id, Number(data));
    }));
  }
  return totals;
}
