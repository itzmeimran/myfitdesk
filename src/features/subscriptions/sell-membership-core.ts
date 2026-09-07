import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionContext } from "@/core/auth/get-session-context";
import type { Database } from "@/core/db/database.types";
import { toMinorUnits, formatMinor } from "@/core/money/format";
import { addDaysToIsoDate, formatIsoDateForDisplay } from "@/core/dates/add-days";
import { sendEmail } from "@/features/email/email.service";
import { membershipCreatedEmail, gymContactInfoFromOrg } from "@/features/email/templates";
import { createNotification } from "@/features/notifications/create-notification";

export type SellMembershipInput = {
  memberId: string;
  planId: string | null;
  startDate: string;
  priceRupees: string;
  priceOverrideReason: string | null;
  planName: string | null;
  durationDays: string | null;
  trainerId: string | null;
};

export type SellMembershipResult =
  | { error: string; subscriptionId?: undefined; endDate?: undefined }
  | { error: null; subscriptionId: string; endDate: string; agreedPriceMinor: number; currency: string; planNameSnapshot: string };

/**
 * The actual "sell/change/extend a membership" logic, shared by the
 * standalone `sellMembership` action and the combined
 * `sellMembershipWithPayment` action (Add-Member wizard) so the wizard
 * doesn't have to pay for `getSessionContext()` twice to do one sale.
 */
export async function sellMembershipCore(
  supabase: SupabaseClient<Database>,
  ctx: SessionContext,
  input: SellMembershipInput,
): Promise<SellMembershipResult> {
  const agreedPriceMinor = toMinorUnits(input.priceRupees);
  if (agreedPriceMinor === null || agreedPriceMinor < 0) {
    return { error: "That doesn't look like a valid price." };
  }

  // Always file the term under the *member's own* branch, not whichever
  // branch happens to be selected in the caller's `?branch=` scope — a
  // member detail page reached via a stale link, a bookmark, or another
  // screen's branch context (the viewer's current branch and the member's
  // home branch can legitimately differ) would otherwise silently sell a
  // membership that vanishes from the member's own branch view and shows
  // up as revenue on the wrong one. RLS (members_select) already limits
  // this to a branch the caller can actually see.
  const { data: member, error: memberError } = await supabase
    .from("members")
    .select("branch_id")
    .eq("organization_id", ctx.organization.id)
    .eq("id", input.memberId)
    .is("deleted_at", null)
    .maybeSingle();

  if (memberError || !member) {
    return { error: "Couldn't find this member." };
  }
  const branchId = member.branch_id;

  // Only needed for a fully-custom membership (no plan) below — a plan
  // already carries its own currency snapshot. Fetched unconditionally
  // here so the "member not found" and "branch not found" errors both
  // surface before any plan lookup, same ordering as before this branch
  // fix (custom currency previously defaulted to
  // organizations.default_currency, ignoring the branch's own currency).
  const { data: branch, error: branchError } = await supabase
    .from("branches")
    .select("currency")
    .eq("organization_id", ctx.organization.id)
    .eq("id", branchId)
    .maybeSingle();
  if (branchError || !branch) {
    return { error: "Couldn't find this member's branch." };
  }

  let planNameSnapshot: string;
  let listPriceMinor: number;
  let currency: string;
  let endDate: string;
  let priceOverrideReason: string | null = null;

  if (input.planId) {
    const { data: plan, error: planError } = await supabase
      .from("membership_plans")
      .select("*")
      .eq("organization_id", ctx.organization.id)
      .eq("id", input.planId)
      .eq("status", "active")
      .maybeSingle();

    if (planError || !plan) {
      return { error: "That plan couldn't be found — it may have been archived." };
    }

    planNameSnapshot = plan.name;
    listPriceMinor = plan.list_price_minor;
    currency = plan.currency;
    endDate = addDaysToIsoDate(input.startDate, plan.duration_days - 1);

    if (agreedPriceMinor !== listPriceMinor) {
      // A reason is a nice-to-have for the record, not a requirement — an
      // empty/omitted one is saved as null rather than blocking the sale.
      priceOverrideReason = input.priceOverrideReason?.trim() || null;
    }
  } else {
    const durationDays = Number(input.durationDays);
    planNameSnapshot = input.planName!.trim();
    listPriceMinor = agreedPriceMinor;
    currency = branch.currency;
    endDate = addDaysToIsoDate(input.startDate, durationDays - 1);
  }

  const { data: existing, error: existingError } = await supabase
    .from("member_subscriptions")
    .select("id, status")
    .eq("organization_id", ctx.organization.id)
    .eq("member_id", input.memberId)
    .in("status", ["active", "frozen"])
    .lte("start_date", endDate)
    .gte("end_date", input.startDate)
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
      member_id: input.memberId,
      branch_id: branchId,
      plan_id: input.planId || null,
      plan_name_snapshot: planNameSnapshot,
      start_date: input.startDate,
      end_date: endDate,
      agreed_price_minor: agreedPriceMinor,
      list_price_minor: listPriceMinor,
      currency,
      price_override_reason: priceOverrideReason,
      // Only included when set: migration 0014 (adds this column) may not
      // be applied yet on every deployment, and PostgREST rejects the
      // whole insert if a referenced column doesn't exist — omitting the
      // key entirely when there's no trainer keeps every existing sell
      // path (Extend/Change plan/Sell with no trainer picked) working
      // whether or not that migration has landed yet.
      ...(input.trainerId ? { trainer_id: input.trainerId } : {}),
    })
    .select("id")
    .single();

  if (error) {
    if (existing) {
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

  const organizationId = ctx.organization.id;
  const gymName = ctx.organization.name;
  const memberId = input.memberId;
  const startDate = input.startDate;
  const emailAmount = formatMinor(agreedPriceMinor, currency);

  await createNotification(supabase, {
    organizationId,
    branchId,
    type: "plan_changed",
    title: existing ? "Membership changed" : "Membership sold",
    description: `${planNameSnapshot} — ${emailAmount}`,
    entityType: "member_subscription",
    entityId: data.id,
    createdBy: ctx.userId,
  });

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
      gymInfo: gymContactInfoFromOrg(ctx.organization),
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

  return { error: null, subscriptionId: data.id, endDate, agreedPriceMinor, currency, planNameSnapshot };
}
