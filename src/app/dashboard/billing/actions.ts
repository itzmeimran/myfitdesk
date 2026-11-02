"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { createServiceClient } from "@/core/db/service-client";
import { checkRateLimit } from "@/core/rate-limit";
import { displayName } from "@/core/text/display-name";
import { razorpayClient, RazorpayError } from "@/features/payment-gateway/providers/razorpay";
import { getPlatformGatewayCredentials, isPlatformTestMode } from "@/features/billing/server/platform-gateway";
import { settlePlatformPayment } from "@/features/billing/settle-platform-payment";
import {
  mergePaymentMetadata,
  metadataWithInvoiceSnapshot,
} from "@/features/billing/invoice-snapshot";

/**
 * SaaS package checkout — a gym OWNER paying MyFitDesk.
 *
 * Lives outside `src/features/**` for the same reason
 * `dashboard/staff/actions.ts` does: it needs the service client. That is
 * not incidental here, it is the whole security model. `platform_payments`
 * and `organization_subscriptions` have **no** insert/update RLS policies,
 * so a gym owner cannot extend their own access by calling PostgREST with
 * their own token — only this code path, which verifies with Razorpay
 * first, can write them.
 *
 * Every read of what the owner is allowed to see still goes through the
 * RLS client; the service client is used only for the two writes that must
 * be unforgeable.
 */

export type BillingCheckoutSession = {
  key: string;
  orderId: string;
  amountMinor: number;
  currency: string;
  /** Our platform_payments row, echoed back to the verify step. */
  platformPaymentId: string;
  packageName: string;
  prefill: { name: string; email: string; contact: string };
  notes: Record<string, string>;
  testMode: boolean;
};

export type CreatePackageOrderResult = {
  error: string | null;
  session?: BillingCheckoutSession;
};

export async function createPackageOrder(packageId: string): Promise<CreatePackageOrderResult> {
  const parsed = z.string().uuid().safeParse(packageId);
  if (!parsed.success) return { error: "Pick a package first." };

  const ctx = await getSessionContext();
  // Buying is the owner's decision and the owner's money. Staff and
  // trainers never see this screen (see the billing page's own guard).
  if (ctx.role !== "owner") {
    return { error: "Only an owner can buy or renew a package." };
  }
  if (!(await checkRateLimit(`billing:order:${ctx.organization.id}`, 20, 10 * 60 * 1000))) {
    return { error: "Too many attempts. Wait a few minutes and try again." };
  }

  const credentials = getPlatformGatewayCredentials();
  if (!credentials) {
    return { error: "Online payment isn't configured yet. Please contact support to renew." };
  }

  const supabase = await createClient();
  const { data: pkg, error: pkgError } = await supabase
    .from("platform_packages")
    .select("id, name, price_minor, currency, billing_period, status")
    .eq("id", parsed.data)
    .maybeSingle();
  if (pkgError) return { error: `Couldn't load that package: ${pkgError.message}` };
  if (!pkg) return { error: "That package no longer exists." };
  if (pkg.status !== "active") return { error: "That package is no longer offered." };
  if (pkg.price_minor <= 0) return { error: "That package has no price set yet." };

  // The service client from here down: the payment row must be one the
  // owner cannot write (or edit the amount of) themselves.
  const service = createServiceClient();

  const { data: payment, error: insertError } = await service
    .from("platform_payments")
    .insert({
      organization_id: ctx.organization.id,
      package_id: pkg.id,
      // Straight off the catalogue row — never a number from the browser.
      amount_minor: pkg.price_minor,
      currency: pkg.currency,
      status: "created",
      provider: "razorpay",
      initiated_by: ctx.userId,
      provider_metadata: metadataWithInvoiceSnapshot({
        plan_name: pkg.name,
        billing_cycle: pkg.billing_period,
        subtotal_minor: pkg.price_minor,
        discount_minor: 0,
      }),
    })
    .select("id")
    .single();
  if (insertError) return { error: `Couldn't start checkout: ${insertError.message}` };

  let order;
  try {
    order = await razorpayClient.createCheckoutOrder(credentials, {
      amountMinor: pkg.price_minor,
      currency: pkg.currency,
      receipt: payment.id,
      notes: {
        fitdesk_platform_payment_id: payment.id,
        fitdesk_organization_id: ctx.organization.id,
        fitdesk_package: pkg.name,
      },
    });
  } catch (err) {
    await service.from("platform_payments").update({ status: "failed" }).eq("id", payment.id);
    if (err instanceof RazorpayError && err.kind === "unauthorized") {
      // The platform's own keys are wrong — an owner can do nothing about
      // this, so don't ask them to.
      console.error("PLATFORM BILLING: Razorpay rejected MyFitDesk's own API keys.");
      return { error: "Online payment is temporarily unavailable. Please try again shortly." };
    }
    return { error: err instanceof Error ? err.message : "Couldn't start checkout." };
  }

  const { error: saveError } = await service
    .from("platform_payments")
    .update({ provider_order_id: order.orderId })
    .eq("id", payment.id);
  if (saveError) return { error: `Couldn't start checkout: ${saveError.message}` };

  return {
    error: null,
    session: {
      key: credentials.keyId,
      orderId: order.orderId,
      amountMinor: order.amountMinor,
      currency: order.currency,
      platformPaymentId: payment.id,
      packageName: pkg.name,
      prefill: {
        name: displayName(ctx),
        email: ctx.email ?? "",
        contact: "",
      },
      notes: { fitdesk_platform_payment_id: payment.id },
      testMode: isPlatformTestMode(),
    },
  };
}

/**
 * The dynamic-plan counterpart to createPackageOrder — same owner-only,
 * rate-limited, service-client-for-the-unforgeable-writes shape, but for a
 * plan_id-owned billing cycle (AdminMyFitdesk migration 1008) instead of a
 * legacy platform_packages row.
 *
 * The one real difference: the charge amount is never `pkg.price_minor`
 * directly. It comes from `plan_effective_price(cycleId)` — a server-side
 * RPC that looks up any currently-active offer and computes the discounted
 * total — called here, through the RLS client, immediately before the
 * payment row is written. This is the actual enforcement of "never trust a
 * discount from the browser": the browser only ever sends a cycle id, never
 * a price or a discount, and this function is the only place that number
 * gets decided.
 */
export async function createPlanOrder(cycleId: string): Promise<CreatePackageOrderResult> {
  const parsed = z.string().uuid().safeParse(cycleId);
  if (!parsed.success) return { error: "Pick a plan first." };

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can buy or renew a plan." };
  }
  if (!(await checkRateLimit(`billing:order:${ctx.organization.id}`, 20, 10 * 60 * 1000))) {
    return { error: "Too many attempts. Wait a few minutes and try again." };
  }

  const credentials = getPlatformGatewayCredentials();
  if (!credentials) {
    return { error: "Online payment isn't configured yet. Please contact support to renew." };
  }

  const supabase = await createClient();
  const { data: cycle, error: cycleError } = await supabase
    .from("platform_packages")
    .select("id, name, currency, billing_period, status, is_purchasable, plan_id, plans(name, status, is_purchasable)")
    .eq("id", parsed.data)
    .maybeSingle();
  if (cycleError) return { error: `Couldn't load that plan: ${cycleError.message}` };
  if (!cycle) return { error: "That plan no longer exists." };
  if (cycle.plan_id === null) return { error: "That isn't a plan-managed billing cycle." };
  const plan = cycle.plans as { name: string; status: string; is_purchasable: boolean } | null;
  if (cycle.status !== "active" || !cycle.is_purchasable || !plan || plan.status !== "active" || !plan.is_purchasable) {
    return { error: "That plan is no longer offered." };
  }

  // The server-computed, offer-aware price — never a number from the
  // browser, and never even `cycle.price_minor` read directly here.
  const { data: priceRows, error: priceError } = await supabase.rpc("plan_effective_price", {
    p_package_id: cycle.id,
  });
  if (priceError) return { error: `Couldn't price that plan: ${priceError.message}` };
  const price = priceRows?.[0];
  if (!price || price.effective_price_minor <= 0) return { error: "That plan has no price set yet." };

  const service = createServiceClient();

  const { data: payment, error: insertError } = await service
    .from("platform_payments")
    .insert({
      organization_id: ctx.organization.id,
      package_id: cycle.id,
      amount_minor: price.effective_price_minor,
      currency: price.currency,
      status: "created",
      provider: "razorpay",
      initiated_by: ctx.userId,
      provider_metadata: metadataWithInvoiceSnapshot({
        plan_name: plan.name,
        billing_cycle: cycle.billing_period,
        subtotal_minor: price.price_minor,
        discount_minor: price.discount_minor,
      }),
    })
    .select("id")
    .single();
  if (insertError) return { error: `Couldn't start checkout: ${insertError.message}` };

  let order;
  try {
    order = await razorpayClient.createCheckoutOrder(credentials, {
      amountMinor: price.effective_price_minor,
      currency: price.currency,
      receipt: payment.id,
      notes: {
        fitdesk_platform_payment_id: payment.id,
        fitdesk_organization_id: ctx.organization.id,
        fitdesk_package: cycle.name,
      },
    });
  } catch (err) {
    await service.from("platform_payments").update({ status: "failed" }).eq("id", payment.id);
    if (err instanceof RazorpayError && err.kind === "unauthorized") {
      console.error("PLATFORM BILLING: Razorpay rejected MyFitDesk's own API keys.");
      return { error: "Online payment is temporarily unavailable. Please try again shortly." };
    }
    return { error: err instanceof Error ? err.message : "Couldn't start checkout." };
  }

  const { error: saveError } = await service
    .from("platform_payments")
    .update({ provider_order_id: order.orderId })
    .eq("id", payment.id);
  if (saveError) return { error: `Couldn't start checkout: ${saveError.message}` };

  return {
    error: null,
    session: {
      key: credentials.keyId,
      orderId: order.orderId,
      amountMinor: order.amountMinor,
      currency: order.currency,
      platformPaymentId: payment.id,
      packageName: cycle.name,
      prefill: {
        name: displayName(ctx),
        email: ctx.email ?? "",
        contact: "",
      },
      notes: { fitdesk_platform_payment_id: payment.id },
      testMode: isPlatformTestMode(),
    },
  };
}

const verifySchema = z.object({
  platformPaymentId: z.string().uuid("Invalid payment."),
  razorpayOrderId: z.string().trim().min(1, "Missing order id."),
  razorpayPaymentId: z.string().trim().min(1, "Missing payment id."),
  razorpaySignature: z.string().trim().min(1, "Missing signature."),
});

export type VerifyPackagePaymentResult = {
  error: string | null;
  invoiceNumber?: string | null;
  periodEnd?: string | null;
  /** true when this purchase landed on "Upcoming plan" rather than
   * activating immediately — see settlePlatformPayment's own doc comment. */
  scheduled?: boolean;
};

export type ActivatePendingPackageResult = {
  error: string | null;
  packageName?: string;
};

/**
 * Starts the package already queued by MyFitDesk immediately, forfeiting
 * the remainder of the current trial/paid period only after the owner has
 * confirmed that consequence in the UI.
 *
 * The pending columns are the capability: the browser sends no package,
 * price, duration or dates. We re-read the owner's row server-side, retain
 * the exact duration captured when the admin scheduled it, and consume all
 * three pending fields in the same guarded UPDATE. Matching the pending
 * snapshot makes a double click or stale tab harmless — only one caller can
 * move that exact pending assignment into the active slot.
 */
export async function activatePendingPackageNow(): Promise<ActivatePendingPackageResult> {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only an owner can activate an upcoming plan." };
  if (!(await checkRateLimit(`billing:activate-pending:${ctx.organization.id}`, 6, 5 * 60 * 1000))) {
    return { error: "Too many attempts. Wait a few minutes and try again." };
  }

  const service = createServiceClient();
  const { data: subscription, error: readError } = await service
    .from("organization_subscriptions")
    .select(
      "pending_package_id, pending_period_start, pending_period_end, pending_package:platform_packages!organization_subscriptions_pending_package_id_fkey(name)",
    )
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();

  if (readError) return { error: `Couldn't load the upcoming plan: ${readError.message}` };
  if (!subscription?.pending_package_id || !subscription.pending_period_start || !subscription.pending_period_end) {
    return { error: "There is no upcoming plan to activate." };
  }

  const scheduledStart = new Date(subscription.pending_period_start);
  const scheduledEnd = new Date(subscription.pending_period_end);
  const durationMs = scheduledEnd.getTime() - scheduledStart.getTime();
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return { error: "The upcoming plan has invalid dates. Please contact support." };
  }

  const now = new Date();
  const newEnd = new Date(now.getTime() + durationMs);
  const { data: activated, error: updateError } = await service
    .from("organization_subscriptions")
    .update({
      package_id: subscription.pending_package_id,
      status: "active",
      current_period_start: now.toISOString(),
      current_period_end: newEnd.toISOString(),
      pending_package_id: null,
      pending_period_start: null,
      pending_period_end: null,
      cancelled_at: null,
    })
    .eq("organization_id", ctx.organization.id)
    .eq("pending_package_id", subscription.pending_package_id)
    .eq("pending_period_start", subscription.pending_period_start)
    .eq("pending_period_end", subscription.pending_period_end)
    .select("organization_id")
    .maybeSingle();

  if (updateError) return { error: `Couldn't activate the upcoming plan: ${updateError.message}` };
  if (!activated) {
    return { error: "That upcoming plan was already activated or changed. The page has been refreshed." };
  }

  revalidatePath("/dashboard/billing");
  // The header's subscription pill and the read-only banner both live in
  // dashboard/layout.tsx, not this page — a plain "/dashboard" (type
  // "page") revalidation doesn't reach them, so the chrome kept showing
  // the old trial state after the page below it had already updated.
  revalidatePath("/dashboard", "layout");

  const pendingPackage = subscription.pending_package as unknown as { name: string } | null;
  return { error: null, packageName: pendingPackage?.name ?? "Plan" };
}

/**
 * Same two-gate verification as the member-payment checkout: the HMAC over
 * `order_id|payment_id` proves the response is Razorpay's, and a
 * server-to-server re-read proves the money was actually captured for the
 * right amount. Only then is the subscription extended.
 */
export async function verifyPackagePayment(input: {
  platformPaymentId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}): Promise<VerifyPackagePaymentResult> {
  const parsed = verifySchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Incomplete payment response." };
  }

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only an owner can complete this payment." };

  const credentials = getPlatformGatewayCredentials();
  if (!credentials) return { error: "Online payment isn't configured." };

  const service = createServiceClient();
  const { data: payment } = await service
    .from("platform_payments")
    .select("id, organization_id, amount_minor, currency, status, provider_order_id, provider_metadata, invoice_number, period_end")
    .eq("id", parsed.data.platformPaymentId)
    .maybeSingle();

  if (!payment) return { error: "Payment not found." };
  // Scoped by hand because the service client bypasses RLS — without this
  // an owner of one gym could settle another gym's payment row.
  if (payment.organization_id !== ctx.organization.id) return { error: "Payment not found." };

  if (payment.status === "succeeded") {
    // The webhook got here first. That is the outcome the payer wanted.
    // `scheduled` isn't knowable from the payment row alone at this point —
    // the caller only needs it for the success toast's wording, and
    // `router.refresh()` (called either way) shows the real state regardless.
    return { error: null, invoiceNumber: payment.invoice_number, periodEnd: payment.period_end };
  }
  if (payment.status !== "created") return { error: "This payment has already been resolved." };
  if (payment.provider_order_id && payment.provider_order_id !== parsed.data.razorpayOrderId) {
    return { error: "This response belongs to a different order." };
  }

  const signatureOk = razorpayClient.verifyCheckoutSignature(credentials, {
    orderId: parsed.data.razorpayOrderId,
    providerPaymentId: parsed.data.razorpayPaymentId,
    signature: parsed.data.razorpaySignature,
  });
  if (!signatureOk) {
    return { error: "This payment couldn't be verified. Nothing has been charged to your package yet." };
  }

  let snapshot;
  try {
    snapshot = await razorpayClient.fetchPayment(credentials, parsed.data.razorpayPaymentId);
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't confirm the payment with Razorpay." };
  }

  if (snapshot.orderId && snapshot.orderId !== parsed.data.razorpayOrderId) {
    return { error: "That payment belongs to a different order." };
  }
  if (snapshot.amountMinor !== payment.amount_minor || snapshot.currency !== payment.currency) {
    return { error: "The amount captured doesn't match this package." };
  }
  if (!snapshot.captured) {
    return {
      error:
        snapshot.status === "authorized"
          ? "Your payment is authorised but not captured yet — your package will activate shortly."
          : `Razorpay reports this payment as "${snapshot.status}".`,
    };
  }

  const result = await settlePlatformPayment(service, {
    platformPaymentId: payment.id,
    providerPaymentId: snapshot.providerPaymentId,
    providerMetadata: mergePaymentMetadata(payment.provider_metadata, snapshot.metadata),
  });

  if (result.outcome === "not_found") return { error: "Payment not found." };

  revalidatePath("/dashboard/billing");
  // Same reasoning as activatePendingPackageNow above — a successful
  // purchase changes ctx.billing, which the layout's own pill/banner read
  // directly, not just the billing page.
  revalidatePath("/dashboard", "layout");

  return result.outcome === "settled"
    ? { error: null, invoiceNumber: result.invoiceNumber, periodEnd: result.periodEnd, scheduled: result.scheduled }
    : { error: null };
}
