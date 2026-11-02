"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { isMissingColumnError } from "@/core/db/missing-table";
import { attachInvoiceNumber } from "@/features/payments/invoice-number";
import { deliverPaymentReceipt } from "@/features/payments/receipt-delivery";
import { listAutoReceiptStatuses, type AutoReceiptStatus } from "@/features/whatsapp/queries";
import {
  recordPaymentCore,
  PAYMENT_METHODS,
  type PaymentRenewalIntent,
  type RecordPaymentResult,
} from "@/features/payments/record-payment-core";
import type { SupersededTerm } from "@/features/subscriptions/sell-membership-core";
import { PAYMENT_TARGETS, RENEWAL_MODES } from "@/features/payments/payment-target";
import { createNotification } from "@/features/notifications/create-notification";
import { materialiseRenewalIntent } from "@/features/subscriptions/renewal-intent";
import { formatMinor, toMinorUnits } from "@/core/money/format";
import { canEditPayments, canRecordPayments, canVoidPayments } from "@/core/auth/permissions";
import { MAX, lineField, moneyInputField } from "@/core/validation/limits";
import { todayIsoInTimeZone, daysBetweenIso, LIVE_TERM_STATUSES } from "@/core/membership/status";
import { resolvePaidAtInstant } from "@/features/payments/paid-at";
import { methodLabel } from "@/features/payments/method-label";
import { cancelBlocker, isOpenTerm, loadTermFunding } from "@/features/subscriptions/term-funding";
import { changeTermDatesCore } from "@/features/subscriptions/term-dates";

const recordMemberPaymentSchema = z.object({
  memberId: z.string().uuid(),
  target: z.enum(PAYMENT_TARGETS),
  // .nullish() throughout: every one of these is conditionally rendered, and
  // FormData.get() returns null (never undefined) for a field the form did
  // not render — .optional() rejects null. This exact bug shape has bitten
  // this codebase before; see CLAUDE.md's runtime-bug note.
  subscriptionId: z.string().uuid().nullish().or(z.literal("")),
  planId: z.string().uuid().nullish().or(z.literal("")),
  planName: lineField(MAX.label).nullish(),
  durationDays: z.string().nullish(),
  membershipPriceRupees: z.string().nullish(),
  priceOverrideReason: lineField(MAX.note).nullish(),
  renewalMode: z.enum(RENEWAL_MODES).nullish(),
  // .nullish(): an empty/omitted date input still means "today" — resolved
  // (and re-validated against the future) in recordPaymentCore, which is
  // where the member's actual branch timezone is known.
  amountRupees: moneyInputField("Enter an amount."),
  method: z.enum(PAYMENT_METHODS),
  reference: lineField(MAX.line).nullish(),
  paidAtDate: z.string().trim().nullish(),
  // Where a fresh membership begins. May be in the future (an upcoming
  // membership for a member whose last one has ended); empty means "the
  // payment date".
  startDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid membership start date.")
    .nullish()
    .or(z.literal("")),
  idempotencyKey: z.string().uuid(),
  // Set only when the form's displayed amount is exactly the selected
  // plan's price + GST, untouched by the person at the desk (see
  // RecordPaymentForm) — so base + gst always sums to amountRupees exactly.
  // Absent whenever GST doesn't apply or the amount was hand-edited; a
  // payment never gets a GST breakdown that doesn't actually add up.
  gstBaseRupees: z.string().nullish(),
  gstPercent: z.string().nullish(),
  gstAmountRupees: z.string().nullish(),
});

export type RecordMemberPaymentState = {
  error: string | null;
  duplicateSuspected?: boolean;
  /** Starting this membership today would cancel the term(s) listed.
   * Nothing was written. */
  needsConfirmation?: SupersededTerm[];
  /** Set on success when the payment bought a membership, so the form can
   * say what it actually did rather than just closing. */
  membership?: RecordPaymentResult["membership"];
};

/**
 * Record a payment against a member, saying what it is for.
 *
 * Three targets, and the difference between them is the whole point:
 *
 *   - `current` — money towards a membership the member already holds.
 *     Files against that term. Creates nothing.
 *   - `renew`   — money that buys another term. The term is placed by the
 *     server (after the member's last owned day, so nothing already paid
 *     for is destroyed), created immediately for money that has landed, and
 *     created immediately for every manually recorded method.
 *   - `none`    — a payment tied to no membership. Still available, never
 *     the default when the member has a membership.
 */
export async function recordMemberPayment(
  _prev: RecordMemberPaymentState,
  formData: FormData,
): Promise<RecordMemberPaymentState> {
  const parsed = recordMemberPaymentSchema.safeParse({
    memberId: formData.get("memberId"),
    target: formData.get("target"),
    subscriptionId: formData.get("subscriptionId"),
    planId: formData.get("planId"),
    planName: formData.get("planName"),
    durationDays: formData.get("durationDays"),
    membershipPriceRupees: formData.get("membershipPriceRupees"),
    priceOverrideReason: formData.get("priceOverrideReason"),
    renewalMode: formData.get("renewalMode"),
    amountRupees: formData.get("amountRupees"),
    method: formData.get("method"),
    reference: formData.get("reference"),
    paidAtDate: formData.get("paidAtDate"),
    startDate: formData.get("startDate"),
    idempotencyKey: formData.get("idempotencyKey"),
    gstBaseRupees: formData.get("gstBaseRupees"),
    gstPercent: formData.get("gstPercent"),
    gstAmountRupees: formData.get("gstAmountRupees"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }
  const data = parsed.data;

  if (data.target === "current" && !data.subscriptionId) {
    return { error: "Pick which membership this payment is for." };
  }

  const ctx = await getSessionContext();
  // Mirrors the payments_insert RLS policy (is_owner_or_staff) — a trainer
  // has zero payment access (trainer-roles audit #6). Every other write in
  // this file (confirm/reject/refund) already re-checks its own role;
  // recording a payment was the one path relying on RLS alone.
  if (!canRecordPayments(ctx)) {
    return { error: "You don't have permission to record payments." };
  }
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  const supabase = await createClient();

  const renewalIntent: PaymentRenewalIntent | null =
    data.target === "renew"
      ? {
          planId: data.planId || null,
          planName: data.planName ?? null,
          durationDays: data.durationDays ?? null,
          // The membership's own price, which is not necessarily the amount
          // being handed over today — a part payment still buys the whole
          // term at the price it was sold for.
          priceRupees: data.membershipPriceRupees?.trim() || data.amountRupees,
          priceOverrideReason: data.priceOverrideReason ?? null,
          trainerId: null,
          mode: data.renewalMode ?? "chain",
          // A backdated payment starts a *fresh* term on the day the money
          // was actually received. It never moves an extension, which is
          // pinned to the end of what the member already owns.
          // A start date the person picked (possibly in the future) applies
          // only to a fresh term; "Switch immediately" always starts on the
          // payment date, as before.
          requestedStartDate:
            (data.renewalMode !== "now" ? data.startDate?.trim() : "") || data.paidAtDate?.trim() || null,
          confirmSupersede: formData.get("confirmSupersede") === "1",
        }
      : null;

  const gstBaseMinor = data.gstBaseRupees ? toMinorUnits(data.gstBaseRupees) : null;
  const gstAmountMinor = data.gstAmountRupees ? toMinorUnits(data.gstAmountRupees) : null;
  const gstPercentValue = data.gstPercent ? Number(data.gstPercent) : null;
  const gstBreakdown =
    gstBaseMinor !== null && gstAmountMinor !== null && gstPercentValue !== null && Number.isFinite(gstPercentValue)
      ? { baseMinor: gstBaseMinor, percent: gstPercentValue, amountMinor: gstAmountMinor }
      : null;

  const result = await recordPaymentCore(supabase, ctx, {
    memberId: data.memberId,
    subscriptionId: data.target === "current" ? data.subscriptionId || null : null,
    amountRupees: data.amountRupees,
    method: data.method,
    reference: data.reference ?? null,
    paidAtDate: data.paidAtDate ?? null,
    confirmDuplicate: formData.get("confirmDuplicate") === "1",
    idempotencyKey: data.idempotencyKey,
    renewalIntent,
    gstBreakdown,
  });

  if (result.error) return { error: result.error };
  // Both of these mean nothing at all was written — neither the term nor
  // the payment — so the form asks and re-submits.
  if (result.needsConfirmation) return { error: null, needsConfirmation: result.needsConfirmation };
  if (result.duplicateSuspected) return { error: null, duplicateSuspected: true };

  revalidatePath(`/dashboard/members/${data.memberId}`);
  revalidatePath("/dashboard/payments");
  if (result.membership) {
    revalidatePath("/dashboard/members");
    revalidatePath("/dashboard");
  }

  return { error: null, membership: result.membership };
}

const editRecordedPaymentSchema = z.object({
  paymentId: z.string().uuid(),
  amountRupees: moneyInputField("Enter an amount."),
  method: z.enum(PAYMENT_METHODS),
  paidAtDate: z.string().trim().min(1, "Pick the payment date."),
  reference: lineField(MAX.line).nullish(),
  note: lineField(MAX.note).nullish(),
  reason: lineField(MAX.note).min(3, "Explain why this payment is being corrected."),
  // .nullish(): only rendered when an owner has chosen to change the membership
  // period this payment paid for, and the Android app posts this action without them.
  termId: z.string().uuid().nullish().or(z.literal("")),
  termStart: z.string().trim().nullish(),
  termEnd: z.string().trim().nullish(),
});

export type ManagePaymentState = { error: string | null; ok?: boolean };

/** "2026-09-30" for an instant, in the given timezone — for comparing which
 * *day* a payment sits on before and after a correction. */
function dayInZone(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(instant));
}

/** Notifications stay one line, and the free-text reason is the only part
 * of one an owner didn't write themselves. */
function shorten(text: string, max = 140): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

async function memberNameFor(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  memberId: string,
): Promise<string> {
  const { data } = await supabase
    .from("members")
    .select("first_name, last_name")
    .eq("organization_id", organizationId)
    .eq("id", memberId)
    .maybeSingle();
  return data ? `${data.first_name} ${data.last_name ?? ""}`.trim() || "A member" : "A member";
}

export async function editRecordedPayment(
  _prev: ManagePaymentState,
  formData: FormData,
): Promise<ManagePaymentState> {
  const parsed = editRecordedPaymentSchema.safeParse({
    paymentId: formData.get("paymentId"),
    amountRupees: formData.get("amountRupees"),
    method: formData.get("method"),
    paidAtDate: formData.get("paidAtDate"),
    reference: formData.get("reference"),
    note: formData.get("note"),
    reason: formData.get("reason"),
    termId: formData.get("termId"),
    termStart: formData.get("termStart"),
    termEnd: formData.get("termEnd"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };

  const ctx = await getSessionContext();
  if (!canEditPayments(ctx)) return { error: "You don't have permission to edit payments." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  const amountMinor = toMinorUnits(parsed.data.amountRupees);
  if (amountMinor === null || amountMinor <= 0) return { error: "Enter a valid amount greater than zero." };

  const supabase = await createClient();
  const { data: payment } = await supabase
    .from("payments")
    .select("branch_id, member_id, subscription_id, amount_minor, currency, method, paid_at")
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.paymentId)
    .maybeSingle();
  if (!payment) return { error: "Payment not found." };
  const branch = ctx.branches.find((candidate) => candidate.id === payment.branch_id);
  if (!branch) return { error: "Payment not found." };
  const paidAt = resolvePaidAtInstant(parsed.data.paidAtDate, branch.timezone);
  if (paidAt.error) return { error: paidAt.error };

  // A period change rides along with the correction, and is checked up front so a
  // request that could never apply doesn't half-save the payment first.
  const changingPeriod = Boolean(parsed.data.termId && parsed.data.termStart && parsed.data.termEnd);
  if (changingPeriod) {
    if (ctx.role !== "owner") return { error: "Only an owner can change a membership period." };
    if (parsed.data.termId !== payment.subscription_id) {
      return { error: "That membership period isn't the one this payment paid for." };
    }
  }

  const { error } = await supabase.rpc("edit_recorded_payment", {
    p_payment_id: parsed.data.paymentId,
    p_amount_minor: amountMinor,
    p_method: parsed.data.method,
    p_paid_at: paidAt.instant!,
    p_reference: parsed.data.reference?.trim() || null,
    p_note: parsed.data.note?.trim() || null,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: error.message };

  // Tell the owner. The corrected figures change what was reported as
  // collected, so a silent edit is exactly what an owner needs to hear about.
  // Says what actually changed rather than just "edited"; an owner who made
  // the edit themselves gets the same line, like every other payment event.
  const changes: string[] = [];
  if (amountMinor !== payment.amount_minor) {
    changes.push(`${formatMinor(payment.amount_minor, payment.currency)} → ${formatMinor(amountMinor, payment.currency)}`);
  }
  if (parsed.data.method !== payment.method) {
    changes.push(`${methodLabel(payment.method)} → ${methodLabel(parsed.data.method)}`);
  }
  if (dayInZone(paidAt.instant!, branch.timezone) !== dayInZone(payment.paid_at, branch.timezone)) {
    changes.push("date changed");
  }
  const memberName = await memberNameFor(supabase, ctx.organization.id, payment.member_id);
  await createNotification(supabase, {
    organizationId: ctx.organization.id,
    branchId: payment.branch_id,
    type: "payment_edited",
    title: "Payment corrected",
    description: `${memberName} · ${changes.length > 0 ? changes.join(", ") : "details updated"} — ${shorten(parsed.data.reason)}`,
    entityType: "payment",
    entityId: parsed.data.paymentId,
    createdBy: ctx.userId,
  });

  // The payment is corrected by now. If the period then can't be moved (it overlaps
  // another one, say) the owner is told exactly that, and that the payment saved.
  let periodError: string | null = null;
  if (changingPeriod) {
    const moved = await changeTermDatesCore(supabase, ctx, {
      subscriptionId: parsed.data.termId as string,
      startDate: parsed.data.termStart as string,
      endDate: parsed.data.termEnd as string,
      reason: parsed.data.reason,
    });
    periodError = moved.error;
  }

  revalidatePath(`/dashboard/members/${payment.member_id}`);
  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard/payments");
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/reports");
  if (periodError) {
    return { error: `The payment was corrected, but the membership period wasn't changed: ${periodError}` };
  }
  return { error: null, ok: true };
}

/**
 * What editing this payment touches on the membership it paid for — shown in the
 * Edit form so the correction is made with the period, its price and what is left
 * to pay in front of the person making it. Read-only; the numbers come from the
 * database aggregate, never a client-side sum (a colleague's payments are hidden
 * from staff by RLS, so a sum would under-report).
 */
export type EditImpact = {
  error?: string;
  term: {
    id: string;
    planName: string;
    startDate: string;
    endDate: string;
    status: string;
    agreedPriceMinor: number;
    currency: string;
    /** Booked to start after today. */
    upcoming: boolean;
    /** The period's last day has passed. */
    ended: boolean;
  } | null;
  /** Succeeded money on the period other than this payment. */
  otherPaidMinor: number;
  /** This payment's amount as currently recorded. */
  thisPaidMinor: number;
  /** An owner may move a running or frozen period's dates. */
  canChangeDates: boolean;
};

export async function getEditImpact(paymentId: string): Promise<EditImpact> {
  const empty: EditImpact = { term: null, otherPaidMinor: 0, thisPaidMinor: 0, canChangeDates: false };
  const parsed = z.string().uuid().safeParse(paymentId);
  if (!parsed.success) return { ...empty, error: "Payment not found." };

  const ctx = await getSessionContext();
  if (!canEditPayments(ctx)) return { ...empty, error: "You don't have permission to edit payments." };

  const supabase = await createClient();
  const { data: payment } = await supabase
    .from("payments")
    .select("amount_minor, subscription_id, status, provider, branch_id")
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data)
    .maybeSingle();
  if (!payment) return { ...empty, error: "Payment not found." };
  const branch = ctx.branches.find((candidate) => candidate.id === payment.branch_id);
  if (!branch || payment.status !== "succeeded" || payment.provider !== null) {
    return { ...empty, error: "This payment can no longer be edited. Reload the page." };
  }
  if (!payment.subscription_id) return { ...empty, thisPaidMinor: payment.amount_minor };

  const funding = await loadTermFunding(supabase, ctx.organization.id, payment.subscription_id);
  if (!funding || funding.paidMinor === null) {
    return { ...empty, thisPaidMinor: payment.amount_minor, error: "Couldn't check the membership this payment paid for." };
  }
  const todayIso = todayIsoInTimeZone(branch.timezone);
  return {
    term: {
      id: funding.term.id,
      planName: funding.term.planName,
      startDate: funding.term.startDate,
      endDate: funding.term.endDate,
      status: funding.term.status,
      agreedPriceMinor: funding.term.agreedPriceMinor,
      currency: funding.term.currency,
      upcoming: funding.term.startDate > todayIso,
      ended: funding.term.endDate < todayIso,
    },
    otherPaidMinor: Math.max(0, funding.paidMinor - payment.amount_minor),
    thisPaidMinor: payment.amount_minor,
    canChangeDates: ctx.role === "owner" && isOpenTerm(funding.term.status),
  };
}

const voidRecordedPaymentSchema = z.object({
  paymentId: z.string().uuid(),
  reason: lineField(MAX.note).min(3, "Explain why this payment should be voided."),
  // .nullish(): only rendered when the payment bought a membership period,
  // and the Android app posts this action without it. Absent means "keep".
  membershipDecision: z.enum(["revoke", "keep"]).nullish(),
});

/**
 * What voiding this payment means for the membership period it paid for.
 *
 * Voiding used to flip the payment and nothing else, so voiding an
 * accidental renewal left the renewal's period in place with nothing paid —
 * the member then showed a balance due for a period nobody meant to sell.
 * The period can now be cancelled in the same step, but only when this
 * payment is the only money on it (anything else has to be voided or
 * refunded on its own first).
 */
export type VoidImpact = {
  error?: string;
  term: {
    id: string;
    planName: string;
    startDate: string;
    endDate: string;
    agreedPriceMinor: number;
    currency: string;
    /** Booked to start after today — the shape an accidental renewal has. */
    upcoming: boolean;
  } | null;
  /** Null when the period can be cancelled together with the void. */
  cancelBlockedReason: string | null;
  defaultDecision: RefundMembershipDecision;
};

export async function getVoidImpact(paymentId: string): Promise<VoidImpact> {
  const empty: VoidImpact = { term: null, cancelBlockedReason: null, defaultDecision: "keep" };
  const parsed = z.string().uuid().safeParse(paymentId);
  if (!parsed.success) return { ...empty, error: "Payment not found." };

  const ctx = await getSessionContext();
  if (!canVoidPayments(ctx)) return { ...empty, error: "You don't have permission to void payments." };

  const supabase = await createClient();
  const { data: payment } = await supabase
    .from("payments")
    .select("amount_minor, subscription_id, status, provider, branch_id")
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data)
    .maybeSingle();
  if (!payment) return { ...empty, error: "Payment not found." };
  const branch = ctx.branches.find((candidate) => candidate.id === payment.branch_id);
  if (!branch || payment.status !== "succeeded" || payment.provider !== null) {
    return { ...empty, error: "This payment can no longer be voided. Reload the page." };
  }
  if (!payment.subscription_id) return empty;

  const funding = await loadTermFunding(supabase, ctx.organization.id, payment.subscription_id);
  if (!funding) return { ...empty, error: "Couldn't check the membership period. Reload the page." };
  const todayIso = todayIsoInTimeZone(branch.timezone);
  // A period that has already ended has nothing left to cancel.
  if (funding.term.endDate < todayIso) return empty;

  const blocker = ctx.role !== "owner" ? "Only an owner can cancel a membership period." :
    cancelBlocker(funding, payment.amount_minor);
  const upcoming = funding.term.startDate > todayIso;
  return {
    term: {
      id: funding.term.id,
      planName: funding.term.planName,
      startDate: funding.term.startDate,
      endDate: funding.term.endDate,
      agreedPriceMinor: funding.term.agreedPriceMinor,
      currency: funding.term.currency,
      upcoming,
    },
    cancelBlockedReason: blocker,
    // Cancelling is only the default for a period that hasn't started and
    // that this payment alone paid for — an accidental renewal. Anything the
    // member is already using stays unless someone chooses otherwise.
    defaultDecision: blocker === null && upcoming ? "revoke" : "keep",
  };
}

export async function voidRecordedPayment(
  _prev: ManagePaymentState,
  formData: FormData,
): Promise<ManagePaymentState> {
  const parsed = voidRecordedPaymentSchema.safeParse({
    paymentId: formData.get("paymentId"),
    reason: formData.get("reason"),
    membershipDecision: formData.get("membershipDecision"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };

  const ctx = await getSessionContext();
  if (!canVoidPayments(ctx)) return { error: "You don't have permission to void payments." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  const supabase = await createClient();
  const { data: payment } = await supabase
    .from("payments")
    .select("member_id, branch_id, amount_minor, currency, subscription_id")
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.paymentId)
    .maybeSingle();
  if (!payment) return { error: "Payment not found." };

  // Checked before anything is written, so a refusal leaves the payment
  // exactly as it was rather than voided with the period still in place.
  const revokeTermId =
    parsed.data.membershipDecision === "revoke" ? payment.subscription_id : null;
  if (parsed.data.membershipDecision === "revoke" && !revokeTermId) {
    return { error: "This payment is not linked to a membership period." };
  }
  if (revokeTermId) {
    if (ctx.role !== "owner") return { error: "Only an owner can cancel a membership period." };
    const funding = await loadTermFunding(supabase, ctx.organization.id, revokeTermId);
    const blocker = funding ? cancelBlocker(funding, payment.amount_minor) : "Membership period not found.";
    if (blocker) return { error: blocker };
  }

  const { error } = await supabase.rpc(revokeTermId ? "void_recorded_payment_and_cancel_term" : "void_recorded_payment", {
    p_payment_id: parsed.data.paymentId,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: error.message };

  // A void takes money out of revenue, so the owner is told — including when
  // a staff member with the void permission did it.
  const memberName = await memberNameFor(supabase, ctx.organization.id, payment.member_id);
  await createNotification(supabase, {
    organizationId: ctx.organization.id,
    branchId: payment.branch_id,
    type: "payment_voided",
    title: "Payment voided",
    description: `${formatMinor(payment.amount_minor, payment.currency)} · ${memberName}${revokeTermId ? " · membership period cancelled" : ""} — ${shorten(parsed.data.reason)}`,
    entityType: "payment",
    entityId: parsed.data.paymentId,
    createdBy: ctx.userId,
  });

  revalidatePath(`/dashboard/members/${payment.member_id}`);
  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard/payments");
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/reports");
  return { error: null, ok: true };
}

export async function confirmPayment(formData: FormData): Promise<void> {
  const paymentId = z.string().uuid().parse(formData.get("paymentId"));
  const ctx = await getSessionContext();
  // Mirrors the payments_confirm_owner RLS policy — defense-in-depth, not
  // the only gate, so a non-owner gets a clear message instead of an
  // opaque RLS-filtered-to-zero-rows failure.
  if (ctx.role !== "owner") {
    throw new Error("Only an owner can confirm a payment.");
  }
  const supabase = await createClient();

  const { data: payment } = await supabase
    .from("payments")
    .select("branch_id, member_id, status, amount_minor, currency")
    .eq("organization_id", ctx.organization.id)
    .eq("id", paymentId)
    .maybeSingle();

  if (!payment) {
    throw new Error("Payment not found.");
  }
  // Already resolved — by this action on an earlier submit, another tab, or
  // a gateway webhook. Re-confirming would burn a fresh invoice number and
  // overwrite the one already sent on the original receipt email, so this
  // is a no-op, not an error.
  if (payment.status !== "pending_confirmation") {
    revalidatePath("/dashboard/payments");
    return;
  }

  // The .eq("status", ...) guard is defense-in-depth against the narrow
  // race between the check above and this write (e.g. a gateway webhook
  // confirming the same payment in between) — the pre-check above is what
  // actually stops the common case (a double form-submit).
  //
  // No invoice number is attached here. It is allocated only once this
  // update has actually moved a row, the same ordering the gateway webhook
  // uses: allocating first burned a number whenever the guard matched
  // nothing (audit M-1).
  const { data: updated, error } = await supabase
    .from("payments")
    .update({
      status: "succeeded",
      confirmed_by: ctx.userId,
      confirmed_at: new Date().toISOString(),
    })
    .eq("organization_id", ctx.organization.id)
    .eq("id", paymentId)
    .eq("status", "pending_confirmation")
    .select("id")
    .maybeSingle();

  if (error) {
    throw new Error(`Couldn't confirm this payment: ${error.message}`);
  }
  if (!updated) {
    // Something else resolved it between the read above and this write.
    // Nothing to number, notify or receipt — whoever won that race did all
    // three.
    revalidatePath("/dashboard/payments");
    return;
  }

  await attachInvoiceNumber(supabase, paymentId, ctx.organization.name);

  // The membership this transfer was buying, if it was buying one. Runs
  // only after the status-guarded UPDATE above, so a payment that is
  // rejected (cancelPendingPayment) or that some other call already settled
  // never gets here — which is exactly what stops an unconfirmed or refused
  // payment from extending anyone's membership.
  const materialised = await materialiseRenewalIntent(supabase, {
    organizationId: ctx.organization.id,
    gymName: ctx.organization.name,
    paymentId,
    createdBy: ctx.userId,
    // "Payment confirmed" below is this action's one notification.
    skipNotification: true,
  });

  revalidatePath("/dashboard/payments");
  if (materialised.outcome === "created") {
    if (payment.member_id) revalidatePath(`/dashboard/members/${payment.member_id}`);
    revalidatePath("/dashboard/members");
    revalidatePath("/dashboard");
  }

  await createNotification(supabase, {
    organizationId: ctx.organization.id,
    branchId: payment.branch_id,
    type: "payment_received",
    title: "Payment confirmed",
    description: formatMinor(payment.amount_minor, payment.currency),
    entityType: "payment",
    entityId: paymentId,
    createdBy: ctx.userId,
  });

  const organizationId = ctx.organization.id;
  const gymName = ctx.organization.name;
  after(() => deliverPaymentReceipt(supabase, { organizationId, gymName, paymentId }));

  // Raised last, deliberately: the money is confirmed and stays confirmed,
  // and the receipt and notification for it must still go out. Only once
  // all of that has happened is the membership problem surfaced — to the
  // owner, who is standing right there and is the only person who can put
  // it right.
  if (materialised.outcome === "failed") {
    throw new Error(materialised.message);
  }
}

export async function cancelPendingPayment(formData: FormData): Promise<void> {
  const paymentId = z.string().uuid().parse(formData.get("paymentId"));
  const ctx = await getSessionContext();
  // Mirrors the payments_confirm_owner RLS policy (rejecting is a status
  // change same as confirming) — defense-in-depth, not the only gate.
  if (ctx.role !== "owner") {
    throw new Error("Only an owner can reject a payment.");
  }
  const supabase = await createClient();

  const { data: payment } = await supabase
    .from("payments")
    .select("status")
    .eq("organization_id", ctx.organization.id)
    .eq("id", paymentId)
    .maybeSingle();

  if (!payment) {
    throw new Error("Payment not found.");
  }
  // Already resolved — by this action on an earlier submit, another tab, or
  // (if it went through a gateway) a webhook confirming it in the meantime.
  // Rejecting an already-succeeded payment would erase real, already-
  // receipted revenue, so this is a no-op rather than an error, mirroring
  // confirmPayment's own re-entry guard.
  if (payment.status !== "pending_confirmation") {
    revalidatePath("/dashboard/payments");
    return;
  }

  // Note what is deliberately NOT here: nothing materialises the payment's
  // renewal intent. A rejected payment must extend nothing, and the intent
  // columns are left on the row exactly as they were so the record still
  // shows what the member was trying to buy. `materialiseRenewalIntent` is
  // only ever reached from the two paths that move a payment to
  // `succeeded`, and it refuses a payment in any other status anyway.
  //
  // Audit finding M-2: this used to write confirmed_by/confirmed_at — the
  // same columns confirmPayment uses for an actual confirmation — so a
  // rejected payment's permanent record (and audit_log's `after` snapshot,
  // migration 0042) misattributed the rejecter as if they had confirmed it.
  // rejected_by/rejected_at (migration 0051) is the dedicated pair, the
  // same shape as refunded_by/refunded_at.
  const { error } = await supabase
    .from("payments")
    .update({ status: "cancelled", rejected_by: ctx.userId, rejected_at: new Date().toISOString() })
    .eq("organization_id", ctx.organization.id)
    .eq("id", paymentId)
    .eq("status", "pending_confirmation");

  if (error) {
    // A deployment that hasn't applied 0051 yet has no rejected_by/at
    // columns at all — fall back to the pre-fix write rather than failing
    // to reject the payment outright.
    if (isMissingColumnError(error)) {
      const { error: fallbackError } = await supabase
        .from("payments")
        .update({ status: "cancelled", confirmed_by: ctx.userId, confirmed_at: new Date().toISOString() })
        .eq("organization_id", ctx.organization.id)
        .eq("id", paymentId)
        .eq("status", "pending_confirmation");
      if (fallbackError) {
        throw new Error(`Couldn't reject this payment: ${fallbackError.message}`);
      }
    } else {
      throw new Error(`Couldn't reject this payment: ${error.message}`);
    }
  }

  revalidatePath("/dashboard/payments");
}

/** What refunding a payment would mean for the membership it paid for —
 * read from the real rows, with no figure estimated or prorated (this
 * schema has no proration concept to derive one from). */
export type RefundImpact = {
  error?: string;
  term: {
    id: string;
    planName: string;
    startDate: string;
    endDate: string;
    /** Whole days from today to end_date; 0 once it has run out. */
    daysRemaining: number;
    agreedPriceMinor: number;
    currency: string;
    frozen: boolean;
    /** Still live or booked ahead — i.e. there is something left to revoke. */
    stillRunning: boolean;
  } | null;
  /** This payment covers the whole of that term's price on its own. */
  fullyFunds: boolean;
  defaultDecision: RefundMembershipDecision;
};

/**
 * Live status of one payment's automatic WhatsApp receipt, for the Receipt
 * sheet to poll while it is open. The sheet's initial value is rendered by the
 * page, so without this a sent → delivered → read change (driven by Meta's
 * webhook, after the page loaded) would only show up on a manual reload.
 * Read-only, org-scoped and RLS-scoped; returns null when there is no row yet
 * or on any failure, so a poll hiccup never overwrites a status already shown.
 */
export async function getAutoReceiptStatus(paymentId: string): Promise<AutoReceiptStatus | null> {
  const parsed = z.string().uuid().safeParse(paymentId);
  if (!parsed.success) return null;

  const ctx = await getSessionContext();
  const supabase = await createClient();
  try {
    const statuses = await listAutoReceiptStatuses(supabase, ctx.organization.id, [parsed.data]);
    return statuses.get(parsed.data) ?? null;
  } catch {
    return null;
  }
}

export type RefundMembershipDecision = "revoke" | "keep";

/**
 * What the owner is about to decide, resolved before anything is written.
 *
 * A refund used to flip the payment row and nothing else, by explicit
 * design — which left the money and the membership contradicting each
 * other, with no mention of it anywhere in the UI. The decision is now
 * explicit, and this is what makes it an informed one.
 */
export async function getRefundImpact(paymentId: string): Promise<RefundImpact> {
  const empty: RefundImpact = { term: null, fullyFunds: false, defaultDecision: "keep" };
  const parsed = z.string().uuid().safeParse(paymentId);
  if (!parsed.success) return { ...empty, error: "Payment not found." };

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { ...empty, error: "Only an owner can refund a payment." };

  const supabase = await createClient();
  const { data: payment } = await supabase
    .from("payments")
    .select("amount_minor, subscription_id, status")
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data)
    .maybeSingle();

  if (!payment) return { ...empty, error: "Payment not found." };
  if (payment.status !== "succeeded") {
    return { ...empty, error: "Only a succeeded payment can be refunded." };
  }
  if (!payment.subscription_id) return empty;

  const { data: term } = await supabase
    .from("member_subscriptions")
    .select("id, plan_name_snapshot, start_date, end_date, status, agreed_price_minor, currency")
    .eq("organization_id", ctx.organization.id)
    .eq("id", payment.subscription_id)
    .is("deleted_at", null)
    .maybeSingle();

  if (!term) return empty;

  const todayIso = todayIsoInTimeZone(
    ctx.currentBranch?.timezone ?? ctx.organization.default_timezone,
  );
  const stillRunning =
    (LIVE_TERM_STATUSES as readonly string[]).includes(term.status) && term.end_date >= todayIso;
  const fullyFunds = payment.amount_minor >= term.agreed_price_minor;

  return {
    term: {
      id: term.id,
      planName: term.plan_name_snapshot,
      startDate: term.start_date,
      endDate: term.end_date,
      daysRemaining: Math.max(0, daysBetweenIso(todayIso, term.end_date)),
      agreedPriceMinor: term.agreed_price_minor,
      currency: term.currency,
      frozen: term.status === "frozen",
      stillRunning,
    },
    fullyFunds,
    // Revoking is only the default where it is plainly the right answer:
    // this payment paid for the whole of a term the member is still using.
    // A part payment, or a term that has already run out, defaults to
    // leaving the membership exactly as it is.
    defaultDecision: stillRunning && fullyFunds ? "revoke" : "keep",
  };
}

/**
 * Marks a succeeded payment refunded — real accounting/reporting state,
 * not a fabricated one: `refunded` is a genuine payments.status value
 * (migration 0023), distinct from `cancelled` (a payment that never
 * actually succeeded, e.g. a rejected legacy/gateway pending payment).
 *
 * The membership the payment bought is now an explicit part of the
 * decision rather than being silently left alone: `revoke` cancels that
 * term, `keep` leaves it running (a goodwill or partial refund). Because
 * terms are separate rows, revoking an extension cancels only the
 * extension — the term it was chained onto is untouched. Nothing is
 * prorated and nothing is auto-refunded beyond this one payment row.
 */
export async function refundPayment(formData: FormData): Promise<void> {
  const paymentId = z.string().uuid().parse(formData.get("paymentId"));
  // Defaults to `keep`: leaving a membership running is the recoverable
  // mistake, cancelling one is not.
  const decision: RefundMembershipDecision =
    formData.get("membershipDecision") === "revoke" ? "revoke" : "keep";
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    throw new Error("Only an owner can refund a payment.");
  }

  const supabase = await createClient();
  const { data: payment, error: loadError } = await supabase
    .from("payments")
    .select("branch_id, status, amount_minor, currency, subscription_id")
    .eq("organization_id", ctx.organization.id)
    .eq("id", paymentId)
    .maybeSingle();

  if (loadError || !payment) {
    throw new Error("Payment not found.");
  }
  if (payment.status !== "succeeded") {
    throw new Error("Only a succeeded payment can be refunded.");
  }

  const { error } = await supabase
    .from("payments")
    .update({ status: "refunded", refunded_by: ctx.userId, refunded_at: new Date().toISOString() })
    .eq("organization_id", ctx.organization.id)
    .eq("id", paymentId)
    .eq("status", "succeeded");

  if (error) {
    throw new Error(`Couldn't refund this payment: ${error.message}`);
  }

  // Only after the refund itself is recorded — a failure here must not
  // leave a cancelled membership beside a payment that is still counted as
  // revenue. The status guard means a term already cancelled or expired is
  // left exactly as it is.
  if (decision === "revoke" && payment.subscription_id) {
    const { error: revokeError } = await supabase
      .from("member_subscriptions")
      .update({ status: "cancelled" })
      .eq("organization_id", ctx.organization.id)
      .eq("id", payment.subscription_id)
      .in("status", ["active", "frozen"]);

    if (revokeError) {
      revalidatePath("/dashboard/payments");
      throw new Error(
        `The refund was recorded, but the membership it paid for couldn't be cancelled: ${revokeError.message}`,
      );
    }
    revalidatePath("/dashboard/members");
    revalidatePath("/dashboard");
  }

  revalidatePath("/dashboard/payments");

  await createNotification(supabase, {
    organizationId: ctx.organization.id,
    branchId: payment.branch_id,
    type: "payment_refunded",
    title: "Payment refunded",
    description: formatMinor(payment.amount_minor, payment.currency),
    entityType: "payment",
    entityId: paymentId,
    createdBy: ctx.userId,
  });
}
