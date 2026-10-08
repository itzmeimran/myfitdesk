import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { listStaffDirectory } from "@/features/staff/queries";

/**
 * Who a renewal should keep as the member's trainer.
 *
 * `member_subscriptions.trainer_id` is chosen once, on the Add-member form.
 * Every later term (a renewal, a UPI renewal that lands on confirmation, a
 * plan change) is a NEW row, and none of those paths ever had a trainer to
 * pass — so the assignment vanished the first time a member renewed. This
 * resolves it from the member's own history instead, so the callers don't
 * each have to be handed a value they have no way to know.
 *
 * - Scoped to the SAME group: a Zumba coach is not the Main Gym trainer, and
 *   a member can hold concurrent terms in several groups (migration 0067).
 * - The most recent term that HAS a trainer wins, not simply the latest term.
 *   Terms already renewed before this existed have a null trainer, and
 *   looking past them recovers the assignment instead of baking the loss in.
 * - Re-validated against today's staff directory: the id must still be a
 *   trainer, at the member's branch. `trainer_id` is a plain FK that only
 *   goes null on delete, so a trainer who was re-roled or moved to another
 *   branch is still referenced — carrying that forward would hand the member
 *   someone who no longer coaches them.
 *
 * Never throws and never blocks a sale: any failure resolves to `null`, which
 * is exactly what a renewal produced before this existed.
 */
export async function resolveCarriedOverTrainerId(
  supabase: SupabaseClient<Database>,
  input: { organizationId: string; memberId: string; groupId: string; branchId: string },
): Promise<string | null> {
  const { data, error } = await supabase
    .from("member_subscriptions")
    .select("trainer_id")
    .eq("organization_id", input.organizationId)
    .eq("member_id", input.memberId)
    .eq("group_id", input.groupId)
    .not("trainer_id", "is", null)
    .is("deleted_at", null)
    .order("end_date", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data?.trainer_id) return null;

  const directory = await listStaffDirectory(supabase, input.organizationId);
  const trainer = directory.find((s) => s.id === data.trainer_id);
  if (!trainer || trainer.role !== "trainer" || trainer.branch_id !== input.branchId) return null;

  return trainer.id;
}
