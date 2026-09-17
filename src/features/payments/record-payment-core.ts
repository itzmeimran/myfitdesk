import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionContext } from "@/core/auth/get-session-context";
import type { Database } from "@/core/db/database.types";
import { toMinorUnits } from "@/core/money/format";
import { attachInvoiceNumber } from "@/features/payments/invoice-number";
import { deliverPaymentReceipt } from "@/features/payments/receipt-delivery";
import { resolvePaidAtInstant } from "@/features/payments/paid-at";
import { createNotification } from "@/features/notifications/create-notification";
import { formatMinor } from "@/core/money/format";
import { AMOUNT_OUT_OF_RANGE, isAcceptableAmountMinor } from "@/core/validation/limits";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { termEndDate } from "@/core/membership/renewal";
import {
  renewMembershipCore,
  resolveTargetGroupId,
  type RenewalMode,
} from "@/features/subscriptions/renew-membership-core";
import { resolveRenewalIntentSnapshot } from "@/features/subscriptions/renewal-intent";
import {
  resolveMemberRenewalPlacement,
  FROZEN_ANCHOR_MESSAGE,
} from "@/features/subscriptions/renewal-placement";
import type { SupersededTerm } from "@/features/subscriptions/sell-membership-core";

export const PAYMENT_METHODS = ["cash", "upi", "card", "bank_transfer", "cheque"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/**
 * The membership this payment is buying, when it is buying one.
 *
 * Recording a payment used to touch the membership not at all — it inserted
 * one `payments` row and stopped, which is why there was no renewal path in
 * this app whatsoever. A payment that renews a membership now carries what
 * it is for, and `recordPaymentCore` either creates that term immediately
 * (the money has landed) or parks it on the payment row as an intent
 * (pending UPI), to be materialised the moment the money is confirmed.
 */
export type PaymentRenewalIntent = {
  planId: string | null;
  /** Custom membership only — ignored when planId is set. */
  planName: string | null;
  durationDays: string | number | null;
  /** The membership's own price. Deliberately separate from the payment
   * amount: a member can pay a deposit now and the rest later, and the term
   * still records what it actually cost. */
  priceRupees: string;
  priceOverrideReason: string | null;
  trainerId: string | null;
  /** `chain` (default) places the term after the member's last owned day;
   * `now` starts it today and cancels what it overlaps. */
  mode: RenewalMode;
  /** Where a *fresh* term should begin — the payment date in practice. */
  requestedStartDate: string | null;
  confirmSupersede: boolean;
};

export type RecordPaymentInput = {
  memberId: string;
  subscriptionId: string | null;
  amountRupees: string;
  method: PaymentMethod;
  reference: string | null;
  /** The day the gym actually received the money, "YYYY-MM-DD" in the
   * member's own branch timezone. Null/omitted keeps the pre-existing
   * behavior — `paid_at` defaults to the moment this row is inserted (see
   * resolvePaidAtInstant). Distinct from `created_at`, which always stays
   * "when this was entered into MyFitDesk" regardless of this field. */
  paidAtDate?: string | null;
  /** Acknowledgement that an apparently identical payment was just recorded
   * for this member. Without it, a matching recent payment stops the write
   * and comes back as `duplicateSuspected` so the user can look before
   * taking the money twice. Required rather than defaulted, so a new call
   * site has to decide deliberately. */
  confirmDuplicate: boolean;
  /** Set when this payment buys a membership. Omitted/null records money
   * against an existing term (or none), exactly as before. */
  renewalIntent?: PaymentRenewalIntent | null;
  /** GST breakdown for this exact amount, when it applies — the caller
   * (RecordPaymentForm) only supplies this when amountRupees is precisely
   * the selected plan's price plus GST, untouched by the person recording
   * it, so base + gst always equals amount_minor. Omitted/null leaves the
   * three new payments.* GST columns null, exactly matching every payment
   * recorded before GST existed. */
  gstBreakdown?: { baseMinor: number; percent: number; amountMinor: number } | null;
};

export type RecordPaymentResult = {
  error: string | null;
  paymentId?: string;
  /** Nothing was written — the same member/amount/method was recorded a few
   * minutes ago, possibly by a colleague whose rows this user cannot see. */
  duplicateSuspected?: boolean;
  /** Nothing was written — starting this membership today would cancel the
   * term(s) listed. Re-submit with `confirmSupersede` to go ahead. */
  needsConfirmation?: SupersededTerm[];
  /** What the payment bought, when it bought something. `pending` means the
   * term does not exist yet: the money is unconfirmed, so the membership is
   * held as an intent and created the moment the payment succeeds. */
  membership?: {
    state: "created" | "pending";
    subscriptionId: string | null;
    planName: string;
    startDate: string;
    endDate: string;
  };
};

/** How far back a matching payment counts as a likely double-entry. Long
 * enough to catch "did you already take this?" at a busy desk, short enough
 * that a member genuinely paying the same amount twice in a day (two
 * separate months of a plan, say) isn't constantly challenged. */
const DUPLICATE_WINDOW_MINUTES = 15;

/**
 * The actual "insert a payment row" logic, shared by the standalone
 * `recordPayment` action and the combined `sellMembershipWithPayment`
 * action (Add-Member wizard) so the wizard doesn't have to pay for
 * `getSessionContext()` twice to record one payment.
 */
export async function recordPaymentCore(
  supabase: SupabaseClient<Database>,
  ctx: SessionContext,
  input: RecordPaymentInput,
): Promise<RecordPaymentResult> {
  const amountMinor = toMinorUnits(input.amountRupees);
  if (amountMinor === null || amountMinor <= 0) {
    return { error: "Enter a valid amount greater than zero." };
  }
  if (!isAcceptableAmountMinor(amountMinor)) {
    return { error: AMOUNT_OUT_OF_RANGE };
  }

  // File the payment under the *member's own* branch, not whichever branch
  // happens to be selected in the caller's `?branch=` scope — see the
  // matching comment in sellMembershipCore. A member detail page reached
  // via a stale link or another screen's branch context could otherwise
  // silently record a payment under the wrong branch's revenue/invoice
  // sequence. RLS (members_select) already limits this to a branch the
  // caller can actually see.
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

  // branches.currency (set at creation from the org's default, but
  // independently editable per plan.md — see createBranch) is the real
  // currency for this branch's money, not organizations.default_currency,
  // which is only a *default* for new branches. Timezone is this same
  // branch's own, needed to validate/resolve the payment date below.
  const { data: branch, error: branchError } = await supabase
    .from("branches")
    .select("currency, timezone")
    .eq("organization_id", ctx.organization.id)
    .eq("id", branchId)
    .maybeSingle();
  if (branchError || !branch) {
    return { error: "Couldn't find this member's branch." };
  }
  const currency = branch.currency;

  const paidAtResolution = resolvePaidAtInstant(input.paidAtDate, branch.timezone);
  if (paidAtResolution.error) {
    return { error: paidAtResolution.error };
  }
  const paidAt = paidAtResolution.instant;

  // Ask before taking the money twice. This goes through a SECURITY DEFINER
  // function (migration 0041) rather than a plain query on purpose: since
  // migration 0025 a staff member can only read payments they recorded
  // themselves, so a direct query would never see a colleague's — which is
  // precisely the duplicate worth catching at a shared front desk. The
  // function answers only yes/no about the payment being typed right now, so
  // it reveals nothing the caller doesn't already have in front of them.
  //
  // A failure here must never block taking a payment, so it degrades to
  // "not a duplicate" rather than surfacing an error.
  if (!input.confirmDuplicate) {
    const { data: isDuplicate, error: duplicateError } = await supabase.rpc(
      "recent_duplicate_payment_exists",
      {
        p_member_id: input.memberId,
        p_amount_minor: amountMinor,
        p_method: input.method,
        p_window_minutes: DUPLICATE_WINDOW_MINUTES,
      },
    );

    if (duplicateError) {
      console.error(`duplicate-payment check failed, allowing: ${duplicateError.message}`);
    } else if (isDuplicate === true) {
      return { error: null, duplicateSuspected: true };
    }
  }

  const isImmediatelySucceeded = input.method !== "upi";

  // ── The membership this payment buys, if any ────────────────────────────
  //
  // Two shapes, decided entirely by whether the money has actually landed:
  //
  //   succeeded now   → create the term immediately and point the payment
  //                     at it.
  //   pending (UPI)   → create nothing. The term is described on the
  //                     payment row (migration 0043) and materialised the
  //                     moment an owner confirms the transfer, or a gateway
  //                     webhook does. A rejected payment therefore extends
  //                     nothing, which is the entire point.
  let createdSubscriptionId: string | null = null;
  let membership: RecordPaymentResult["membership"];
  let intentColumns: {
    renewal_plan_id: string | null;
    renewal_plan_name: string;
    renewal_duration_days: number;
    renewal_start_date: string;
    renewal_price_minor: number;
    renewal_group_id: string | null;
  } | null = null;

  if (input.renewalIntent) {
    const intent = input.renewalIntent;

    if (isImmediatelySucceeded) {
      const renewal = await renewMembershipCore(supabase, ctx, {
        memberId: input.memberId,
        planId: intent.planId,
        planName: intent.planName,
        durationDays: intent.durationDays === null ? null : String(intent.durationDays),
        priceRupees: intent.priceRupees,
        priceOverrideReason: intent.priceOverrideReason,
        trainerId: intent.trainerId,
        mode: intent.mode,
        requestedStartDate: intent.requestedStartDate,
        confirmSupersede: intent.confirmSupersede,
      });

      if (renewal.error !== null) return { error: renewal.error };
      if (renewal.needsConfirmation !== undefined) {
        // Nothing written at all — not the term, not the payment. The
        // caller shows what would be lost and re-submits.
        return { error: null, needsConfirmation: renewal.needsConfirmation };
      }

      createdSubscriptionId = renewal.subscriptionId;
      membership = {
        state: "created",
        subscriptionId: renewal.subscriptionId,
        planName: renewal.planNameSnapshot,
        startDate: renewal.startDate,
        endDate: renewal.endDate,
      };
    } else {
      const resolved = await resolveRenewalIntentSnapshot(supabase, ctx, {
        planId: intent.planId,
        planName: intent.planName,
        durationDays: intent.durationDays,
        priceRupees: intent.priceRupees,
        priceOverrideReason: intent.priceOverrideReason,
      });
      if (resolved.error !== null) return { error: resolved.error };
      const snapshot = resolved.snapshot;

      // Placement is resolved here, not at confirmation time, so the dates
      // the person at the desk was shown are the dates the member gets.
      // Pending intents already reserve their days (see
      // listPendingRenewalReservations), so two UPI renewals taken minutes
      // apart chain rather than collide.
      const todayIso = todayIsoInTimeZone(branch.timezone);

      // "Switch now" cannot be deferred, and must not be faked either way
      // round. Cancelling a live membership for money that has not arrived
      // is precisely what the intent mechanism exists to prevent; parking
      // the intent instead would book days the live term still holds, and
      // materialising it would then fail on no_overlapping_terms — after
      // the transfer had been taken. So it is refused, plainly, up front.
      if (intent.mode === "now") {
        return {
          error:
            "Switching a membership over immediately needs a payment that settles right away. " +
            "Either take this by cash or card, or schedule the new membership after the current " +
            "one — you can switch it over once the transfer is confirmed.",
        };
      }

      // Same group-scoping reasoning as renewMembershipCore's "chain" mode
      // (renew-membership-core.ts) — a pending Zumba renewal must never
      // chain onto a live Main Gym term's end date just because it happens
      // to run later.
      const groupId = await resolveTargetGroupId(
        supabase,
        ctx.organization.id,
        input.memberId,
        intent.planId,
      );

      const { placement, blockedByFrozenTerm } = await resolveMemberRenewalPlacement(
        supabase,
        ctx.organization.id,
        input.memberId,
        todayIso,
        intent.requestedStartDate ?? todayIso,
        groupId,
      );
      if (blockedByFrozenTerm) return { error: FROZEN_ANCHOR_MESSAGE };
      const startDate = placement.startDate;

      intentColumns = {
        renewal_plan_id: snapshot.planId,
        renewal_plan_name: snapshot.planName,
        renewal_duration_days: snapshot.durationDays,
        renewal_start_date: startDate,
        renewal_price_minor: snapshot.priceMinor,
        renewal_group_id: groupId,
      };
      membership = {
        state: "pending",
        subscriptionId: null,
        planName: snapshot.planName,
        startDate,
        endDate: termEndDate(startDate, snapshot.durationDays),
      };
    }
  }

  // Paying toward an *existing* term (no renewalIntent, a real
  // subscriptionId) can't collect more than that term is still owed — the
  // excess has nowhere to go, since this isn't buying anything new. Renewals
  // and untied payments are deliberately not capped here: a renewal's amount
  // *defines* what the new term cost, and an untied payment has no total to
  // exceed. Re-checked server-side even though the form already suggests and
  // soft-caps this, since the client can always be bypassed.
  if (!input.renewalIntent && input.subscriptionId) {
    const { data: term } = await supabase
      .from("member_subscriptions")
      .select("agreed_price_minor")
      .eq("organization_id", ctx.organization.id)
      .eq("id", input.subscriptionId)
      .maybeSingle();
    if (term) {
      const { data: paidSoFar } = await supabase.rpc("subscription_paid_minor", {
        p_subscription_id: input.subscriptionId,
      });
      const outstanding = Math.max(0, term.agreed_price_minor - (paidSoFar ?? 0));
      if (amountMinor > outstanding) {
        return {
          error: `Only ${formatMinor(outstanding, currency)} is still owed on this membership — enter that amount or less.`,
        };
      }
    }
  }

  const { data, error } = await supabase
    .from("payments")
    .insert({
      organization_id: ctx.organization.id,
      branch_id: branchId,
      member_id: input.memberId,
      // A just-created renewal term always wins over an explicitly passed
      // subscription id — they cannot both be what this payment is for. A
      // parked intent forces null: `payments_renewal_intent_unmaterialised`
      // refuses a row that both points at a term and is still waiting to
      // make one, and the intent is the truth here.
      subscription_id: intentColumns ? null : createdSubscriptionId ?? input.subscriptionId ?? null,
      amount_minor: amountMinor,
      currency,
      method: input.method,
      status: isImmediatelySucceeded ? "succeeded" : "pending_confirmation",
      reference: input.reference || null,
      recorded_by: ctx.userId,
      paid_at: paidAt,
      // Nullable columns, exactly like every other pre-GST payment when
      // this is absent — see this field's own doc comment above.
      base_amount_minor: input.gstBreakdown?.baseMinor ?? null,
      gst_percent: input.gstBreakdown?.percent ?? null,
      gst_amount_minor: input.gstBreakdown?.amountMinor ?? null,
      ...(intentColumns ?? {}),
    })
    .select("id")
    .single();

  if (error) {
    // The term was created a moment ago and this payment is the only thing
    // that would have referenced it — leaving it behind would hand the
    // member a membership nobody paid for. Its id is known and nothing can
    // point at it yet, so a hard delete is safe here (unlike anywhere else
    // in this app, where terms are cancelled rather than removed).
    if (createdSubscriptionId) {
      const { error: cleanupError } = await supabase
        .from("member_subscriptions")
        .delete()
        .eq("organization_id", ctx.organization.id)
        .eq("id", createdSubscriptionId);
      if (cleanupError) {
        console.error(
          `recordPaymentCore: couldn't remove membership ${createdSubscriptionId} after a failed payment insert: ${cleanupError.message}`,
        );
        return {
          error:
            `Couldn't record this payment (${error.message}), and the membership created for it ` +
            "couldn't be removed automatically. Check this member's memberships before trying again.",
        };
      }
    }
    return { error: `Couldn't record this payment: ${error.message}` };
  }

  if (isImmediatelySucceeded) {
    // Numbered only once the row exists — allocating first is what left
    // gaps in the sequence whenever the insert failed (audit M-1).
    await attachInvoiceNumber(supabase, data.id, ctx.organization.name);

    await createNotification(supabase, {
      organizationId: ctx.organization.id,
      branchId,
      type: "payment_received",
      title: "Payment received",
      description: formatMinor(amountMinor, currency),
      entityType: "payment",
      entityId: data.id,
      createdBy: ctx.userId,
    });

    const organizationId = ctx.organization.id;
    const gymName = ctx.organization.name;
    const paymentId = data.id;
    after(() => deliverPaymentReceipt(supabase, { organizationId, gymName, paymentId }));
  }

  return { error: null, paymentId: data.id, membership };
}
