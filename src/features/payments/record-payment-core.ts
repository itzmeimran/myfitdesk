import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionContext } from "@/core/auth/get-session-context";
import type { Database } from "@/core/db/database.types";
import { toMinorUnits } from "@/core/money/format";
import { recordPaymentEffects } from "@/features/payments/record-payment-effects";
import { resolvePaidAtInstant } from "@/features/payments/paid-at";
import { formatMinor } from "@/core/money/format";
import { AMOUNT_OUT_OF_RANGE, isAcceptableAmountMinor } from "@/core/validation/limits";
import {
  renewMembershipCore,
  type RenewalMode,
} from "@/features/subscriptions/renew-membership-core";
import type { SupersededTerm } from "@/features/subscriptions/sell-membership-core";

export const PAYMENT_METHODS = ["cash", "upi", "card", "bank_transfer", "cheque", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/**
 * The membership this payment is buying, when it is buying one.
 *
 * Recording a payment used to touch the membership not at all — it inserted
 * one `payments` row and stopped, which is why there was no renewal path in
 * this app whatsoever. A payment that renews a membership now carries what
 * it is for, and `recordPaymentCore` either creates that term immediately
 * (the money has landed) or parks it on the payment row as an intent
 * for. Manual payments create the term immediately; parked intents remain
 * only for legacy/gateway pending rows handled outside this function.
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
  /** Stable across retries/double-clicks of one form submission. The unique
   * database key makes the second request return the first payment instead
   * of recording another one. */
  idempotencyKey: string;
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
   * minutes ago, possibly by a colleague or a concurrent request. */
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
 * Records a standalone payment. Paid Add-Member sales use the atomic
 * membership/payment RPC instead, followed by the shared receipt effects.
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
    .select("branch_id, status")
    .eq("organization_id", ctx.organization.id)
    .eq("id", input.memberId)
    .is("deleted_at", null)
    .eq("status", "active")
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

  // Fast retry path. The database unique index remains authoritative for
  // two truly concurrent requests; this avoids repeating membership work
  // when the first request has already committed.
  const { data: existingPayment } = await supabase
    .from("payments")
    .select("id")
    .eq("organization_id", ctx.organization.id)
    .eq("idempotency_key", input.idempotencyKey)
    .maybeSingle();
  if (existingPayment) return { error: null, paymentId: existingPayment.id };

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

  // ── The membership this payment buys, if any ────────────────────────────
  //
  // Every method in this function is a manual, already-verified record.
  // Cash, UPI, card and bank transfer therefore all create the term now.
  // Gateway-created rows use a separate workflow and may still be pending.
  let createdSubscriptionId: string | null = null;
  let supersededByRenewal: { id: string; priorStatus: "active" | "frozen" | "expired" | "cancelled" }[] = [];
  let membership: RecordPaymentResult["membership"];

  if (input.renewalIntent) {
    // Checked BEFORE the term exists, so an over-sized amount never leaves a
    // membership (or a cancelled one) behind to clean up.
    const capError = await renewalAmountCapError(supabase, ctx, input.renewalIntent, amountMinor, currency);
    if (capError) return { error: capError };

    const intent = input.renewalIntent;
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
      return { error: null, needsConfirmation: renewal.needsConfirmation };
    }

    createdSubscriptionId = renewal.subscriptionId;
    supersededByRenewal = renewal.supersededTerms;
    membership = {
      state: "created",
      subscriptionId: renewal.subscriptionId,
      planName: renewal.planNameSnapshot,
      startDate: renewal.startDate,
      endDate: renewal.endDate,
    };
  }

  // Paying toward an *existing* term (no renewalIntent, a real
  // subscriptionId) can't collect more than that term is still owed — the
  // excess has nowhere to go, since this isn't buying anything new. Renewals
  // and untied payments are deliberately not capped here: a renewal's amount
  // *defines* what the new term cost, and an untied payment has no total to
  // exceed. Re-checked server-side even though the form already suggests and
  // soft-caps this, since the client can always be bypassed.
  if (!input.renewalIntent && input.subscriptionId) {
    const { data: term, error: termError } = await supabase
      .from("member_subscriptions")
      .select("agreed_price_minor")
      .eq("organization_id", ctx.organization.id)
      .eq("id", input.subscriptionId)
      .eq("member_id", input.memberId)
      .is("deleted_at", null)
      .in("status", ["active", "frozen", "expired"])
      .maybeSingle();
    if (termError || !term) {
      return { error: "Couldn't verify this membership. Reload the member's profile before recording a payment." };
    }
    const { data: paidSoFar, error: paidError } = await supabase.rpc("subscription_paid_minor", {
      p_subscription_id: input.subscriptionId,
    });
    if (paidError || paidSoFar === null) {
      return { error: "Couldn't verify the outstanding balance. Please try again." };
    }
    const outstanding = Math.max(0, term.agreed_price_minor - paidSoFar);
    if (amountMinor > outstanding) {
      return {
        error: `Only ${formatMinor(outstanding, currency)} is still owed on this membership — enter that amount or less.`,
      };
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
      subscription_id: createdSubscriptionId ?? input.subscriptionId ?? null,
      amount_minor: amountMinor,
      currency,
      method: input.method,
      status: "succeeded",
      reference: input.reference || null,
      recorded_by: ctx.userId,
      paid_at: paidAt,
      idempotency_key: input.idempotencyKey,
      duplicate_override: input.confirmDuplicate,
      // Nullable columns, exactly like every other pre-GST payment when
      // this is absent — see this field's own doc comment above.
      base_amount_minor: input.gstBreakdown?.baseMinor ?? null,
      gst_percent: input.gstBreakdown?.percent ?? null,
      gst_amount_minor: input.gstBreakdown?.amountMinor ?? null,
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
    // "Switch now" cancelled live terms to make room for the one just
    // removed. Without the payment those days were given up for nothing, so
    // they go back — after the new term is gone, or the two would overlap.
    if (supersededByRenewal.length > 0) {
      const restored = await restoreSupersededTerms(supabase, ctx.organization.id, supersededByRenewal);
      if (!restored) {
        console.error(
          `recordPaymentCore: couldn't restore memberships ${supersededByRenewal.map((t) => t.id).join(", ")} for member ${input.memberId} after a failed payment insert`,
        );
        return {
          error:
            `Couldn't record this payment (${error.message}), and the member's previous membership couldn't be put back automatically. ` +
            "Check their memberships before trying again — they may currently have none.",
        };
      }
    }
    if (error.code === "23505") {
      const { data: alreadyRecorded } = await supabase
        .from("payments")
        .select("id")
        .eq("organization_id", ctx.organization.id)
        .eq("idempotency_key", input.idempotencyKey)
        .maybeSingle();
      if (alreadyRecorded) return { error: null, paymentId: alreadyRecorded.id };
      return { error: null, duplicateSuspected: true };
    }
    return { error: `Couldn't record this payment: ${error.message}` };
  }

  await recordPaymentEffects(supabase, ctx, {
    paymentId: data.id,
    branchId,
    amountMinor,
    currency,
    // A renewal that just created its term already wrote "Membership
    // sold/renewed"; that is the one notification for this action.
    skipNotification: createdSubscriptionId !== null,
  });

  return { error: null, paymentId: data.id, membership };
}

/**
 * A renewal can't collect more than the membership costs: the package price,
 * plus GST when the plan charges it. The form enforces this too; this is the
 * copy a client can't bypass. A payment toward an existing term is capped
 * separately below (against that term's outstanding balance), and an untied
 * payment has no total to exceed.
 *
 * Stays silent whenever the ceiling can't be established — a price that
 * doesn't parse (sellMembershipCore rejects those with a better message), a
 * free membership, or a plan lookup that failed — rather than refusing money
 * on the strength of a figure this function isn't sure of.
 */
async function renewalAmountCapError(
  supabase: SupabaseClient<Database>,
  ctx: SessionContext,
  intent: PaymentRenewalIntent,
  amountMinor: number,
  currency: string,
): Promise<string | null> {
  const priceMinor = toMinorUnits(intent.priceRupees);
  if (priceMinor === null || priceMinor <= 0) return null;

  let gstMinor = 0;
  if (intent.planId) {
    const { data: plan, error } = await supabase
      .from("membership_plans")
      .select("gst_enabled, gst_percent")
      .eq("organization_id", ctx.organization.id)
      .eq("id", intent.planId)
      .maybeSingle();
    if (error) return null;
    if (plan?.gst_enabled) {
      const percent = Number(plan.gst_percent ?? ctx.organization.gst_default_percent ?? 0);
      if (Number.isFinite(percent) && percent > 0) gstMinor = Math.round((priceMinor * percent) / 100);
    }
  }

  const payableMinor = priceMinor + gstMinor;
  if (amountMinor > payableMinor) {
    return `Only ${formatMinor(payableMinor, currency)} is payable for this membership — enter that amount or less.`;
  }
  return null;
}

/** Puts terms that a failed renewal cancelled back to the status they had.
 * Only touches a row that is still `cancelled`, so it can never overwrite a
 * change somebody else made in the meantime. True when every one came back. */
async function restoreSupersededTerms(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  terms: { id: string; priorStatus: "active" | "frozen" | "expired" | "cancelled" }[],
): Promise<boolean> {
  let allRestored = true;
  for (const term of terms) {
    const { data, error } = await supabase
      .from("member_subscriptions")
      .update({ status: term.priorStatus })
      .eq("organization_id", organizationId)
      .eq("id", term.id)
      .eq("status", "cancelled")
      .select("id");
    if (error || !data || data.length === 0) allRestored = false;
  }
  return allRestored;
}
