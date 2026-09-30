import type { ReceiptData } from "@/features/payments/receipt-data";

/**
 * Builds the short, professional WhatsApp message that accompanies a
 * receipt — shared by "Share via WhatsApp" and "WhatsApp Member" so both
 * stay in sync. Deliberately concise: this is the chat message, not the
 * receipt itself (see receipt-image.ts for the actual branded receipt) —
 * it doesn't repeat every field, matching the "keep it short" brief.
 */
export function buildReceiptMessage(data: ReceiptData, opts?: { attached?: boolean }): string {
  const { gym, member, payment } = data;
  const lines: string[] = ["🧾 *Payment Receipt*", ""];

  lines.push(`Hi ${member.name || "there"},`, "");

  if (payment.status === "succeeded") {
    lines.push(`Your payment of ${payment.amountLabel} has been successfully received by ${gym.name}.`);
  } else if (payment.status === "pending_confirmation") {
    lines.push(`Your payment of ${payment.amountLabel} to ${gym.name} is awaiting confirmation.`);
  } else if (payment.status === "refunded") {
    lines.push(`Your payment of ${payment.amountLabel} to ${gym.name} has been refunded.`);
  } else if (payment.status === "voided") {
    lines.push(`This ${payment.amountLabel} payment record at ${gym.name} was voided.`);
  } else {
    lines.push(`Your payment of ${payment.amountLabel} to ${gym.name} was cancelled.`);
  }
  lines.push("");

  if (payment.invoiceNumber) lines.push(`Receipt No: ${payment.invoiceNumber}`);
  lines.push(`Payment Method: ${payment.methodLabel}`);
  lines.push(`Payment Date: ${payment.dateLabel}`);
  lines.push("");

  lines.push(`Thank you for choosing ${gym.name}! 💪`);

  if (opts?.attached) {
    lines.push("", "Your payment receipt is attached.");
  }

  return lines.join("\n");
}
