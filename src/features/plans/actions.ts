"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { toMinorUnits } from "@/core/money/format";

const createPlanSchema = z.object({
  name: z.string().trim().min(1, "Name this plan."),
  durationDays: z.coerce.number().int().positive("Enter how many days this plan runs for."),
  priceRupees: z.string().min(1, "Enter a price."),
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

  const ctx = await getSessionContext();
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

export async function archivePlan(formData: FormData): Promise<void> {
  const planId = z.string().uuid().parse(formData.get("planId"));
  const ctx = await getSessionContext();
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
