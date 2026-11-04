import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { sendEmail } from "@/features/email/email.service";
import { paymentReceiptEmail } from "@/features/email/templates";
import { loadPaymentReceiptContext } from "@/features/payments/receipt-context";
import { renderReceiptImageServer } from "@/features/payments/receipt-image-server";

/** Sends the payment-receipt email for one succeeded payment, if the member
 * has an email on file. Shared by every "a payment just became succeeded"
 * path — recordPayment (cash/card/etc., succeeds immediately),
 * confirmPayment (UPI, once the owner manually confirms it), and the
 * payment-gateway webhook (once a connected gateway confirms it) — plain
 * module rather than living inside a "use server" actions file, since a
 * webhook Route Handler (outside src/features/**) needs to call it too. */
export async function sendPaymentReceiptEmail(
  supabase: SupabaseClient<Database>,
  params: { organizationId: string; gymName: string; paymentId: string },
): Promise<void> {
  // The same ReceiptData the in-app receipt (PaymentReceiptDocument), the shared
  // PNG (receipt-image.ts/receipt-image-server.ts) and the WhatsApp
  // receipt image are all built from, so every surface shows identical
  // fields from one source — see receipt-context.ts.
  const context = await loadPaymentReceiptContext(supabase, params);
  if (!context || !context.memberEmail) return;

  const receiptCid = "payment-receipt@myfitdesk";
  const [{ subject, html, text }, receiptImage] = await Promise.all([
    Promise.resolve(paymentReceiptEmail(context.receipt, receiptCid)),
    renderReceiptImageServer(context.receipt),
  ]);
  await sendEmail({
    to: context.memberEmail,
    subject,
    html,
    text,
    organizationId: params.organizationId,
    memberId: context.memberId,
    emailType: "payment_receipt",
    attachments: [
      {
        filename: "payment-receipt.jpg",
        content: receiptImage.buffer,
        contentType: receiptImage.mimeType,
        cid: receiptCid,
        contentDisposition: "inline",
      },
    ],
  });
}
