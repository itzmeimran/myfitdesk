import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { realName } from "@/core/text/display-name";
import { sendEmail } from "@/features/email/email.service";
import { paymentReceiptEmail } from "@/features/email/templates";
import { buildReceiptData } from "@/features/payments/receipt-data";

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
    .select(
      "member_id, branch_id, amount_minor, currency, method, status, reference, subscription_id, paid_at, created_at, recorded_by, provider, provider_metadata, invoice_number, base_amount_minor, gst_percent, gst_amount_minor",
    )
    .eq("organization_id", params.organizationId)
    .eq("id", params.paymentId)
    .maybeSingle();
  if (!payment) return;

  const { data: member } = await supabase
    .from("members")
    .select("email, first_name, last_name, phone_e164")
    .eq("organization_id", params.organizationId)
    .eq("id", payment.member_id)
    .maybeSingle();
  if (!member?.email) return;

  let membershipName: string | null = null;
  let balanceDueMinor: number | null = null;
  if (payment.subscription_id) {
    const { data: subscription } = await supabase
      .from("member_subscriptions")
      .select("plan_name_snapshot, agreed_price_minor")
      .eq("organization_id", params.organizationId)
      .eq("id", payment.subscription_id)
      .maybeSingle();
    membershipName = subscription?.plan_name_snapshot ?? null;
    if (subscription) {
      const { data: paidSoFar } = await supabase.rpc("subscription_paid_minor", {
        p_subscription_id: payment.subscription_id,
      });
      balanceDueMinor = Math.max(0, subscription.agreed_price_minor - (paidSoFar ?? 0));
    }
  }

  // Queried here (not threaded through `params`) so every caller — the
  // RLS-scoped record-payment-core.ts/confirmPayment paths and the
  // service-client payment-gateway webhook alike — gets the gym's profile
  // without each needing to load and pass the full organizations row.
  const { data: org } = await supabase
    .from("organizations")
    .select(
      "logo_url, address_line, city, state, postal_code, contact_phone, contact_email",
    )
    .eq("id", params.organizationId)
    .maybeSingle();

  // Branch and "collected by" are on the receipt design, and both are real
  // stored columns — looked up rather than omitted.
  const { data: branch } = await supabase
    .from("branches")
    .select("name, timezone")
    .eq("organization_id", params.organizationId)
    .eq("id", payment.branch_id)
    .maybeSingle();

  let collectedByName: string | null = null;
  if (payment.recorded_by) {
    const { data: staff } = await supabase
      .from("staff_memberships")
      .select("first_name, last_name")
      .eq("organization_id", params.organizationId)
      .eq("user_id", payment.recorded_by)
      .maybeSingle();
    // Only a real name reaches a member-facing document. displayName()'s
    // email-local-part fallback would print a login like "Ikik790" — and
    // since migration 0052 this query cannot see a colleague's email at all
    // (audit M-15), so realName's explicit null is the honest answer.
    collectedByName = realName({
      firstName: staff?.first_name ?? null,
      lastName: staff?.last_name ?? null,
    });
  }

  const memberName = [member.first_name, member.last_name].filter(Boolean).join(" ");

  // The same ReceiptData the in-app receipt (ReceiptPreview) and the shared
  // PNG (receipt-image.ts) are built from, so all three show identical
  // fields from one source.
  const receipt = buildReceiptData({
    gymName: params.gymName,
    gymLogoUrl: org?.logo_url ?? null,
    gymContactPhone: org?.contact_phone ?? null,
    gymContactEmail: org?.contact_email ?? null,
    gymAddressLine: org?.address_line ?? null,
    gymCity: org?.city ?? null,
    gymState: org?.state ?? null,
    gymPostalCode: org?.postal_code ?? null,
    memberName,
    memberPhone: member.phone_e164,
    amountMinor: payment.amount_minor,
    currency: payment.currency,
    method: payment.method,
    status: payment.status,
    reference: payment.reference,
    paidAt: payment.paid_at,
    createdAt: payment.created_at,
    timeZone: branch?.timezone ?? null,
    branchName: branch?.name ?? null,
    collectedByName,
    provider: payment.provider,
    providerMetadata: payment.provider_metadata,
    invoiceNumber: payment.invoice_number,
    baseAmountMinor: payment.base_amount_minor,
    gstPercent: payment.gst_percent,
    balanceDueMinor,
    gstAmountMinor: payment.gst_amount_minor,
    planName: membershipName,
  });

  const { subject, html, text } = paymentReceiptEmail(receipt);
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
