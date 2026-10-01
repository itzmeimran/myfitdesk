import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { formatMinor } from "@/core/money/format";
import { displayName } from "@/core/text/display-name";
import { sendSystemEmail } from "@/features/email/system-email";
import { platformReceiptEmail } from "@/features/email/templates";
import { enqueueSaasWhatsAppReceipt } from "@/features/owner-notifications/saas-receipts";

export type SettlePlatformPaymentInput = {
  platformPaymentId: string;
  providerPaymentId: string | null;
  providerMetadata: Record<string, unknown> | null;
};

export type SettlePlatformPaymentResult =
  | {
      outcome: "settled";
      invoiceNumber: string | null;
      periodEnd: string;
      /** true when this purchase was queued as the "Upcoming plan" rather
       * than applied to the org's current subscription right now — see the
       * scheduling note below `settlePlatformPayment`'s own doc comment. */
      scheduled: boolean;
    }
  | { outcome: "already_settled" }
  | { outcome: "not_found" };

/**
 * "The owner's package payment landed" — mark it paid and either extend the
 * gym's subscription now or queue it as the "Upcoming plan," depending on
 * whether there's a current period still worth protecting. Shared by the
 * checkout verify action and the billing webhook, for the same reason
 * `settleGatewayPayment` is shared: both can fire for one payment, and the
 * expensive mistake is doing it twice.
 *
 * Idempotency comes from one database transaction that locks the organization
 * and payment, allocates the invoice and updates access together. A failed
 * transaction rolls back completely and is safe to retry from the webhook.
 *
 * **Scheduling, not always-immediate activation.** A purchase does NOT
 * always take effect the instant payment succeeds. If the org still has
 * time left on its current period — trialing, or already on a different
 * paid package that hasn't expired — buying a DIFFERENT package queues it
 * onto `pending_package_id`/`pending_period_start`/`pending_period_end`
 * instead of overwriting `package_id`/`status` directly, mirroring exactly
 * what the admin-side "Schedule a package" action (AdminMyFitdesk migration
 * 1014) already does for an admin-assigned one. The payment still settles
 * as `succeeded` immediately either way — real money, shown in Billing
 * History right away with its correct future service period — but the
 * subscription itself isn't touched until the current period actually ends
 * (the daily cron) or the owner clicks "Activate Now" on the resulting
 * "Upcoming plan" card. Without this, paying for Premium on day 5 of a
 * 14-day trial would end the trial that same second — which is exactly the
 * "do not incorrectly activate a package just because payment exists" bug
 * this function used to have.
 *
 * A renewal of the SAME package the org is already on, or any purchase made
 * after the current period has genuinely ended, still activates
 * immediately as before — there's no current period left to protect in
 * either case.
 *
 * Must be called with the SERVICE client: `organization_subscriptions` has
 * no insert/update policy at all, precisely so a gym cannot extend its own
 * access by calling PostgREST.
 */
export async function settlePlatformPayment(
  supabase: SupabaseClient<Database>,
  input: SettlePlatformPaymentInput,
): Promise<SettlePlatformPaymentResult> {
  const { data: result, error } = await supabase.rpc("settle_platform_manual_payment", {
    p_payment: input.platformPaymentId, p_provider_payment: input.providerPaymentId, p_metadata: input.providerMetadata,
  });
  if (error) throw new Error(error.message);
  if (!result) throw new Error("Settlement returned no result.");
  if (result.outcome !== "not_found") await schedulePlatformReceipt(supabase, input.platformPaymentId);
  return result;
}

/** Atomic at-most-once receipt claim, shared by recurring and manual billing.
 * Same invoice endpoint and email template; never use member receipt workflows.
 * An ambiguous email transport result requires operator review, not blind resend. */
export async function schedulePlatformReceipt(supabase: SupabaseClient<Database>, paymentId: string): Promise<void> {
  const { data: review, error: reviewError } = await supabase.from("platform_payments")
    .select("pricing_review_required").eq("id", paymentId).maybeSingle();
  if (reviewError) throw new Error(reviewError.message);
  if (review?.pricing_review_required) return; // Do not describe an unresolved obsolete-price debit as renewed access.
  await enqueueSaasWhatsAppReceipt(supabase, paymentId);
  const { data: paid, error } = await supabase.from("platform_payments")
    .update({ receipt_claimed_at: new Date().toISOString() })
    .eq("id", paymentId).eq("status", "succeeded").is("receipt_claimed_at", null)
    .select("organization_id, package_id, amount_minor, currency, invoice_number, paid_at, period_start, period_end, initiated_by")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!paid?.paid_at || !paid.period_start || !paid.period_end) return;
  const { data: pkg } = await supabase.from("platform_packages").select("name").eq("id", paid.package_id!).maybeSingle();
  after(() => sendPlatformReceiptEmail(supabase, {
    organizationId: paid.organization_id, packageName: pkg?.name ?? "MyFitDesk",
    amountMinor: paid.amount_minor, currency: paid.currency, invoiceNumber: paid.invoice_number,
    paidAt: new Date(paid.paid_at!), periodStart: new Date(paid.period_start!), periodEnd: new Date(paid.period_end!),
    initiatedBy: paid.initiated_by,
  }));
}

function formatReceiptDate(date: Date): string {
  return date.toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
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
