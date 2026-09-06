"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { assertBillingWriteAccess, billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { sellMembershipCore } from "@/features/subscriptions/sell-membership-core";
import { addDaysToIsoDate } from "@/core/dates/add-days";
import { daysBetweenIso, todayIsoDate } from "@/core/membership/status";

const sellMembershipSchema = z
  .object({
    memberId: z.string().uuid(),
    planId: z.string().uuid().optional().or(z.literal("")),
    startDate: z.string().min(1, "Pick a start date."),
    priceRupees: z.string().min(1, "Enter the price the member is paying."),
    // .nullish() not .optional(): these inputs are conditionally rendered
    // (only one of plan-vs-custom shows at a time), so FormData.get() returns
    // null for the hidden one, not undefined — .optional() rejects null.
    priceOverrideReason: z.string().trim().nullish(),
    planName: z.string().trim().nullish(),
    durationDays: z.string().nullish(),
  })
  .superRefine((val, ctx) => {
    if (!val.planId) {
      if (!val.planName?.trim()) {
        ctx.addIssue({ code: "custom", path: ["planName"], message: "Name this membership." });
      }
      const days = Number(val.durationDays);
      if (!val.durationDays || !Number.isInteger(days) || days <= 0) {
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
  });

  if (result.error) {
    return { error: result.error };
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
  const { error } = await supabase
    .from("member_subscriptions")
    .update({ status: "frozen", frozen_at: todayIsoDate() })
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

  const daysFrozen = sub.frozen_at ? Math.max(0, daysBetweenIso(sub.frozen_at, todayIsoDate())) : 0;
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

const extendMembershipSchema = z.object({
  memberId: z.string().uuid(),
  subscriptionId: z.string().uuid(),
  priceRupees: z.string().min(1, "Enter the price for this renewal."),
  // .nullish(), not .optional(): this field only renders for a custom
  // (no catalogue plan) membership, so FormData.get() returns null, not
  // undefined, for every plan-linked extension. Same trap CLAUDE.md's
  // runtime-bugs note already calls out for sellMembership's conditional
  // fields.
  durationDays: z.string().nullish(),
  priceOverrideReason: z.string().trim().nullish(),
});

export type ExtendMembershipState = {
  error: string | null;
  subscriptionId?: string;
  endDate?: string;
};

/**
 * Pushes a membership's expiry date out on the *same* plan — distinct from
 * `sellMembership`, which is how "Change plan" swaps a member onto a
 * different one. The two used to be the same modal/action, which meant
 * picking a plan in the "Extend" flow could silently change it; this action
 * never accepts a plan (or a start date) from the client at all — it
 * re-reads the actual term being extended and derives both from that row,
 * so an extension always continues the plan the member is already on.
 *
 * New term starts the day after the current one ends, unless that's
 * already in the past (a lapsed/expired membership), in which case it
 * starts today rather than leaving a dead gap or trying to backdate into
 * days that already happened — the two edge cases this needs to cover.
 * Reuses `sellMembershipCore` (the same insert-then-supersede-on-overlap
 * logic every other sale/renewal in this app goes through), so payment
 * snapshots, plan history and the `no_overlapping_terms` protection all
 * behave exactly as they do for any other membership sale.
 */
export async function extendMembership(
  _prev: ExtendMembershipState,
  formData: FormData,
): Promise<ExtendMembershipState> {
  const parsed = extendMembershipSchema.safeParse({
    memberId: formData.get("memberId"),
    subscriptionId: formData.get("subscriptionId"),
    priceRupees: formData.get("priceRupees"),
    durationDays: formData.get("durationDays"),
    priceOverrideReason: formData.get("priceOverrideReason"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role === "trainer") {
    return { error: "Only an owner or staff member can extend a membership." };
  }
  const supabase = await createClient();

  const { data: sub, error: subError } = await supabase
    .from("member_subscriptions")
    .select("plan_id, plan_name_snapshot, start_date, end_date, status, trainer_id")
    .eq("organization_id", ctx.organization.id)
    .eq("member_id", parsed.data.memberId)
    .eq("id", parsed.data.subscriptionId)
    .is("deleted_at", null)
    .maybeSingle();

  if (subError || !sub) {
    return { error: "Couldn't find the membership to extend." };
  }
  if (sub.status === "cancelled") {
    return { error: "This membership was superseded and can't be extended — sell a new one instead." };
  }

  const today = todayIsoDate();
  const dayAfterCurrentEnd = addDaysToIsoDate(sub.end_date, 1);
  // Already lapsed → the new term starts today, not in the past; still
  // live/frozen/booked → it picks up the very next day, so coverage stays
  // continuous with no gap and no overlap with the term it follows.
  const startDate = dayAfterCurrentEnd > today ? dayAfterCurrentEnd : today;

  // A plan-linked term's length is whatever the catalogue plan is
  // configured for today — sellMembershipCore looks that up itself from
  // `sub.plan_id`. Only a custom (no catalogue plan) membership needs a
  // duration from the form, since nothing else records how long its next
  // term should run.
  let durationDays: string | null = null;
  let planName: string | null = null;
  if (!sub.plan_id) {
    const days = Number(parsed.data.durationDays);
    if (!parsed.data.durationDays || !Number.isInteger(days) || days <= 0) {
      return { error: "Enter how many days to extend this membership by." };
    }
    durationDays = parsed.data.durationDays;
    planName = sub.plan_name_snapshot;
  }

  // A catalogue plan's list price can drift from what this member is
  // already paying — the plan's price may have been edited since they were
  // sold this term (see "Edit plan"), or their original sale already had
  // its own override. sellMembershipCore (and the `price_override_needs_reason`
  // DB constraint underneath it) require a reason whenever the two don't
  // match, which is the right question to ask on a fresh sale/plan change
  // ("are you sure you meant to give a discount?") but not here — extending
  // on the same plan at the price the member is already paying isn't a
  // discount decision the owner is making right now, so it shouldn't be
  // blocked on typing a justification for it. Fall back to a factual
  // default reason instead of failing; an owner who does have something to
  // say can still fill the field in.
  const priceOverrideReason = parsed.data.priceOverrideReason?.trim() || "Renewed at the member's existing price";

  const result = await sellMembershipCore(supabase, ctx, {
    memberId: parsed.data.memberId,
    planId: sub.plan_id,
    startDate,
    priceRupees: parsed.data.priceRupees,
    priceOverrideReason,
    planName,
    durationDays,
    trainerId: sub.trainer_id,
  });

  if (result.error) {
    return { error: result.error };
  }

  revalidatePath(`/dashboard/members/${parsed.data.memberId}`);
  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard");

  return { error: null, subscriptionId: result.subscriptionId, endDate: result.endDate };
}
