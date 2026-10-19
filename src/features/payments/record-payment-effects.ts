import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionContext } from "@/core/auth/get-session-context";
import type { Database } from "@/core/db/database.types";
import { formatMinor } from "@/core/money/format";
import { attachInvoiceNumber } from "@/features/payments/invoice-number";
import { deliverPaymentReceipt } from "@/features/payments/receipt-delivery";
import { createNotification } from "@/features/notifications/create-notification";

/** Run only after a new payment has committed, never on an idempotent retry. */
export async function recordPaymentEffects(
  supabase: SupabaseClient<Database>,
  ctx: SessionContext,
  payment: {
    paymentId: string;
    branchId: string;
    amountMinor: number;
    currency: string;
    /** This payment is one part of a membership sale that is already being
     * announced with a single notification — don't add a second row. The
     * invoice number and receipt still happen. */
    skipNotification?: boolean;
  },
) {
  await attachInvoiceNumber(supabase, payment.paymentId, ctx.organization.name);
  if (!payment.skipNotification) {
    await createNotification(supabase, {
      organizationId: ctx.organization.id,
      branchId: payment.branchId,
      type: "payment_received",
      title: "Payment recorded",
      description: formatMinor(payment.amountMinor, payment.currency),
      entityType: "payment",
      entityId: payment.paymentId,
      createdBy: ctx.userId,
    });
  }
  const organizationId = ctx.organization.id;
  const gymName = ctx.organization.name;
  after(() => deliverPaymentReceipt(supabase, { organizationId, gymName, paymentId: payment.paymentId }));
}
