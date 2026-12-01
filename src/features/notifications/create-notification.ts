import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingTableError } from "@/core/db/missing-table";

/**
 * **Adding a type that carries a money amount? Two other places need it.**
 * `payment_received`/`payment_refunded`/`payment_edited`/`payment_voided` put
 * the formatted amount in `description`, so they are withheld from viewers who may not read the
 * payment itself — by `notifications_select` (migration 0071) and by
 * `PAYMENT_NOTIFICATION_TYPES` in features/notifications/visibility.ts. A new
 * money-bearing type added here and nowhere else silently reopens that leak
 * on three surfaces: the notifications page, Overview's feed, and the live
 * toast. (A price a non-owner can already read elsewhere — a membership
 * price, say — does not need this; see visibility.ts for that distinction.)
 */
export type NotificationType =
  | "k90_network_deferred"
  | "k90_network_confirmed"
  | "member_added"
  | "plan_changed"
  | "payment_received"
  | "payment_refunded"
  | "payment_edited"
  | "payment_voided"
  | "branch_added"
  | "member_transferred"
  | "csv_import_completed";

export type NewNotification = {
  organizationId: string;
  branchId?: string | null;
  type: NotificationType;
  title: string;
  description?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  /** The user this notification is attributed to. **Required** — since
   * migration 0045 the insert policy checks `created_by = auth.uid()`, so
   * a row attributed to anyone else is refused rather than silently
   * misattributed. Pass null only from a service-client caller with no
   * signed-in user (the payments webhook), which bypasses RLS. */
  createdBy: string | null;
};

/**
 * Inserts one notification row. A plain function (not a Server Action) so
 * every mutation site — createMember, sellMembershipCore, recordPaymentCore,
 * confirmPayment, createBranch, bulkImportMembers — can call it inline
 * without an extra network hop. Deliberately called only from the specific
 * events CLAUDE.md's own list names, not wired as a generic audit-log
 * trigger on every table write.
 *
 * Failures here are logged, not thrown — a notification is UX sugar, not a
 * step the mutation itself should ever fail over.
 */
export async function createNotification(
  supabase: SupabaseClient<Database>,
  input: NewNotification,
): Promise<void> {
  const { error } = await supabase.from("notifications").insert({
    organization_id: input.organizationId,
    branch_id: input.branchId ?? null,
    type: input.type,
    title: input.title,
    description: input.description ?? null,
    entity_type: input.entityType ?? null,
    entity_id: input.entityId ?? null,
    created_by: input.createdBy,
  });

  if (error) {
    // migration 0016 may not be applied yet — degrade silently, same
    // "don't crash the mutation over a missing optional table" pattern as
    // the Settings-page fallback.
    if (!isMissingTableError(error)) {
      console.error("createNotification failed:", error.message);
    }
  }
}
