import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { formatMinor } from "@/core/money/format";
import { displayName } from "@/core/text/display-name";
import { sendSystemEmail } from "@/features/email/system-email";
import { platformReceiptEmail } from "@/features/email/templates";

export type SettlePlatformPaymentInput = {
  platformPaymentId: string;
  providerPaymentId: string | null;
  providerMetadata: Record<string, unknown> | null;
};

export type SettlePlatformPaymentResult =
  | { outcome: "settled"; invoiceNumber: string | null; periodEnd: string }
  | { outcome: "already_settled" }
  | { outcome: "not_found" };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * "The owner's package payment landed" — mark it paid and extend the gym's
 * subscription. Shared by the checkout verify action and the billing
 * webhook, for the same reason `settleGatewayPayment` is shared: both can
 * fire for one payment, and the expensive mistake is doing it twice.
 *
 * Idempotency comes from the status-guarded UPDATE running FIRST: only a
 * row this call actually moved out of `created` gets an invoice number
 * allocated and, crucially, gets the subscription period extended. Without
 * that ordering, Razorpay sending both `payment.captured` and `order.paid`
 * would hand the gym two months for one payment.
 *
 * Must be called with the SERVICE client: `organization_subscriptions` has
 * no insert/update policy at all, precisely so a gym cannot extend its own
 * access by calling PostgREST.
 */
export async function settlePlatformPayment(
  supabase: SupabaseClient<Database>,
  input: SettlePlatformPaymentInput,
): Promise<SettlePlatformPaymentResult> {
  const now = new Date();

  const { data: paid, error } = await supabase
    .from("platform_payments")
    .update({
      status: "succeeded",
      provider_payment_id: input.providerPaymentId,
      provider_metadata: input.providerMetadata,
      paid_at: now.toISOString(),
    })
    .eq("id", input.platformPaymentId)
    .eq("status", "created")
    .select("id, organization_id, package_id, amount_minor, currency, initiated_by")
    .maybeSingle();

  if (error) {
    if (error.code === "23505") return { outcome: "already_settled" };
    throw new Error(error.message);
  }
  if (!paid) {
    const { data: existing } = await supabase
      .from("platform_payments")
      .select("status")
      .eq("id", input.platformPaymentId)
      .maybeSingle();
    return existing ? { outcome: "already_settled" } : { outcome: "not_found" };
  }

  // How long this purchase buys. Read from the package rather than stored
  // on the payment, then written onto the payment below, so a later price
  // or duration change never rewrites what was already sold.
  let durationDays = 30;
  let packageName = "MyFitDesk";
  if (paid.package_id) {
    const { data: pkg } = await supabase
      .from("platform_packages")
      .select("duration_days, name")
      .eq("id", paid.package_id)
      .maybeSingle();
    if (pkg) {
      durationDays = pkg.duration_days;
      packageName = pkg.name;
    }
  }

  const { data: subscription } = await supabase
    .from("organization_subscriptions")
    .select("current_period_end")
    .eq("organization_id", paid.organization_id)
    .maybeSingle();

  // Renewing early extends from the existing end date, so an owner is never
  // punished for paying ahead of time; renewing after expiry starts from
  // today rather than back-dating a period the gym never had.
  const existingEnd = subscription ? new Date(subscription.current_period_end) : null;
  const base = existingEnd && existingEnd > now ? existingEnd : now;
  const periodStart = base;
  const periodEnd = new Date(base.getTime() + durationDays * DAY_MS);

  const { error: subError } = await supabase
    .from("organization_subscriptions")
    .update({
      package_id: paid.package_id,
      status: "active",
      current_period_start: periodStart.toISOString(),
      current_period_end: periodEnd.toISOString(),
      cancelled_at: null,
    })
    .eq("organization_id", paid.organization_id);

  if (subError) {
    // The money is real and the payment row already says succeeded, so this
    // must be loud: the gym has paid and not been given what it bought.
    console.error(
      `PLATFORM BILLING: payment ${paid.id} settled but the subscription for org ${paid.organization_id} was not extended — ${subError.message}`,
    );
    throw new Error(subError.message);
  }

  const { data: invoiceNumber } = await supabase.rpc("next_platform_invoice_number");

  await supabase
    .from("platform_payments")
    .update({
      invoice_number: invoiceNumber ?? null,
      period_start: periodStart.toISOString(),
      period_end: periodEnd.toISOString(),
    })
    .eq("id", paid.id);

  // Scheduled rather than awaited (same after() pattern every other
  // "a payment just succeeded" email in this app uses, see
  // features/payments/receipt-email.ts) — the checkout-verify action and
  // the webhook both need to answer their caller fast, and a receipt email
  // failing to send must never make settlement itself look like it failed
  // when the money and the subscription extension are already real.
  after(() =>
    sendPlatformReceiptEmail(supabase, {
      organizationId: paid.organization_id,
      packageName,
      amountMinor: paid.amount_minor,
      currency: paid.currency,
      invoiceNumber: invoiceNumber ?? null,
      paidAt: now,
      periodStart,
      periodEnd,
      initiatedBy: paid.initiated_by,
    }),
  );

  return { outcome: "settled", invoiceNumber: invoiceNumber ?? null, periodEnd: periodEnd.toISOString() };
}

function formatReceiptDate(date: Date): string {
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** Sends the "your package is active" receipt to the owner who paid (or,
 * failing that, any owner on the org — the payment landed either way and
 * someone at the gym should have a record of it). Best-effort: logged, not
 * thrown, since the subscription is already extended by the time this
 * runs — a failed email must never be read as a failed payment. */
async function sendPlatformReceiptEmail(
  supabase: SupabaseClient<Database>,
  params: {
    organizationId: string;
    packageName: string;
    amountMinor: number;
    currency: string;
    invoiceNumber: string | null;
    paidAt: Date;
    periodStart: Date;
    periodEnd: Date;
    initiatedBy: string | null;
  },
): Promise<void> {
  try {
    const { data: org } = await supabase
      .from("organizations")
      .select("name")
      .eq("id", params.organizationId)
      .maybeSingle();
    if (!org) return;

    let owner: { email: string | null; first_name: string | null; last_name: string | null } | null = null;
    if (params.initiatedBy) {
      const { data } = await supabase
        .from("staff_memberships")
        .select("email, first_name, last_name")
        .eq("organization_id", params.organizationId)
        .eq("user_id", params.initiatedBy)
        .maybeSingle();
      owner = data;
    }
    if (!owner?.email) {
      const { data } = await supabase
        .from("staff_memberships")
        .select("email, first_name, last_name")
        .eq("organization_id", params.organizationId)
        .eq("role", "owner")
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      owner = data;
    }
    if (!owner?.email) return;

    const { subject, html, text } = platformReceiptEmail({
      ownerName: displayName({ firstName: owner.first_name, lastName: owner.last_name, email: owner.email }),
      gymName: org.name,
      packageName: params.packageName,
      amount: formatMinor(params.amountMinor, params.currency),
      invoiceNumber: params.invoiceNumber,
      paidAt: formatReceiptDate(params.paidAt),
      periodStart: formatReceiptDate(params.periodStart),
      periodEnd: formatReceiptDate(params.periodEnd),
      status: "Paid",
    });

    const result = await sendSystemEmail({ to: owner.email, subject, html, text });
    if (!result.ok) {
      console.error(`PLATFORM BILLING: receipt email to ${owner.email} failed — ${result.error}`);
    }
  } catch (err) {
    console.error(
      `PLATFORM BILLING: receipt email failed for org ${params.organizationId} — ${err instanceof Error ? err.message : "unknown error"}`,
    );
  }
}
