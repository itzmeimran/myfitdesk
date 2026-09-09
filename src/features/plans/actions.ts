"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { assertBillingWriteAccess, billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { toMinorUnits } from "@/core/money/format";
import {
  AMOUNT_OUT_OF_RANGE,
  durationDaysField,
  isAcceptableAmountMinor,
  labelField,
  moneyInputField,
} from "@/core/validation/limits";

const createPlanSchema = z.object({
  name: labelField("Name this plan."),
  durationDays: durationDaysField("Enter how many days this plan runs for."),
  priceRupees: moneyInputField("Enter a price."),
});

export type CreatePlanState = { error: string | null };

export async function createPlan(
  _prev: CreatePlanState,
  formData: FormData,
): Promise<CreatePlanState> {
  const parsed = createPlanSchema.safeParse({
    name: formData.get("name"),
    durationDays: formData.get("durationDays"),
    priceRupees: formData.get("priceRupees"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const listPriceMinor = toMinorUnits(parsed.data.priceRupees);
  if (listPriceMinor === null || listPriceMinor < 0) {
    return { error: "That doesn't look like a valid price." };
  }
  if (!isAcceptableAmountMinor(listPriceMinor)) {
    return { error: AMOUNT_OUT_OF_RANGE };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!ctx.currentBranch) {
    return { error: "This organization has no branch to attach a plan to yet." };
  }
  if (ctx.role !== "owner") {
    return { error: "Only an owner can manage plans." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("membership_plans").insert({
    organization_id: ctx.organization.id,
    gym_id: ctx.currentBranch.gym_id,
    name: parsed.data.name,
    duration_days: parsed.data.durationDays,
    list_price_minor: listPriceMinor,
    currency: ctx.organization.default_currency,
  });

  if (error) {
    return { error: `Couldn't create this plan: ${error.message}` };
  }

  revalidatePath("/dashboard/plans");
  return { error: null };
}

const updatePlanSchema = z.object({
  planId: z.string().uuid(),
  name: labelField("Name this plan."),
  durationDays: durationDaysField("Enter how many days this plan runs for."),
  priceRupees: moneyInputField("Enter a price."),
});

/**
 * `values` echoes back what was submitted. React resets an uncontrolled field
 * once a form Action completes, so without it a rejected edit silently threw
 * away the name, duration and price the owner had just typed and put the
 * plan's stored values back.
 */
export type UpdatePlanState = {
  error: string | null;
  values?: { name: string; durationDays: string; priceRupees: string };
};

/**
 * Edits the catalogue entry itself — name/duration/list price. Doesn't
 * touch any existing member_subscriptions row: those already snapshot
 * their own price/duration/name at the moment they were sold
 * (plan_name_snapshot, price_minor, term dates — see the "Selling a
 * membership" note in CLAUDE.md), so changing a plan here only affects
 * what a *future* sale against this plan looks like. Allowed regardless
 * of the plan's status (including archived) — this only corrects the
 * catalogue entry, unlike archivePlan()/status, which controls whether
 * it's offered for new sales.
 */
export async function updatePlan(
  _prev: UpdatePlanState,
  formData: FormData,
): Promise<UpdatePlanState> {
  const asText = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : "");
  const submitted = {
    name: asText(formData.get("name")),
    durationDays: asText(formData.get("durationDays")),
    priceRupees: asText(formData.get("priceRupees")),
  };
  const parsed = updatePlanSchema.safeParse({
    planId: formData.get("planId"),
    name: formData.get("name"),
    durationDays: formData.get("durationDays"),
    priceRupees: formData.get("priceRupees"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again.", values: submitted };
  }

  const listPriceMinor = toMinorUnits(parsed.data.priceRupees);
  if (listPriceMinor === null || listPriceMinor < 0) {
    return { error: "That doesn't look like a valid price.", values: submitted };
  }
  if (!isAcceptableAmountMinor(listPriceMinor)) {
    return { error: AMOUNT_OUT_OF_RANGE, values: submitted };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError, values: submitted };
  if (ctx.role !== "owner") {
    return { error: "Only an owner can manage plans.", values: submitted };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("membership_plans")
    .update({
      name: parsed.data.name,
      duration_days: parsed.data.durationDays,
      list_price_minor: listPriceMinor,
    })
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.planId);

  if (error) {
    return { error: `Couldn't update this plan: ${error.message}`, values: submitted };
  }

  revalidatePath("/dashboard/plans");
  return { error: null };
}

export async function archivePlan(formData: FormData): Promise<void> {
  const planId = z.string().uuid().parse(formData.get("planId"));
  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  if (ctx.role !== "owner") {
    throw new Error("Only an owner can manage plans.");
  }
  const supabase = await createClient();

  const { error } = await supabase
    .from("membership_plans")
    .update({ status: "archived" })
    .eq("organization_id", ctx.organization.id)
    .eq("id", planId);

  if (error) {
    throw new Error(`Couldn't archive this plan: ${error.message}`);
  }

  revalidatePath("/dashboard/plans");
}

/** Undoes archivePlan — puts a plan back to "active" so it's offered for
 * new sales again. Doesn't touch any existing member_subscriptions row,
 * same reasoning as updatePlan: those already snapshotted their own
 * price/duration/name at sale time. */
export async function unarchivePlan(formData: FormData): Promise<void> {
  const planId = z.string().uuid().parse(formData.get("planId"));
  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  if (ctx.role !== "owner") {
    throw new Error("Only an owner can manage plans.");
  }
  const supabase = await createClient();

  const { error } = await supabase
    .from("membership_plans")
    .update({ status: "active" })
    .eq("organization_id", ctx.organization.id)
    .eq("id", planId);

  if (error) {
    throw new Error(`Couldn't unarchive this plan: ${error.message}`);
  }

  revalidatePath("/dashboard/plans");
}
