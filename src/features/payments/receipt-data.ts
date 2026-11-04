import { formatMinor } from "@/core/money/format";
import { formatE164ForDisplay } from "@/core/phone/normalize";
import { methodLabel } from "@/features/payments/method-label";
import { describeInstrument, extractVpa } from "@/features/payment-gateway/instrument";
import { paymentDateLabel, differsByDay } from "@/features/payments/format-payment-date";

export type ReceiptStatus = "pending_confirmation" | "succeeded" | "cancelled" | "refunded" | "voided";

/**
 * Everything the professional receipt (in-sheet preview, generated image,
 * and WhatsApp message) is built from — assembled once here so all three
 * render surfaces stay in sync and none of them re-derive a label/format
 * differently. Every field is either a real stored value or explicitly
 * null/omitted; nothing here is fabricated (the tagline is only ever the
 * gym's own, from Settings). GST rows
 * (Base amount / GST %) appear only when the underlying payment actually
 * has base_amount_minor/gst_amount_minor set — never shown for a payment
 * that didn't go through GST (migration 0058).
 */
export type ReceiptData = {
  gym: {
    name: string;
    /** Two-letter monogram, same convention as the header's org badge
     * (BranchSwitchSheet) — shown whenever logoUrl is null (no logo
     * uploaded yet, or it failed to load) so a gym never renders without
     * some form of "logo" on its receipt. */
    initials: string;
    /** Optional slogan under the name (organizations.tagline, migration
     * 0112) — null hides the row entirely on every render surface. */
    tagline: string | null;
    /** A gym-uploaded logo (Settings → Gym logo, migration 0018) — null
     * until the owner uploads one, in which case every render surface
     * falls back to the initials monogram above. */
    logoUrl: string | null;
    contactPhone: string | null;
    contactEmail: string | null;
    /** Street/city/state/postcode/country joined into one display line,
     * or null when the gym hasn't filled in an address yet. */
    addressLabel: string | null;
  };
  member: {
    name: string;
    phoneE164: string | null;
    phoneDisplay: string | null;
  };
  payment: {
    amountMinor: number;
    currency: string;
    amountLabel: string;
    method: string;
    methodLabel: string;
    status: ReceiptStatus;
    statusLabel: string;
    /** The day the money was actually received (payments.paid_at, resolved
     * in the branch's own timezone) — not when the row was typed in, which
     * is the separate "Recorded" detail row below when it differs. Date
     * only, not a time — payment date is now itself a plain calendar date
     * the owner picked, not an instant with a time worth showing. */
    dateLabel: string;
    /** The day this row was actually entered into MyFitDesk
     * (payments.created_at), only when it differs from `dateLabel`'s day —
     * null when they're the same, so "Recorded {x}" is only shown when it's
     * genuinely new information. */
    recordedAtLabel: string | null;
    reference: string | null;
    invoiceNumber: string | null;
    instrument: string | null;
    paidFrom: string | null;
    planName: string | null;
    covers: string | null;
    nextExpiryLabel: string | null;
    branchName: string | null;
    collectedByName: string | null;
    /** The single line-item label sitting above the detail rows. The plan
     * the money was actually for, or a neutral fallback — deliberately
     * never the payment method, which has its own row directly below it
     * (using it here printed the same word twice: a "Cash / \u20b91,800.00"
     * line item stacked on a "Payment method / Cash" row). */
    lineItemLabel: string;
    /** The ordered label/value rows under "Payment details", assembled
     * once here so the in-app receipt and the exported PNG iterate the
     * same list and can't drift apart — each renderer used to build its
     * own. Only rows backed by real stored data are included; a row is
     * omitted entirely rather than shown empty or invented. */
    detailRows: { label: string; value: string }[];
  };
};

/** Two-letter monogram for a gym name — the initials of its first two
 * significant words ("The Oxygen Gym" -> "OG"), falling back to the first
 * two characters for a single-word name ("MyFitDesk" -> "MY"). A blind
 * two-character slice used to render "The Oxygen Gym" as "TH", which is
 * what the design's own badge shows this should be. */
function monogramFor(name: string): string {
  const words = name
    .split(/\s+/)
    .filter(Boolean)
    .filter((word, index, all) => !(index === 0 && all.length > 1 && /^(the|a|an)$/i.test(word)));
  const letters = words
    .map((word) => [...word].find((ch) => /\p{L}|\p{N}/u.test(ch)))
    .filter((ch): ch is string => Boolean(ch));
  if (letters.length >= 2) return (letters[0] + letters[1]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

export function buildReceiptData(input: {
  gymName: string;
  gymTagline?: string | null;
  gymLogoUrl?: string | null;
  gymContactPhone?: string | null;
  gymContactEmail?: string | null;
  gymAddressLine?: string | null;
  gymCity?: string | null;
  gymState?: string | null;
  gymPostalCode?: string | null;
  gymCountry?: string | null;
  memberName: string;
  memberPhone?: string | null;
  amountMinor: number;
  currency: string;
  method: string;
  status: ReceiptStatus;
  reference: string | null;
  paidAt: string;
  /** When this row was actually entered into MyFitDesk — `payments.created_at`,
   * never edited after insert. Only shown as a distinct "Recorded" row when
   * it falls on a different calendar day than `paidAt` (see `timeZone`
   * below); a payment recorded the same day it was received doesn't need
   * the date repeated twice. */
  createdAt?: string | null;
  /** The branch's own timezone, for resolving both `paidAt` and `createdAt`
   * to a calendar day. Defaults to this app's most common branch timezone
   * when a caller doesn't have it on hand (matches the fallback already used
   * for gym-level timezone lookups elsewhere in this app). */
  timeZone?: string | null;
  covers?: string | null;
  branchName?: string | null;
  collectedByName?: string | null;
  provider?: "razorpay" | "phonepe" | null;
  providerMetadata?: Record<string, unknown> | null;
  invoiceNumber?: string | null;
  planName?: string | null;
  nextExpiryOn?: string | null;
  /** Present only when this payment went through a GST-enabled plan —
   * migration 0058's payments.base_amount_minor/gst_percent/gst_amount_minor.
   * amountMinor above already equals baseAmountMinor + gstAmountMinor; these
   * are shown purely so tax stays separately identifiable on the document,
   * not re-derived from them. */
  baseAmountMinor?: number | null;
  gstPercent?: number | null;
  gstAmountMinor?: number | null;
  /** What's still owed on the membership this payment was recorded against,
   * *after* this payment — a caller with DB access computes it (see
   * receipt-email.ts) via the same `subscription_paid_minor` RPC the record
   * -payment form itself uses. Null/undefined/0 omits the row entirely, so
   * a fully-paid or untied payment's receipt looks exactly as it always has. */
  balanceDueMinor?: number | null;
}): ReceiptData {
  const gymName = input.gymName || "MyFitDesk";
  const timeZone = input.timeZone || "Asia/Kolkata";

  const addressParts = [
    input.gymAddressLine,
    [input.gymCity, input.gymState].filter(Boolean).join(", "),
    input.gymPostalCode,
    input.gymCountry,
  ].filter((part): part is string => Boolean(part && part.trim()));

  const statusLabel =
    input.status === "succeeded"
      ? "Paid"
      : input.status === "pending_confirmation"
        ? "Pending confirmation"
        : input.status === "refunded"
          ? "Refunded"
          : input.status === "voided"
            ? "Voided"
          : "Cancelled";

  const instrument = input.provider ? describeInstrument(input.providerMetadata ?? null) : null;
  const paidFrom = input.provider ? extractVpa(input.providerMetadata ?? null) : null;

  const nextExpiryLabel = input.nextExpiryOn
    ? new Date(`${input.nextExpiryOn}T00:00:00.000Z`).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : null;

  const resolvedMethodLabel = methodLabel(input.method);
  const branchName = input.branchName ?? null;
  const collectedByName = input.collectedByName ?? null;
  const covers = input.covers ?? null;

  // The day the money was actually received — not the moment this row was
  // typed in, which is `input.createdAt` (see the field's own doc comment).
  const dateLabel = paymentDateLabel(input.paidAt, timeZone, true);
  const recordedAtLabel =
    input.createdAt && differsByDay(input.paidAt, input.createdAt, timeZone)
      ? paymentDateLabel(input.createdAt, timeZone, true)
      : null;

  const hasGst =
    input.baseAmountMinor !== null &&
    input.baseAmountMinor !== undefined &&
    input.gstAmountMinor !== null &&
    input.gstAmountMinor !== undefined;

  const detailRows: { label: string; value: string }[] = [
    { label: "Payment method", value: resolvedMethodLabel },
  ];
  if (hasGst) {
    detailRows.push({ label: "Base amount", value: formatMinor(input.baseAmountMinor!, input.currency) });
    detailRows.push({
      label: `GST${input.gstPercent !== null && input.gstPercent !== undefined ? ` (${input.gstPercent}%)` : ""}`,
      value: formatMinor(input.gstAmountMinor!, input.currency),
    });
  }
  if (instrument) detailRows.push({ label: "Instrument", value: instrument });
  if (paidFrom) detailRows.push({ label: "Paid from", value: paidFrom });
  if (input.reference) {
    detailRows.push({ label: input.method === "upi" ? "UPI ref" : "Reference", value: input.reference });
  }
  if (covers) detailRows.push({ label: "Membership period", value: covers });
  if (input.balanceDueMinor) {
    detailRows.push({ label: "Balance due", value: formatMinor(input.balanceDueMinor, input.currency) });
  }
  if (branchName) detailRows.push({ label: "Branch", value: branchName });
  if (collectedByName) detailRows.push({ label: "Collected by", value: collectedByName });
  // Only shown when it's genuinely different information — a payment
  // recorded the same day it was received doesn't need "Recorded" repeating
  // the date already at the top of the receipt.
  if (recordedAtLabel) detailRows.push({ label: "Recorded", value: recordedAtLabel });

  return {
    gym: {
      name: gymName,
      initials: monogramFor(gymName),
      tagline: input.gymTagline?.trim() || null,
      logoUrl: input.gymLogoUrl ?? null,
      contactPhone: input.gymContactPhone ?? null,
      contactEmail: input.gymContactEmail ?? null,
      addressLabel: addressParts.length > 0 ? addressParts.join(", ") : null,
    },
    member: {
      name: input.memberName,
      phoneE164: input.memberPhone ?? null,
      phoneDisplay: input.memberPhone ? formatE164ForDisplay(input.memberPhone) : null,
    },
    payment: {
      amountMinor: input.amountMinor,
      currency: input.currency,
      amountLabel: formatMinor(input.amountMinor, input.currency),
      method: input.method,
      methodLabel: resolvedMethodLabel,
      status: input.status,
      statusLabel,
      dateLabel,
      recordedAtLabel,
      reference: input.reference,
      invoiceNumber: input.invoiceNumber ?? null,
      instrument,
      paidFrom,
      planName: input.planName ?? null,
      covers,
      nextExpiryLabel,
      branchName,
      collectedByName,
      lineItemLabel: input.planName ?? "Membership fee",
      detailRows,
    },
  };
}
