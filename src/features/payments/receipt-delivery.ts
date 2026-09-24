import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { sendAutoPaymentReceipt } from "@/features/whatsapp/auto-notifications";

/**
 * "This payment just became succeeded — tell the member." The single entry
 * point for a receipt going out, so the three paths that can turn a payment
 * succeeded (recordPaymentCore for cash/card/etc., confirmPayment for a
 * manually-confirmed UPI transfer, and settleGatewayPayment for a Razorpay
 * webhook or checkout) cannot drift into sending different things.
 *
 * WhatsApp only, by product decision: a member gets the short
 * `payment_success` confirmation on WhatsApp (only when the gym has Auto
 * Notifications on, a connected number and credit to spend —
 * resolveAutoNotificationState), never the full invoice/receipt email —
 * that stays an owner-side document (visible in-app on the Payments list
 * and Notifications bell; there is currently no separate emailed invoice).
 *
 * `sendPaymentReceiptEmail` (`receipt-email.ts`, unchanged) is deliberately
 * NOT called from here any more — it used to email the member directly.
 * It's left in place for anywhere else that still wants an emailed receipt
 * (e.g. a future owner-facing send), just unreferenced by this automatic
 * path.
 *
 * Called from inside `after()` at every site, so this already runs after the
 * payment's own write has committed and the response has been sent. It
 * therefore must never throw: a failure here is a delivery problem, never a
 * payment problem (spec edge case 5 — "payment succeeds but WhatsApp fails"
 * must leave the payment successful and the invoice intact).
 */
export async function deliverPaymentReceipt(
  supabase: SupabaseClient<Database>,
  params: { organizationId: string; gymName: string; paymentId: string },
): Promise<void> {
  try {
    await sendAutoPaymentReceipt(supabase, params);
  } catch (err) {
    // Recorded, not swallowed silently and not rethrown: the payment is
    // already committed, so there is nothing useful to do here beyond
    // leaving a trace. sendAutoPaymentReceipt additionally persists its own
    // failure on the whatsapp_messages row, which is what the WhatsApp
    // screen's message history shows.
    console.error("[receipt-delivery] channel failed", {
      paymentId: params.paymentId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
