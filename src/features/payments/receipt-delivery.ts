import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { sendPaymentReceiptEmail } from "@/features/payments/receipt-email";

/**
 * "This payment just became succeeded — tell the member." The single entry
 * point for every channel a receipt goes out on, so the three paths that can
 * turn a payment succeeded (recordPaymentCore for cash/card/etc.,
 * confirmPayment for a manually-confirmed UPI transfer, and
 * settleGatewayPayment for a Razorpay webhook or checkout) cannot drift into
 * sending different things.
 *
 * Email only, by product decision: a member never gets an unsolicited
 * "payment successful" WhatsApp text — email goes whenever the member has an
 * email on file, exactly as before.
 *
 * The automatic WhatsApp payment-success send (`sendAutoPaymentReceipt`,
 * migration 0069) is deliberately NOT called from here any more. The
 * underlying template, queue and credit machinery are left in place
 * (`auto-notifications.ts`) in case this is revisited, but nothing invokes
 * it — a gym owner can still hand a receipt to a member manually via
 * ReceiptSheet's "Send to member" (a plain `wa.me` deep link the owner sends
 * themselves, not this app messaging the member on the gym's behalf).
 *
 * Called from inside `after()` at every site, so this already runs after the
 * payment's own write has committed and the response has been sent. It
 * therefore must never throw: a failure here is a delivery problem, never a
 * payment problem (spec edge case 5 — "payment succeeds but the receipt
 * fails" must leave the payment successful and the invoice intact).
 */
export async function deliverPaymentReceipt(
  supabase: SupabaseClient<Database>,
  params: { organizationId: string; gymName: string; paymentId: string },
): Promise<void> {
  try {
    await sendPaymentReceiptEmail(supabase, params);
  } catch (err) {
    // Recorded, not swallowed silently and not rethrown: the payment is
    // already committed, so there is nothing useful to do here beyond
    // leaving a trace.
    console.error("[receipt-delivery] channel failed", {
      paymentId: params.paymentId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
