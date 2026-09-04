import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { formatMinor } from "@/core/money/format";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { sendEmail } from "@/features/email/email.service";
import { paymentReceiptEmail, gymContactInfoFromOrg } from "@/features/email/templates";

const PAYMENT_METHOD_LABEL: Record<string, string> = {
  cash: "Cash",
  upi: "UPI",
  card: "Card",
  bank_transfer: "Bank transfer",
  cheque: "Cheque",
};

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
  const { data: payment } = await supabase
    .from("payments")
    .select("member_id, amount_minor, currency, method, subscription_id, paid_at")
    .eq("organization_id", params.organizationId)
    .eq("id", params.paymentId)
    .maybeSingle();
  if (!payment) return;

  const { data: member } = await supabase
    .from("members")
    .select("email, first_name, last_name")
    .eq("organization_id", params.organizationId)
    .eq("id", payment.member_id)
    .maybeSingle();
  if (!member?.email) return;

  let membershipName: string | null = null;
  if (payment.subscription_id) {
    const { data: subscription } = await supabase
      .from("member_subscriptions")
      .select("plan_name_snapshot")
      .eq("organization_id", params.organizationId)
      .eq("id", payment.subscription_id)
      .maybeSingle();
    membershipName = subscription?.plan_name_snapshot ?? null;
  }

  // Queried here (not threaded through `params`) so every caller — the
  // RLS-scoped record-payment-core.ts/confirmPayment paths and the
  // service-client payment-gateway webhook alike — gets the gym's contact
  // info without each needing to load and pass the full organizations row.
  const { data: org } = await supabase
    .from("organizations")
    .select("address_line, city, state, postal_code, contact_phone, contact_email, opens_at, closes_at")
    .eq("id", params.organizationId)
    .maybeSingle();

  const memberName = [member.first_name, member.last_name].filter(Boolean).join(" ");
  const { subject, html, text } = paymentReceiptEmail({
    memberName,
    gymName: params.gymName,
    amount: formatMinor(payment.amount_minor, payment.currency),
    paymentId: params.paymentId,
    method: PAYMENT_METHOD_LABEL[payment.method] ?? payment.method,
    paidAt: formatIsoDateForDisplay(payment.paid_at.slice(0, 10)),
    membershipName,
    gymInfo: org ? gymContactInfoFromOrg(org) : undefined,
  });
  await sendEmail({
    to: member.email,
    subject,
    html,
    text,
    organizationId: params.organizationId,
    memberId: payment.member_id,
    emailType: "payment_receipt",
  });
}
