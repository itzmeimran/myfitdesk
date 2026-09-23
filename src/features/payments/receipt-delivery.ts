import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { sendPaymentReceiptEmail } from "@/features/payments/receipt-email";
import { sendAutoPaymentReceipt } from "@/features/whatsapp/auto-notifications";

/**
 * "This payment just became succeeded — tell the member." The single entry
 * point for every channel a receipt goes out on, so the three paths that can
 * turn a payment succeeded (recordPaymentCore for cash/card/etc.,
 * confirmPayment for a manually-confirmed UPI transfer, and
 * settleGatewayPayment for a Razorpay webhook or checkout) cannot drift into
 * sending different things.
 *
 * Both channels are independent and neither is allowed to affect the other or
 * the payment itself:
 *   * Email goes whenever the member has an email on file, exactly as before
 *     — unchanged, and deliberately NOT gated on WhatsApp's settings.
 *   * WhatsApp goes only when the gym has Auto Notifications on, a connected
 *     number and credit to spend (resolveAutoNotificationState).
 *
 * Called from inside `after()` at every site, so this already runs after the
 * payment's own write has committed and the response has been sent. It
 * therefore must never throw: a failure in either channel is a delivery
 * problem, never a payment problem (spec edge case 5 — "payment succeeds but
 * WhatsApp fails" must leave the payment successful and the invoice intact).
 * Each channel is awaited in its own try/catch so one failing cannot suppress
 * the other.
 */
export async function deliverPaymentReceipt(
  supabase: SupabaseClient<Database>,
  params: { organizationId: string; gymName: string; paymentId: string },
): Promise<void> {
  const results = await Promise.allSettled([
    sendPaymentReceiptEmail(supabase, params),
    sendAutoPaymentReceipt(supabase, params),
  ]);

  for (const result of results) {
    if (result.status === "rejected") {
      // Recorded, not swallowed silently and not rethrown: the payment is
      // already committed, so there is nothing useful to do here beyond
      // leaving a trace. The WhatsApp half additionally persists its own
      // failure on the whatsapp_messages row, which is what the WhatsApp
      // screen's message history shows.
      console.error("[receipt-delivery] channel failed", {
        paymentId: params.paymentId,
        error: result.reason instanceof Error ? result.reason.message : String(result.reason),
      });
    }
  }
}
