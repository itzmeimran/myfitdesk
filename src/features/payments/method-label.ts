/** Human-readable label for a payment method, shared by every screen that
 * lists payments (Transactions, member payment history, receipts). */
export function methodLabel(method: string): string {
  if (method === "upi") return "UPI";
  if (method === "bank_transfer") return "Bank transfer";
  return method.charAt(0).toUpperCase() + method.slice(1);
}
