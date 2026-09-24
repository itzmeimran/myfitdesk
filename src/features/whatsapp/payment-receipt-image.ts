import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { loadPaymentReceiptContext } from "@/features/payments/receipt-context";
import { renderReceiptPngServer } from "@/features/payments/receipt-image-server";
import { uploadWhatsAppMedia } from "@/features/whatsapp/server/graph-client";

export type PaymentReceiptSend = {
  /** The Meta media id the `membership_payment_receipt` template's IMAGE
   * header references. */
  mediaId: string;
  /** Every named parameter the approved template needs, in the shape
   * `sendNamedTemplateMessage` expects — see the `namedParameters` list on
   * this template's entry in meta-managed-templates.ts, which this must
   * stay in sync with. */
  namedVariables: Record<string, string>;
};

/**
 * Everything the `membership_payment_receipt` managed-WABA send needs
 * beyond what's already on the queued row: the receipt card rendered as a
 * PNG and uploaded to Meta (for the header), and the nine named body
 * variables the approved template was submitted with. The one place that
 * combines "the payments feature's receipt renderer" with "the WhatsApp
 * feature's Graph client" — kept in `features/whatsapp/` (not
 * `features/payments/`) since it's the WhatsApp send path that needs it,
 * mirroring how `receipt-email.ts` similarly reaches into the email
 * feature from inside payments.
 *
 * Returns `null` (never throws) when the payment/member context can't be
 * loaded — the caller (`dispatchQueuedWhatsAppMessage`) treats that the
 * same as any other dispatch failure. Rendering/upload failures DO throw,
 * since those are exactly the transient-vs-permanent cases the queue's own
 * retry/backoff classification already handles (see `isTransientMetaError`
 * in queue.ts) — swallowing them here would turn a retryable network
 * hiccup into a silently-missing image instead.
 */
export async function buildPaymentReceiptSend(
  supabase: SupabaseClient<Database>,
  params: { organizationId: string; gymName: string; paymentId: string; phoneNumberId: string; accessToken: string },
): Promise<PaymentReceiptSend | null> {
  const context = await loadPaymentReceiptContext(supabase, {
    organizationId: params.organizationId,
    gymName: params.gymName,
    paymentId: params.paymentId,
  });
  if (!context) return null;

  const png = await renderReceiptPngServer(context.receipt);
  const { mediaId } = await uploadWhatsAppMedia(params.phoneNumberId, params.accessToken, png, "image/png");

  const { payment, member } = context.receipt;
  // Every named parameter is required by Meta — a template send with a
  // missing one is refused outright — so an unavailable field falls back
  // to a plain, honest placeholder rather than omitting the parameter.
  const namedVariables: Record<string, string> = {
    name: member.name || "there",
    to_gym_name: params.gymName,
    plan_name: payment.planName ?? "Membership",
    start_date: context.subscriptionPeriod ? formatIsoDateForDisplay(context.subscriptionPeriod.startDate) : "—",
    end_date: context.subscriptionPeriod ? formatIsoDateForDisplay(context.subscriptionPeriod.endDate) : "—",
    amount: payment.amountLabel,
    payment_method: payment.methodLabel,
    payment_date: payment.dateLabel,
    receipt_number: payment.invoiceNumber ?? "—",
  };

  return { mediaId, namedVariables };
}
