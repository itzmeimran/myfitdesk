import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingColumnError, isMissingFunctionError } from "@/core/db/missing-table";
import { displayName } from "@/core/text/display-name";
import { sendSystemEmail } from "@/features/email/system-email";
import { whatsappCreditReceiptEmail } from "@/features/email/templates";
import {
  invoiceAmountLabel,
  invoiceDateLabel,
  loadInvoiceParty,
  renderInvoicePdf,
  type InvoiceParty,
  type InvoiceView,
} from "@/features/billing/invoice-pdf";
import { describeInstrument } from "@/features/payment-gateway/instrument";

/**
 * The receipt for a WhatsApp credit purchase: the same invoice PDF the owner
 * can download from History, and an email carrying it as an attachment.
 * "Gym owner pays MyFitDesk", so it sits beside the subscription receipt
 * (billing/settle-platform-payment.ts), not the member-receipt workflows.
 */

type PurchaseForInvoice = {
  credits: number;
  amount_minor: number;
  currency: string;
  paid_at: string | null;
  provider_payment_id: string | null;
  provider_metadata: Record<string, unknown> | null;
};

const creditsLabel = (credits: number) => new Intl.NumberFormat("en-IN").format(credits);

/** The invoice's content, from a succeeded purchase and its billing party. */
export function buildWhatsAppCreditInvoiceView(
  party: InvoiceParty,
  purchase: PurchaseForInvoice,
  invoiceNumber: string,
): InvoiceView {
  const paidOn = invoiceDateLabel(purchase.paid_at, party.timeZone);
  const total = invoiceAmountLabel(purchase.amount_minor, purchase.currency);
  const instrument = describeInstrument(purchase.provider_metadata);

  const paymentRows: InvoiceView["paymentRows"] = [["Payment date", paidOn]];
  if (instrument) paymentRows.push(["Method", instrument]);
  if (purchase.provider_payment_id) paymentRows.push(["Transaction ID", purchase.provider_payment_id]);
  paymentRows.push(["Status", "Paid · Credits added", true]);

  return {
    title: "WhatsApp Credits Invoice",
    invoiceNumber,
    invoiceDate: paidOn,
    paidOn,
    total,
    subtotal: total,
    discount: null,
    gymName: party.gymName,
    billingContact: party.billingContact,
    addressLines: party.addressLines,
    phone: party.phone,
    email: party.email,
    paymentRows,
    table: {
      headers: ["Description", "Credits purchased", "Amount"],
      cells: [`WhatsApp Credits · ${creditsLabel(purchase.credits)} pack`, creditsLabel(purchase.credits), total],
      widths: [null, 170, 120],
    },
    totals: "credits",
    // Paid in full at checkout — there is never a balance on a credit pack.
    balanceDue: invoiceAmountLabel(0, purchase.currency),
  };
}

/**
 * Numbers the purchase (idempotent) and returns its invoice number, or null
 * when migration 0106 has not been applied yet. Must run with a client that
 * may call the allocator — the service role.
 */
export async function ensureWhatsAppCreditInvoiceNumber(
  supabase: SupabaseClient<Database>,
  purchaseId: string,
): Promise<string | null> {
  const { data, error } = await supabase.rpc("attach_whatsapp_credit_invoice", { p_purchase_id: purchaseId });
  if (error) {
    if (isMissingFunctionError(error) || isMissingColumnError(error)) return null;
    throw new Error(error.message);
  }
  return typeof data === "string" ? data : null;
}

/**
 * Called once a purchase has settled (from `settleWhatsAppCreditPurchase`,
 * which both the checkout-verify action and the billing webhook go through).
 * Claims the receipt at-most-once, then sends it after the response so the
 * owner is never kept waiting on SMTP. Never throws: the credits are already
 * in the balance, and a failed email must not read as a failed payment.
 */
export async function scheduleWhatsAppCreditReceipt(
  supabase: SupabaseClient<Database>,
  purchaseId: string,
  balance: number | null,
): Promise<void> {
  try {
    const invoiceNumber = await ensureWhatsAppCreditInvoiceNumber(supabase, purchaseId);

    const { data: purchase, error } = await supabase
      .from("whatsapp_credit_purchases")
      .update({ receipt_claimed_at: new Date().toISOString() })
      .eq("id", purchaseId)
      .eq("status", "succeeded")
      .is("receipt_claimed_at", null)
      .select("organization_id, credits, amount_minor, currency, paid_at, provider_payment_id, provider_metadata, initiated_by")
      .maybeSingle();
    if (error) {
      if (isMissingColumnError(error)) {
        console.error("WHATSAPP CREDITS: receipt email skipped — migration 0106 has not been applied.");
        return;
      }
      throw new Error(error.message);
    }
    if (!purchase) return; // already claimed by the other settle path

    after(() => sendWhatsAppCreditReceiptEmail(supabase, purchase, purchaseId, invoiceNumber, balance));
  } catch (err) {
    console.error(
      `WHATSAPP CREDITS: receipt not scheduled for purchase ${purchaseId} — ${err instanceof Error ? err.message : "unknown error"}`,
    );
  }
}

async function sendWhatsAppCreditReceiptEmail(
  supabase: SupabaseClient<Database>,
  purchase: PurchaseForInvoice & { organization_id: string; initiated_by: string | null },
  purchaseId: string,
  invoiceNumber: string | null,
  balance: number | null,
): Promise<void> {
  try {
    const party = await loadInvoiceParty(supabase, purchase.organization_id, purchase.initiated_by);
    if (!party) return;

    // Whoever paid, or failing that any owner — the money landed either way
    // and someone at the gym should have the record.
    let owner: { email: string | null; first_name: string | null; last_name: string | null } | null = null;
    if (purchase.initiated_by) {
      const { data } = await supabase
        .from("staff_memberships")
        .select("email, first_name, last_name")
        .eq("organization_id", purchase.organization_id)
        .eq("user_id", purchase.initiated_by)
        .maybeSingle();
      owner = data;
    }
    if (!owner?.email) {
      const { data } = await supabase
        .from("staff_memberships")
        .select("email, first_name, last_name")
        .eq("organization_id", purchase.organization_id)
        .eq("role", "owner")
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      owner = data;
    }
    if (!owner?.email) return;

    let attachments: Array<{ filename: string; content: Buffer; contentType: string }> | undefined;
    if (invoiceNumber) {
      try {
        const pdf = renderInvoicePdf(buildWhatsAppCreditInvoiceView(party, purchase, invoiceNumber));
        attachments = [
          {
            filename: `${invoiceNumber.replace(/[^a-z0-9-]+/gi, "-")}.pdf`,
            content: Buffer.from(pdf),
            contentType: "application/pdf",
          },
        ];
      } catch (err) {
        // The receipt still goes out without the PDF; it can be downloaded
        // from WhatsApp → History at any time.
        console.error(
          `WHATSAPP CREDITS: invoice PDF failed for purchase ${purchaseId} — ${err instanceof Error ? err.message : "unknown error"}`,
        );
      }
    }

    const { subject, html, text } = whatsappCreditReceiptEmail({
      ownerName: displayName({ firstName: owner.first_name, lastName: owner.last_name, email: owner.email }),
      gymName: party.gymName,
      credits: creditsLabel(purchase.credits),
      amount: invoiceAmountLabel(purchase.amount_minor, purchase.currency),
      invoiceNumber,
      paidAt: invoiceDateLabel(purchase.paid_at, party.timeZone),
      balance: balance === null ? null : `${creditsLabel(balance)} credits`,
      attached: Boolean(attachments),
    });

    const result = await sendSystemEmail({ to: owner.email, subject, html, text, attachments });
    if (!result.ok) {
      console.error(`WHATSAPP CREDITS: receipt email to ${owner.email} failed — ${result.error}`);
    }
  } catch (err) {
    console.error(
      `WHATSAPP CREDITS: receipt email failed for purchase ${purchaseId} — ${err instanceof Error ? err.message : "unknown error"}`,
    );
  }
}
