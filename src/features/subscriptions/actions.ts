"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { sellMembershipCore } from "@/features/subscriptions/sell-membership-core";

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
