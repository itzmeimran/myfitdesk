"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { createServiceClient } from "@/core/db/service-client";
import { checkRateLimit } from "@/core/rate-limit";
import { displayName } from "@/core/text/display-name";
import { razorpayClient, RazorpayError } from "@/features/payment-gateway/providers/razorpay";
import { getPlatformGatewayCredentials, isPlatformTestMode } from "@/features/billing/server/platform-gateway";
import { getWhatsAppCreditSummary, settleWhatsAppCreditPurchase } from "@/features/whatsapp/credits";

/**
 * WhatsApp credit checkout — a gym OWNER paying MyFitDesk, through
 * MyFitDesk's own Razorpay account (the same one platform billing uses —
 * see features/billing/server/platform-gateway.ts).
 *
 * Lives outside `src/features/**` for the same reason
 * `dashboard/billing/actions.ts` does: it needs the service client, and
 * that is the security model, not an implementation detail.
 * `whatsapp_credit_purchases` has NO insert/update RLS policy at all, so a
 * gym owner cannot credit their own balance by calling PostgREST with their
 * own token — only this code path, which verifies with Razorpay first, can
 * write it. Structurally this is `dashboard/billing/actions.ts` copied for
 * a different product (credits instead of a subscription period) — same
 * two-step order/verify shape, same two-gate verification (signature, then
 * a server-to-server re-read), same "webhook is the backstop" reasoning.
 */

export type WhatsAppCreditCheckoutSession = {
  key: string;
  orderId: string;
  amountMinor: number;
  currency: string;
  /** Our whatsapp_credit_purchases row, echoed back to the verify step. */
  purchaseId: string;
  packageName: string;
  credits: number;
  prefill: { name: string; email: string; contact: string };
  notes: Record<string, string>;
  testMode: boolean;
};

export type CreateWhatsAppCreditOrderResult = {
  error: string | null;
  session?: WhatsAppCreditCheckoutSession;
};

export async function createWhatsAppCreditOrder(packageId: string): Promise<CreateWhatsAppCreditOrderResult> {
  const parsed = z.string().uuid().safeParse(packageId);
  if (!parsed.success) return { error: "Pick a credit package first." };

  const ctx = await getSessionContext();
  // Buying is the owner's decision and the owner's money — same rule as
  // platform billing.
  if (ctx.role !== "owner") {
    return { error: "Only an owner can buy WhatsApp credits." };
  }
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!(await checkRateLimit(`whatsapp:credits:order:${ctx.organization.id}`, 20, 10 * 60 * 1000))) {
    return { error: "Too many attempts. Wait a few minutes and try again." };
  }

  const credentials = getPlatformGatewayCredentials();
  if (!credentials) {
    return { error: "Online payment isn't configured yet. Please contact support." };
  }

  const supabase = await createClient();
  const { data: pkg, error: pkgError } = await supabase
    .from("whatsapp_credit_packages")
    .select("id, name, credits, price_minor, currency, status")
    .eq("id", parsed.data)
    .maybeSingle();
  if (pkgError) return { error: `Couldn't load that package: ${pkgError.message}` };
  if (!pkg) return { error: "That package no longer exists." };
  if (pkg.status !== "active") return { error: "That package is no longer offered." };

  // The service client from here down: the purchase row must be one the
  // owner cannot write (or edit the amount/credits of) themselves.
  const service = createServiceClient();

  const { data: purchase, error: insertError } = await service
    .from("whatsapp_credit_purchases")
    .insert({
      organization_id: ctx.organization.id,
      package_id: pkg.id,
      // Straight off the catalogue row — never a number from the browser.
      credits: pkg.credits,
      amount_minor: pkg.price_minor,
      currency: pkg.currency,
      status: "created",
      provider: "razorpay",
      initiated_by: ctx.userId,
    })
    .select("id")
    .single();
  if (insertError) return { error: `Couldn't start checkout: ${insertError.message}` };

  let order;
  try {
    order = await razorpayClient.createCheckoutOrder(credentials, {
      amountMinor: pkg.price_minor,
      currency: pkg.currency,
      receipt: purchase.id,
      notes: {
        fitdesk_whatsapp_credit_purchase_id: purchase.id,
        fitdesk_organization_id: ctx.organization.id,
        fitdesk_credits: String(pkg.credits),
      },
    });
  } catch (err) {
    await service.from("whatsapp_credit_purchases").update({ status: "failed" }).eq("id", purchase.id);
    if (err instanceof RazorpayError && err.kind === "unauthorized") {
      // The platform's own keys are wrong — an owner can do nothing about
      // this, so don't ask them to.
      console.error("WHATSAPP CREDITS: Razorpay rejected MyFitDesk's own API keys.");
      return { error: "Online payment is temporarily unavailable. Please try again shortly." };
    }
    return { error: err instanceof Error ? err.message : "Couldn't start checkout." };
  }

  const { error: saveError } = await service
    .from("whatsapp_credit_purchases")
    .update({ provider_order_id: order.orderId })
    .eq("id", purchase.id);
  if (saveError) return { error: `Couldn't start checkout: ${saveError.message}` };

  return {
    error: null,
    session: {
      key: credentials.keyId,
      orderId: order.orderId,
      amountMinor: order.amountMinor,
      currency: order.currency,
      purchaseId: purchase.id,
      packageName: pkg.name,
      credits: pkg.credits,
      prefill: {
        name: displayName(ctx),
        email: ctx.email ?? "",
        contact: "",
      },
      notes: { fitdesk_whatsapp_credit_purchase_id: purchase.id },
      testMode: isPlatformTestMode(),
    },
  };
}

const verifySchema = z.object({
  purchaseId: z.string().uuid("Invalid purchase."),
  razorpayOrderId: z.string().trim().min(1, "Missing order id."),
  razorpayPaymentId: z.string().trim().min(1, "Missing payment id."),
  razorpaySignature: z.string().trim().min(1, "Missing signature."),
});

export type VerifyWhatsAppCreditPaymentResult = {
  error: string | null;
  balance?: number;
  credits?: number;
};

/**
 * Same two-gate verification as platform billing and the member-payment
 * checkout: the HMAC over `order_id|payment_id` proves the response is
 * Razorpay's, and a server-to-server re-read proves the money was actually
 * captured for the right amount. Only then are credits added — via
 * settleWhatsAppCreditPurchase, which is also what the billing webhook
 * calls if this request never makes it back (closed tab, dropped
 * connection) — so the credits still land even if this action never runs.
 */
export async function verifyWhatsAppCreditPayment(input: {
  purchaseId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}): Promise<VerifyWhatsAppCreditPaymentResult> {
  const parsed = verifySchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Incomplete payment response." };
  }

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only an owner can complete this payment." };

  const credentials = getPlatformGatewayCredentials();
  if (!credentials) return { error: "Online payment isn't configured." };

  const service = createServiceClient();
  const { data: purchase } = await service
    .from("whatsapp_credit_purchases")
    .select("id, organization_id, credits, amount_minor, currency, status, provider_order_id")
    .eq("id", parsed.data.purchaseId)
    .maybeSingle();

  if (!purchase) return { error: "Purchase not found." };
  // Scoped by hand because the service client bypasses RLS — without this
  // an owner of one gym could settle another gym's credit purchase.
  if (purchase.organization_id !== ctx.organization.id) return { error: "Purchase not found." };

  if (purchase.status === "succeeded") {
    // The webhook got here first. That is the outcome the payer wanted.
    const summary = await getWhatsAppCreditSummary(service, ctx.organization.id);
    return { error: null, balance: summary.balance, credits: purchase.credits };
  }
  if (purchase.status !== "created") return { error: "This payment has already been resolved." };
  if (purchase.provider_order_id && purchase.provider_order_id !== parsed.data.razorpayOrderId) {
    return { error: "This response belongs to a different order." };
  }

  const signatureOk = razorpayClient.verifyCheckoutSignature(credentials, {
    orderId: parsed.data.razorpayOrderId,
    providerPaymentId: parsed.data.razorpayPaymentId,
    signature: parsed.data.razorpaySignature,
  });
  if (!signatureOk) {
    return { error: "This payment couldn't be verified. Nothing has been charged to your credits yet." };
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
  if (snapshot.amountMinor !== purchase.amount_minor || snapshot.currency !== purchase.currency) {
    return { error: "The amount captured doesn't match this package." };
  }
  if (!snapshot.captured) {
    return {
      error:
        snapshot.status === "authorized"
          ? "Your payment is authorised but not captured yet — your credits will be added shortly."
          : `Razorpay reports this payment as "${snapshot.status}".`,
    };
  }

  const result = await settleWhatsAppCreditPurchase(service, {
    purchaseId: purchase.id,
    providerPaymentId: snapshot.providerPaymentId,
    providerMetadata: snapshot.metadata,
  });

  if (result.outcome === "not_found") return { error: "Purchase not found." };

  revalidatePath("/dashboard/whatsapp");
  revalidatePath("/dashboard/settings");

  if (result.outcome === "settled") {
    return { error: null, balance: result.balance, credits: result.credits };
  }

  // already_settled — the webhook raced this action and won.
  const summary = await getWhatsAppCreditSummary(service, ctx.organization.id);
  return { error: null, balance: summary.balance, credits: purchase.credits };
}
