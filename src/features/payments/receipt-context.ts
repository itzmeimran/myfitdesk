import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { realName } from "@/core/text/display-name";
import { buildReceiptData, type ReceiptData } from "@/features/payments/receipt-data";
import { isMissingColumnError } from "@/core/db/missing-table";

/** The gym-branding columns a receipt needs. `tagline` is optional because a
 * database without migration 0112 doesn't have it. */
type OrgBranding = {
  logo_url: string | null;
  address_line: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  tagline?: string | null;
};

/**
 * Everything needed to build a full `ReceiptData` for one payment —
 * extracted from `receipt-email.ts` so the email receipt and the WhatsApp
 * receipt image (`src/features/whatsapp/payment-receipt-image.ts`) build
 * from one query instead of two independently-maintained copies that could
 * drift (this is the same "one source of truth" reasoning `buildReceiptData`
 * itself already documents for `detailRows`).
 */
export type PaymentReceiptContext = {
  receipt: ReceiptData;
  memberId: string;
  memberEmail: string | null;
  memberPhone: string | null;
  /** The membership term this payment was recorded against, when there is
   * one — null for a payment with no linked subscription. Raw ISO dates
   * (not display-formatted) so a caller building WhatsApp named
   * parameters or an email can format them however that surface needs;
   * `ReceiptData` itself has no period field (see this file's own
   * `covers` note above), so this is the one place these are available. */
  subscriptionPeriod: { startDate: string; endDate: string } | null;
};

export async function loadPaymentReceiptContext(
  supabase: SupabaseClient<Database>,
  params: { organizationId: string; gymName: string; paymentId: string },
): Promise<PaymentReceiptContext | null> {
  const { data: payment } = await supabase
    .from("payments")
    .select(
      "member_id, branch_id, amount_minor, currency, method, status, reference, subscription_id, paid_at, created_at, recorded_by, provider, provider_metadata, invoice_number, base_amount_minor, gst_percent, gst_amount_minor",
    )
    .eq("organization_id", params.organizationId)
    .eq("id", params.paymentId)
    .maybeSingle();
  if (!payment) return null;

  const { data: member } = await supabase
    .from("members")
    .select("email, first_name, last_name, phone_e164")
    .eq("organization_id", params.organizationId)
    .eq("id", payment.member_id)
    .maybeSingle();
  if (!member) return null;

  let membershipName: string | null = null;
  let balanceDueMinor: number | null = null;
  let subscriptionPeriod: { startDate: string; endDate: string } | null = null;
  if (payment.subscription_id) {
    const { data: subscription } = await supabase
      .from("member_subscriptions")
      .select("plan_name_snapshot, agreed_price_minor, start_date, end_date")
      .eq("organization_id", params.organizationId)
      .eq("id", payment.subscription_id)
      .maybeSingle();
    membershipName = subscription?.plan_name_snapshot ?? null;
    if (subscription) {
      subscriptionPeriod = { startDate: subscription.start_date, endDate: subscription.end_date };
      const { data: paidSoFar } = await supabase.rpc("subscription_paid_minor", {
        p_subscription_id: payment.subscription_id,
      });
      balanceDueMinor = Math.max(0, subscription.agreed_price_minor - (paidSoFar ?? 0));
    }
  }

  const ORG_COLUMNS = "logo_url, address_line, city, state, postal_code, contact_phone, contact_email";
  const first = await supabase
    .from("organizations")
    .select(`${ORG_COLUMNS}, tagline`)
    .eq("id", params.organizationId)
    .maybeSingle<OrgBranding>();
  let org = first.data;
  if (first.error && isMissingColumnError(first.error)) {
    // Migration 0112 (tagline) not applied yet: keep the logo and address
    // rather than losing the whole branding block to one missing column.
    ({ data: org } = await supabase
      .from("organizations")
      .select(ORG_COLUMNS)
      .eq("id", params.organizationId)
      .maybeSingle<OrgBranding>());
  }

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
    collectedByName = realName({
      firstName: staff?.first_name ?? null,
      lastName: staff?.last_name ?? null,
    });
  }

  const memberName = [member.first_name, member.last_name].filter(Boolean).join(" ");

  const receipt = buildReceiptData({
    gymName: params.gymName,
    gymTagline: org?.tagline ?? null,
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

  return {
    receipt,
    memberId: payment.member_id,
    memberEmail: member.email,
    memberPhone: member.phone_e164,
    subscriptionPeriod,
  };
}
