"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { assertBillingWriteAccess, billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { sellMembershipCore, type SupersededTerm } from "@/features/subscriptions/sell-membership-core";
import { addDaysToIsoDate } from "@/core/dates/add-days";
import { daysBetweenIso, todayIsoInTimeZone } from "@/core/membership/status";
import { MAX, RANGE, lineField, moneyInputField } from "@/core/validation/limits";
import { cancelBlocker, cancelOpenTerm, loadTermFunding } from "@/features/subscriptions/term-funding";
import { changeTermDatesCore } from "@/features/subscriptions/term-dates";

const sellMembershipSchema = z
  .object({
    memberId: z.string().uuid(),
    planId: z.string().uuid().optional().or(z.literal("")),
    startDate: z.string().trim().min(1, "Pick a start date.").max(32, "Pick a valid start date."),
    priceRupees: moneyInputField("Enter the price the member is paying."),
    // .nullish() not .optional(): these inputs are conditionally rendered
    // (only one of plan-vs-custom shows at a time), so FormData.get() returns
    // null for the hidden one, not undefined — .optional() rejects null.
    priceOverrideReason: lineField(MAX.note).nullish(),
    planName: lineField(MAX.label).nullish(),
    durationDays: z.string().nullish(),
  })
  .superRefine((val, ctx) => {
    if (!val.planId) {
      if (!val.planName?.trim()) {
        ctx.addIssue({ code: "custom", path: ["planName"], message: "Name this membership." });
      }
      const days = Number(val.durationDays);
      if (
        !val.durationDays ||
        !Number.isInteger(days) ||
        days < RANGE.durationDays.min ||
        days > RANGE.durationDays.max
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["durationDays"],
          message: "Enter how many days this membership runs for.",
        });
      }
    }
  });

export type SellMembershipState = {
  error: string | null;
  subscriptionId?: string;
  endDate?: string;
  /** Set when the sale would cancel one or more existing terms and the user
   * hasn't acknowledged that yet. Nothing has been written; the form shows
   * these and re-submits with confirmSupersede. */
  needsConfirmation?: SupersededTerm[];
};

export async function sellMembership(
  _prev: SellMembershipState,
  formData: FormData,
): Promise<SellMembershipState> {
  const parsed = sellMembershipSchema.safeParse({
    memberId: formData.get("memberId"),
    planId: formData.get("planId"),
    startDate: formData.get("startDate"),
    priceRupees: formData.get("priceRupees"),
    priceOverrideReason: formData.get("priceOverrideReason"),
    planName: formData.get("planName"),
    durationDays: formData.get("durationDays"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  const supabase = await createClient();

  const result = await sellMembershipCore(supabase, ctx, {
    memberId: parsed.data.memberId,
    planId: parsed.data.planId || null,
    startDate: parsed.data.startDate,
    priceRupees: parsed.data.priceRupees,
    priceOverrideReason: parsed.data.priceOverrideReason ?? null,
    planName: parsed.data.planName ?? null,
    durationDays: parsed.data.durationDays ?? null,
    trainerId: null,
    // Set only on the second pass, once the form has shown the user exactly
    // which terms will be cancelled. FormData.get() returns null when the
    // hidden input isn't rendered, so compare against the literal.
    confirmSupersede: formData.get("confirmSupersede") === "1",
  });

  if (result.error) {
    return { error: result.error };
  }

  if (result.needsConfirmation) {
    // Nothing was written. Hand the terms back so the form can ask.
    return { error: null, needsConfirmation: result.needsConfirmation };
  }

  revalidatePath(`/dashboard/members/${parsed.data.memberId}`);
  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard");

  return { error: null, subscriptionId: result.subscriptionId, endDate: result.endDate };
}

const subscriptionIdSchema = z.object({ subscriptionId: z.string().uuid() });

/**
 * Pauses an active membership's countdown. See core/membership/status.ts's
 * deriveMembershipStatus for how "frozen" is displayed (as "Frozen",
 * unconditionally — never Expiring/Expired while paused) and
 * unfreezeSubscription below for how the paused days are given back.
 */
export async function freezeSubscription(formData: FormData): Promise<void> {
  const parsed = subscriptionIdSchema.parse({ subscriptionId: formData.get("subscriptionId") });
  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  // Mirrors the subscriptions_update RLS policy (app.is_owner_or_staff) —
  // trainers have read-only access to subscriptions, same gate as
  // sellMembership/recordPayment elsewhere in this app.
  if (ctx.role === "trainer") {
    throw new Error("Only an owner or staff member can freeze a membership.");
  }

  const supabase = await createClient();
  // The gym's own date, not the server's UTC one (audit M-7). frozen_at is
  // subtracted from "today" on unfreeze to give paused days back, so a UTC
  // date here shifts the credit by a day for every Asia/Kolkata gym between
  // midnight and 05:30 — the same bug class P0.1 removed from the tiles and
  // M-11 removed from the reminders cron.
  const freezeToday = todayIsoInTimeZone(
    ctx.currentBranch?.timezone ?? ctx.organization.default_timezone,
  );
  const { error } = await supabase
    .from("member_subscriptions")
    .update({ status: "frozen", frozen_at: freezeToday })
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.subscriptionId)
    .eq("status", "active");

  if (error) {
    throw new Error(`Couldn't freeze this membership: ${error.message}`);
  }

  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard");
}

/**
 * Resumes a frozen membership — shifts end_date forward by exactly the
 * number of days it was frozen, so the member gets back every paused day
 * rather than losing it off their term. Guarded by the same
 * .eq("status", "frozen") pattern confirmPayment/cancelPendingPayment use
 * elsewhere, so a double-submit can't shift end_date twice.
 */
export async function unfreezeSubscription(formData: FormData): Promise<void> {
  const parsed = subscriptionIdSchema.parse({ subscriptionId: formData.get("subscriptionId") });
  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  if (ctx.role === "trainer") {
    throw new Error("Only an owner or staff member can unfreeze a membership.");
  }

  const supabase = await createClient();
  const { data: sub, error: loadError } = await supabase
    .from("member_subscriptions")
    .select("end_date, frozen_at, status")
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.subscriptionId)
    .maybeSingle();

  if (loadError || !sub) {
    throw new Error("Couldn't find this membership.");
  }
  if (sub.status !== "frozen") {
    // Already resolved by an earlier submit or another tab — no-op, same
    // reasoning as confirmPayment's re-entry guard.
    return;
  }

  // Same timezone as the freeze above wrote, so the two cannot disagree
  // about how many days were actually paused.
  const unfreezeToday = todayIsoInTimeZone(
    ctx.currentBranch?.timezone ?? ctx.organization.default_timezone,
  );
  const daysFrozen = sub.frozen_at ? Math.max(0, daysBetweenIso(sub.frozen_at, unfreezeToday)) : 0;
  const newEndDate = addDaysToIsoDate(sub.end_date, daysFrozen);

  const { error } = await supabase
    .from("member_subscriptions")
    .update({ status: "active", frozen_at: null, end_date: newEndDate })
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.subscriptionId)
    .eq("status", "frozen");

  if (error) {
    if (error.code === "23P01") {
      throw new Error("Extending this membership would overlap another active term for this member.");
    }
    throw new Error(`Couldn't unfreeze this membership: ${error.message}`);
  }

  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard");
}

/**
 * Cancels one membership period that nothing has paid for — the way to undo
 * a period sold by mistake (an accidental renewal, a duplicate sale) without
 * touching the database by hand.
 *
 * Owner-only. A period with succeeded money on it, or a payment still waiting
 * for confirmation, is refused: that money has to be voided or refunded first
 * so revenue and membership never contradict each other. The row is kept as
 * `cancelled`, never deleted, so the audit trail and history stay intact.
 */
/**
 * Moves a running or frozen membership period's first and last day (owner-only).
 * The web's Edit payment form changes dates through `editRecordedPayment`, in the
 * same save as the correction; this is the same rule for a caller that has no
 * payment in hand (the mobile registry). See `changeTermDatesCore`.
 */
export async function changeMembershipTermDates(
  subscriptionId: string,
  startDate: string,
  endDate: string,
  reason: string,
): Promise<{ error: string | null }> {
  const parsed = z.string().uuid().safeParse(subscriptionId);
  if (!parsed.success) return { error: "Membership period not found." };

  const ctx = await getSessionContext();
  const supabase = await createClient();
  const result = await changeTermDatesCore(supabase, ctx, {
    subscriptionId: parsed.data,
    startDate: String(startDate ?? "").trim(),
    endDate: String(endDate ?? "").trim(),
    reason: String(reason ?? ""),
  });
  if (result.error) return { error: result.error };

  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard/payments");
  revalidatePath("/dashboard");
  return { error: null };
}

export async function cancelMembershipTerm(subscriptionId: string): Promise<{ error: string | null }> {
  const parsed = z.string().uuid().safeParse(subscriptionId);
  if (!parsed.success) return { error: "Membership period not found." };

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only an owner can cancel a membership period." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };

  const supabase = await createClient();
  const funding = await loadTermFunding(supabase, ctx.organization.id, parsed.data);
  if (!funding) return { error: "Membership period not found." };
  const blocker = cancelBlocker(funding);
  if (blocker) return { error: blocker };

  const cancelError = await cancelOpenTerm(supabase, ctx.organization.id, parsed.data);
  if (cancelError) return { error: cancelError };

  revalidatePath(`/dashboard/members/${funding.term.memberId}`);
  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard/payments");
  revalidatePath("/dashboard");
  return { error: null };
}
