/**
 * Builds the customer-facing WhatsApp receipt text — shared by "Share
 * receipt" and "Send receipt to member" so both stay in sync. Deliberately
 * plain, jargon-free, and limited to fields this schema actually has (no
 * invented invoice-sequence-free "invoice number", no fabricated "paid
 * from" VPA) — see ReceiptSheet.tsx's own comment for which fields are
 * real vs. gateway-only.
 */
export function buildReceiptMessage(input: {
  gymName: string;
  gymContactPhone?: string | null;
  gymContactEmail?: string | null;
  receiptNumber?: string | null;
  memberName: string;
  memberPhone?: string | null;
  amountLabel: string;
  dateLabel: string;
  method: string;
  planName?: string | null;
  statusLabel: string;
  nextExpiryLabel?: string | null;
}): string {
  const lines: string[] = [`*${input.gymName}*`, ""];

  if (input.receiptNumber) lines.push(`Receipt: ${input.receiptNumber}`);
  lines.push(`Member: ${input.memberName}`);
  if (input.memberPhone) lines.push(`Mobile: ${input.memberPhone}`);
  lines.push(`Date: ${input.dateLabel}`);
  lines.push(`Amount: ${input.amountLabel}`);
  lines.push(`Method: ${input.method}`);
  if (input.planName) lines.push(`Plan: ${input.planName}`);
  lines.push(`Status: ${input.statusLabel}`);
  if (input.nextExpiryLabel) lines.push(`Valid until: ${input.nextExpiryLabel}`);

  lines.push("", "Thank you for being with us!");

  const contact = [input.gymContactPhone, input.gymContactEmail].filter(Boolean).join(" · ");
  if (contact) lines.push(contact);

  return lines.join("\n");
}
