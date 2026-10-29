/**
 * The rules behind the Add Payment form — what is required, what a method
 * asks for, how the balance is worked out, what the button and the final
 * summary say, and how many days a "Switch immediately" would burn.
 *
 * Pure on purpose (no React, no server imports) so every rule here is covered
 * by `npm run test:payment-form`. This form records real money; the rules
 * that decide whether a submission is allowed must not live only inside a
 * component where nothing exercises them.
 *
 * The server stays the authority: `recordMemberPayment` / `recordPaymentCore`
 * re-check the amount, the date, the cap and the supersede confirmation. Every
 * check here is fast feedback in front of those, never a replacement for them.
 */
import { formatMinorTrimmed as formatMinor, toMinorUnits } from "@/core/money/format";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { daysBetweenIso } from "@/core/membership/status";
import { AMOUNT_OUT_OF_RANGE, isAcceptableAmountMinor } from "@/core/validation/limits";
import type { PaymentTarget } from "@/features/payments/payment-target";

export const PAYMENT_METHOD_OPTIONS = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "cheque", label: "Cheque" },
  { value: "other", label: "Other" },
] as const;

export type PaymentMethodValue = (typeof PAYMENT_METHOD_OPTIONS)[number]["value"];

/** Prefer settling any existing term before suggesting another renewal. */
export function defaultPaymentTarget(
  terms: readonly { status: string; outstandingMinor: number | null }[],
): PaymentTarget {
  if (terms.length === 0) return "none";
  return terms.some((term) => term.status !== "cancelled" &&
    (term.outstandingMinor === null || term.outstandingMinor > 0)) ? "current" : "renew";
}

export function paymentMethodLabel(method: string): string {
  return PAYMENT_METHOD_OPTIONS.find((m) => m.value === method)?.label ?? method;
}

// ── Reference field ─────────────────────────────────────────────────────────

export type ReferenceSpec = {
  /** Cash has nothing to reference, so the field is not drawn at all. */
  show: boolean;
  required: boolean;
  label: string;
  /** Shown when `required` and left empty. */
  missing: string;
};

/**
 * What each method asks for. Bank transfer and cheque leave a trail somebody
 * may need to trace later, so the reference is required there; UPI, card and
 * other stay optional (a UPI transaction ID is welcome but never blocks a
 * payment); cash has no field.
 *
 * Enforced in the web form only. The Android app calls the same server action
 * and does not send a reference, so making the server refuse an empty one
 * would break it — see the audit notes.
 */
export function referenceSpec(method: string): ReferenceSpec {
  switch (method) {
    case "upi":
      return { show: true, required: false, label: "UPI Transaction / UTR ID — optional", missing: "" };
    case "bank_transfer":
      return {
        show: true,
        required: true,
        label: "Bank transaction reference",
        missing: "Enter the bank transaction reference.",
      };
    case "cheque":
      return { show: true, required: true, label: "Cheque number", missing: "Enter the cheque number." };
    case "card":
      return {
        show: true,
        required: false,
        label: "Card receipt / approval code — optional",
        missing: "",
      };
    case "other":
      return { show: true, required: false, label: "Reference / note — optional", missing: "" };
    default:
      return { show: false, required: false, label: "", missing: "" };
  }
}

// ── Amounts ─────────────────────────────────────────────────────────────────

/** What is left to pay once `receivedMinor` is taken, or null when either
 * figure is not known. Never negative: an overpayment is refused elsewhere, not
 * shown as a negative balance. */
export function balanceAfter(payableMinor: number | null, receivedMinor: number | null): number | null {
  if (payableMinor === null || receivedMinor === null) return null;
  return Math.max(0, payableMinor - receivedMinor);
}

/** The typed amount in minor units, or null when it is empty or malformed. The
 * text is never altered — what the person typed is what is validated. */
export function parseAmountMinor(text: string): number | null {
  if (!text.trim()) return null;
  return toMinorUnits(text);
}

// ── Switch immediately ──────────────────────────────────────────────────────

export type DatedTerm = {
  startDate: string;
  endDate: string;
  status: string;
  /** Null when the group is not known (a custom membership) — treated as
   * "might overlap", never as "does not". */
  groupId?: string | null;
};

/**
 * Whole days of a term the member has not used yet. For a term already
 * running this is today → end date, which is the same figure the server's
 * confirmation uses (a term ending on the 5th, looked at on the 6th of the
 * previous year, has 364 left). A term that has not started yet is all unused.
 */
export function unusedDays(term: Pick<DatedTerm, "startDate" | "endDate">, todayIso: string): number {
  if (term.endDate < todayIso) return 0;
  if (term.startDate > todayIso) return daysBetweenIso(term.startDate, term.endDate) + 1;
  return Math.max(0, daysBetweenIso(todayIso, term.endDate));
}

/**
 * The live terms a new membership starting on `newStart` and ending on `newEnd`
 * would cancel. An estimate for the inline warning — the dialog is built from
 * what the server reports, which is exact. Terms in a different group never
 * overlap (a member can hold Main Gym and Zumba at once).
 */
export function termsEndedBySwitch<T extends DatedTerm>(
  terms: T[],
  window: { startDate: string; endDate: string | null; groupId: string | null },
): T[] {
  return terms.filter((t) => {
    if (t.status !== "active" && t.status !== "frozen") return false;
    if (window.groupId && t.groupId && t.groupId !== window.groupId) return false;
    if (t.endDate < window.startDate) return false;
    if (window.endDate && t.startDate > window.endDate) return false;
    return true;
  });
}

export function totalUnusedDays(terms: Pick<DatedTerm, "startDate" | "endDate">[], todayIso: string): number {
  return terms.reduce((sum, t) => sum + unusedDays(t, todayIso), 0);
}

export function daysLabel(days: number): string {
  return `${days} ${days === 1 ? "day" : "days"}`;
}

// ── Validation ──────────────────────────────────────────────────────────────

export type PaymentFormField =
  | "amount"
  | "method"
  | "date"
  | "reference"
  | "package"
  | "membership"
  | "customName"
  | "customDays"
  | "customPrice";

export type PaymentFormValues = {
  target: PaymentTarget;
  method: string;
  amountText: string;
  /** What this payment may not exceed, or null when there is no ceiling (an
   * untied payment, or a balance the server could not compute). */
  payableMinor: number | null;
  paidAtDate: string;
  todayIso: string;
  reference: string;
  /** target = current */
  subscriptionId: string;
  /** target = renew */
  planId: string;
  isCustom: boolean;
  customName: string;
  customDays: string;
  customPrice: string;
};

export type PaymentFormErrors = Partial<Record<PaymentFormField, string>>;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function validatePaymentForm(v: PaymentFormValues): PaymentFormErrors {
  const errors: PaymentFormErrors = {};

  if (v.target === "current" && !v.subscriptionId) {
    errors.membership = "Choose which membership this is for.";
  }

  if (v.target === "renew") {
    if (v.isCustom) {
      if (!v.customName.trim()) errors.customName = "Enter a name.";
      const days = Number(v.customDays);
      if (!v.customDays.trim() || !Number.isInteger(days) || days < 1) {
        errors.customDays = "Enter whole days.";
      }
      if (!v.customPrice.trim()) errors.customPrice = "Enter the price.";
      else if (toMinorUnits(v.customPrice) === null) errors.customPrice = "Enter a valid price.";
    } else if (!v.planId) {
      errors.package = "Choose a package.";
    }
  }

  if (!PAYMENT_METHOD_OPTIONS.some((m) => m.value === v.method)) {
    errors.method = "Choose a payment method.";
  }

  const amountMinor = parseAmountMinor(v.amountText);
  if (!v.amountText.trim()) {
    errors.amount = "Enter the amount received.";
  } else if (amountMinor === null) {
    errors.amount = "Enter a valid amount, like 2500 or 2500.50.";
  } else if (amountMinor <= 0) {
    errors.amount = "Amount must be more than zero.";
  } else if (!isAcceptableAmountMinor(amountMinor)) {
    errors.amount = AMOUNT_OUT_OF_RANGE;
  } else if (v.payableMinor !== null && v.payableMinor > 0 && amountMinor > v.payableMinor) {
    errors.amount = `Can't be more than the ${formatMinor(v.payableMinor)} payable.`;
  }

  if (!v.paidAtDate.trim()) {
    errors.date = "Pick the payment date.";
  } else if (!ISO_DATE.test(v.paidAtDate)) {
    errors.date = "Enter a valid payment date.";
  } else if (v.paidAtDate > v.todayIso) {
    errors.date = "Payment date can't be in the future.";
  }

  const ref = referenceSpec(v.method);
  if (ref.show && ref.required && !v.reference.trim()) {
    errors.reference = ref.missing;
  }

  return errors;
}

// ── Button and summary ──────────────────────────────────────────────────────

export type RenewalChoice = "chain" | "now";

/** The primary button, saying what is about to happen and for how much. Falls
 * back to the plain wording while the amount is not yet a usable figure, so the
 * button never claims an amount nobody has entered. */
export function ctaLabel(args: {
  target: PaymentTarget;
  renewalMode: RenewalChoice;
  receivedMinor: number | null;
  currency: string;
}): string {
  const amount =
    args.receivedMinor !== null && args.receivedMinor > 0 ? ` ${formatMinor(args.receivedMinor, args.currency)}` : "";
  const base = `Record${amount} payment`;
  if (args.target === "renew") {
    return args.renewalMode === "now" ? `${base} & switch membership` : `${base} & renew`;
  }
  return base;
}

export type PaymentSummary = {
  /** "₹19,999 Cash" */
  headline: string;
  received: string;
  lines: string[];
};

export function buildPaymentSummary(args: {
  target: PaymentTarget;
  renewalMode: RenewalChoice;
  currency: string;
  receivedMinor: number | null;
  method: string;
  paidAtDate: string;
  reference: string;
  /** The membership this payment lands on or buys. */
  planName: string | null;
  /** target = renew */
  period: { start: string; end: string | null } | null;
  /** True when a renewal starts on the payment date rather than chaining
   * after an existing term. */
  startsOnPaymentDate: boolean;
  balanceMinor: number | null;
}): PaymentSummary {
  const amount =
    args.receivedMinor !== null && args.receivedMinor > 0 ? formatMinor(args.receivedMinor, args.currency) : "—";
  const lines: string[] = [];

  if (args.target === "renew") {
    const what =
      args.renewalMode === "now"
        ? "Immediate switch"
        : args.startsOnPaymentDate
          ? "New membership"
          : "Membership renewal";
    lines.push(args.planName ? `${what} · ${args.planName}` : what);
    if (args.period?.end) {
      lines.push(`${formatIsoDateForDisplay(args.period.start)} → ${formatIsoDateForDisplay(args.period.end)}`);
    }
  } else if (args.target === "current") {
    lines.push(args.planName ? `Towards ${args.planName}` : "Towards an existing membership");
  } else {
    lines.push("Not tied to a membership");
  }

  if (args.balanceMinor !== null && args.balanceMinor > 0 && args.target !== "none") {
    lines.push(`${formatMinor(args.balanceMinor, args.currency)} will remain unpaid`);
  }
  if (args.reference.trim() && referenceSpec(args.method).show) {
    lines.push(`Ref: ${args.reference.trim()}`);
  }

  return {
    headline: `${amount} ${paymentMethodLabel(args.method)}`,
    received: args.paidAtDate ? `Received ${formatIsoDateForDisplay(args.paidAtDate)}` : "Received —",
    lines,
  };
}
