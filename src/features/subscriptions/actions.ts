"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { toMinorUnits, formatMinor } from "@/core/money/format";
import { addDaysToIsoDate, formatIsoDateForDisplay } from "@/core/dates/add-days";
import { sendEmail } from "@/features/email/email.service";
import { membershipCreatedEmail } from "@/features/email/templates";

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

  const agreedPriceMinor = toMinorUnits(parsed.data.priceRupees);
  if (agreedPriceMinor === null || agreedPriceMinor < 0) {
    return { error: "That doesn't look like a valid price." };
  }

  const ctx = await getSessionContext();
  if (!ctx.currentBranch) {
    return { error: "This organization has no branch to sell a membership from yet." };
  }

  const supabase = await createClient();

  let planNameSnapshot: string;
  let listPriceMinor: number;
  let currency: string;
  let endDate: string;
  let priceOverrideReason: string | null = null;

  if (parsed.data.planId) {
    const { data: plan, error: planError } = await supabase
      .from("membership_plans")
      .select("*")
      .eq("organization_id", ctx.organization.id)
      .eq("id", parsed.data.planId)
      .eq("status", "active")
      .maybeSingle();

    if (planError || !plan) {
      return { error: "That plan couldn't be found — it may have been archived." };
    }

    planNameSnapshot = plan.name;
    listPriceMinor = plan.list_price_minor;
    currency = plan.currency;
    endDate = addDaysToIsoDate(parsed.data.startDate, plan.duration_days - 1);

    if (agreedPriceMinor !== listPriceMinor) {
      if (!parsed.data.priceOverrideReason?.trim()) {
        return { error: "This price is different from the plan price — add a reason." };
      }
      priceOverrideReason = parsed.data.priceOverrideReason.trim();
    }
  } else {
    const durationDays = Number(parsed.data.durationDays);
    planNameSnapshot = parsed.data.planName!.trim();
    listPriceMinor = agreedPriceMinor;
    currency = ctx.organization.default_currency;
    endDate = addDaysToIsoDate(parsed.data.startDate, durationDays - 1);
  }

  // Selling a membership while the member already has one in effect over
  // this date range (Extend, Renew, Change plan all reach this same action)
  // means the owner is replacing it, not double-booking — supersede the
  // existing term rather than letting the exclusion constraint block the
  // new one. At most one active/frozen row can overlap the new range: terms
  // in that status set can never overlap each other (no_overlapping_terms),
  // so only the new insert can conflict with an existing one.
  const { data: existing, error: existingError } = await supabase
    .from("member_subscriptions")
    .select("id, status")
    .eq("organization_id", ctx.organization.id)
    .eq("member_id", parsed.data.memberId)
    .in("status", ["active", "frozen"])
    .lte("start_date", endDate)
    .gte("end_date", parsed.data.startDate)
    .maybeSingle();

  if (existingError) {
    return { error: `Couldn't check the current membership: ${existingError.message}` };
  }

  if (existing) {
    const { error: supersedeError } = await supabase
      .from("member_subscriptions")
      .update({ status: "cancelled" })
      .eq("id", existing.id);
    if (supersedeError) {
      return { error: `Couldn't update the current membership: ${supersedeError.message}` };
    }
  }

  const { data, error } = await supabase
    .from("member_subscriptions")
    .insert({
      organization_id: ctx.organization.id,
      member_id: parsed.data.memberId,
      branch_id: ctx.currentBranch.id,
      plan_id: parsed.data.planId || null,
      plan_name_snapshot: planNameSnapshot,
      start_date: parsed.data.startDate,
      end_date: endDate,
      agreed_price_minor: agreedPriceMinor,
      list_price_minor: listPriceMinor,
      currency,
      price_override_reason: priceOverrideReason,
    })
    .select("id")
    .single();

  if (error) {
    if (existing) {
      // The new term didn't take — put the superseded one back rather than
      // leaving the member with no active membership at all.
      await supabase.from("member_subscriptions").update({ status: existing.status }).eq("id", existing.id);
    }
    if (error.code === "23P01") {
      return { error: "This member already has an active membership covering this period." };
    }
    if (error.code === "23514") {
      return { error: "The price is different from the plan price — add a reason." };
    }
    return { error: `Couldn't sell this membership: ${error.message}` };
  }

  revalidatePath(`/dashboard/members/${parsed.data.memberId}`);
  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard");

  const organizationId = ctx.organization.id;
  const gymName = ctx.organization.name;
  const memberId = parsed.data.memberId;
  const startDate = parsed.data.startDate;
  const emailAmount = formatMinor(agreedPriceMinor, currency);
  after(async () => {
    const { data: member } = await supabase
      .from("members")
      .select("email, first_name, last_name")
      .eq("organization_id", organizationId)
      .eq("id", memberId)
      .maybeSingle();
    if (!member?.email) return;

    const memberName = [member.first_name, member.last_name].filter(Boolean).join(" ");
    const { subject, html, text } = membershipCreatedEmail({
      memberName,
      gymName,
      membershipName: planNameSnapshot,
      startDate: formatIsoDateForDisplay(startDate),
      expiryDate: formatIsoDateForDisplay(endDate),
      amount: emailAmount,
    });
    await sendEmail({
      to: member.email,
      subject,
      html,
      text,
      organizationId,
      memberId,
      emailType: "membership_created",
    });
  });

  return { error: null, subscriptionId: data.id, endDate };
}
