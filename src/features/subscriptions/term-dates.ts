import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionContext } from "@/core/auth/get-session-context";
import type { Database } from "@/core/db/database.types";
import { billingWriteError } from "@/core/auth/billing-guard";
import { LIVE_TERM_STATUSES, daysBetweenIso } from "@/core/membership/status";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { RANGE } from "@/core/validation/limits";
import { createNotification } from "@/features/notifications/create-notification";
import { isOpenTerm, loadTermFunding } from "@/features/subscriptions/term-funding";

export type ChangeTermDatesInput = {
  subscriptionId: string;
  /** ISO `YYYY-MM-DD`, inclusive. */
  startDate: string;
  /** ISO `YYYY-MM-DD`, inclusive — the last day the member is covered. */
  endDate: string;
  /** Why the period is being changed; kept in the notification and the audit trail. */
  reason: string;
};

export type ChangeTermDatesResult = { error: string | null; changed: boolean };

function isRealDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso;
}

/**
 * Moves one membership period's first and last day.
 *
 * The price, what has been paid and the member's other periods are untouched:
 * this fixes *when* the member is covered, not what they owe. Owner-only,
 * because it decides who may walk through the door.
 *
 * Only a running or frozen period can be moved. A cancelled or ended one is
 * history. The database's `no_overlapping_terms` constraint is what stops the
 * new dates colliding with another live period the member holds in the same
 * group, so a collision comes back as a message, never as two overlapping
 * memberships.
 *
 * `sync_expiry_subscription` (a trigger on these columns) re-keys the expiry
 * reminders to the new end date, and the audit trigger records the before/after
 * dates; the reason goes in the notification so the owner can see why.
 */
export async function changeTermDatesCore(
  supabase: SupabaseClient<Database>,
  ctx: SessionContext,
  input: ChangeTermDatesInput,
): Promise<ChangeTermDatesResult> {
  const fail = (error: string): ChangeTermDatesResult => ({ error, changed: false });

  if (ctx.role !== "owner") return fail("Only an owner can change a membership period.");
  const billingError = billingWriteError(ctx);
  if (billingError) return fail(billingError);

  const reason = input.reason.trim();
  if (reason.length < 3) return fail("Explain why this membership period is being changed.");
  if (!isRealDate(input.startDate) || !isRealDate(input.endDate)) return fail("Enter a valid start and end date.");
  if (input.endDate < input.startDate) return fail("The end date can't be before the start date.");
  const days = daysBetweenIso(input.startDate, input.endDate) + 1;
  if (days < RANGE.durationDays.min || days > RANGE.durationDays.max) {
    return fail(`A membership period can run for ${RANGE.durationDays.min} to ${RANGE.durationDays.max} days.`);
  }

  const funding = await loadTermFunding(supabase, ctx.organization.id, input.subscriptionId);
  if (!funding) return fail("Membership period not found.");
  const term = funding.term;
  if (!isOpenTerm(term.status)) return fail("This membership period is already cancelled or ended, so its dates can't be changed.");
  if (term.startDate === input.startDate && term.endDate === input.endDate) return { error: null, changed: false };

  const { data, error } = await supabase
    .from("member_subscriptions")
    .update({ start_date: input.startDate, end_date: input.endDate })
    .eq("organization_id", ctx.organization.id)
    .eq("id", input.subscriptionId)
    .is("deleted_at", null)
    .in("status", [...LIVE_TERM_STATUSES])
    .select("id")
    .maybeSingle();

  if (error) {
    // 23P01 = exclusion_violation: another live period in the same group covers some of these days.
    if (error.code === "23P01") {
      return fail("These dates overlap another membership period this member holds in the same group. Pick dates that don't.");
    }
    return fail(`Couldn't change this membership period: ${error.message}`);
  }
  if (!data) return fail("This membership period couldn't be changed. It may have just been cancelled — reload and check.");

  await createNotification(supabase, {
    organizationId: ctx.organization.id,
    branchId: term.branchId,
    type: "plan_changed",
    title: "Membership period changed",
    description: `${term.planName}: ${formatIsoDateForDisplay(term.startDate)} – ${formatIsoDateForDisplay(term.endDate)} → ${formatIsoDateForDisplay(input.startDate)} – ${formatIsoDateForDisplay(input.endDate)} — ${reason.replace(/\s+/g, " ").slice(0, 140)}`,
    entityType: "member_subscription",
    entityId: input.subscriptionId,
    createdBy: ctx.userId,
  });

  return { error: null, changed: true };
}
