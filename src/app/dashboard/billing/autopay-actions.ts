"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createServiceClient } from "@/core/db/service-client";
import { createClient } from "@/core/db/server-client";
import { resolveManagedWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";
import { getWhatsAppTemplateMetadataAnyStatus } from "@/features/whatsapp/server/graph-client";
import { buildOwnerAppLink } from "@/features/owner-notifications/app-links";
import { checkRateLimit } from "@/core/rate-limit";
import { getRecurringGateway } from "@/features/billing/server/platform-gateway";
import { razorpayClient, RazorpayError } from "@/features/payment-gateway/providers/razorpay";
import { syncRecurringSubscription } from "@/features/billing/recurring";
import { TERMINAL_RECURRING_STATUSES } from "@/features/billing/autopay-policy";
import type { BillingOperation } from "@/features/billing/autopay-schema";
import { prepareAutoPayPriceChange, reconcileAutoPayPriceChange } from "@/features/billing/repricing";
import { ensureCurrentRenewalPlan } from "@/features/billing/renewal-plan";

function refreshBilling() {
  revalidatePath("/dashboard/billing"); revalidatePath("/dashboard", "layout"); revalidatePath("/onboarding/subscription");
}
async function ownerContext() {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") throw new Error("Only an owner can manage MyFitDesk billing.");
  if (!(await checkRateLimit(`billing:autopay:${ctx.organization.id}`, 20, 10 * 60 * 1000))) throw new Error("Too many attempts. Try again shortly.");
  return ctx;
}
function safeError(error: unknown) {
  if (error instanceof RazorpayError && error.kind === "unauthorized") return "AutoPay is temporarily unavailable. Contact MyFitDesk support.";
  return error instanceof Error ? error.message : "Couldn't complete this AutoPay request.";
}
export async function createAutoPay(cycleId: string) {
  try {
    if (!z.string().uuid().safeParse(cycleId).success) throw new Error("Choose a valid plan.");
    const ctx = await ownerContext();
    const { credentials, environment } = getRecurringGateway();
    const service = createServiceClient();
    const { data: previous, error: previousError } = await service.from("platform_billing_operations")
      .select("*").eq("organization_id", ctx.organization.id).neq("state", "failed").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (previousError) throw new Error(previousError.message);
    if (previous) {
      const checked = await prepareAutoPayPriceChange(service, previous);
      if (checked.price_change_status) await reconcileAutoPayPriceChange(service, checked);
    }
    await ensureCurrentRenewalPlan(service, cycleId);
    const { data: op, error } = await service.rpc("reserve_platform_autopay", {
      p_org: ctx.organization.id, p_package: cycleId, p_environment: environment, p_actor: ctx.userId,
    });
    if (error || !op) throw new Error(error?.message ?? "Couldn't reserve AutoPay setup.");
    let remote;
    if (op.provider_subscription_id) {
      remote = await razorpayClient.fetchSubscription(credentials, op.provider_subscription_id);
    } else if (op.state === "submitted") {
      remote = await razorpayClient.findSubscriptionByOperation(credentials, op.id, op.created_at);
      if (!remote) throw new Error("AutoPay setup is still being reconciled. Use Refresh status or contact support; no new mandate was created.");
    } else {
      const { data: cycle, error: cycleError } = await service.from("platform_packages")
        .select("recurring_period, recurring_interval, recurring_total_count, name").eq("id", op.package_id).single();
      if (cycleError) throw new Error(cycleError.message);
      try {
        // Plans cannot be identified as TEST/LIVE by their id alone. Fetch with
        // this environment's credentials and compare real cadence AND amount.
        const plan = await razorpayClient.fetchPlan(credentials, op.provider_plan_id);
        if (plan.item.amount !== op.amount_minor || plan.item.currency !== op.currency ||
          plan.period !== cycle.recurring_period || plan.interval !== cycle.recurring_interval || !cycle.recurring_total_count) {
          throw new Error("The Razorpay plan does not match this billing cycle's current price. Contact support.");
        }
        if (new Date(op.start_at).getTime() <= Date.now()) throw new Error("This unused setup has expired. Refresh to try again.");
      } catch (error) {
        await service.from("platform_billing_operations").update({ state: "failed" }).eq("id", op.id).eq("state", "reserved");
        throw error;
      }
      const { data: claimed, error: claimError } = await service.from("platform_billing_operations")
        .update({ state: "submitted" }).eq("id", op.id).eq("state", "reserved").select("id").maybeSingle();
      if (claimError) throw new Error(claimError.message);
      if (!claimed) throw new Error("AutoPay setup is already in progress. Refresh status shortly.");
      try {
        remote = await razorpayClient.createSubscription(credentials, {
          plan_id: op.provider_plan_id, total_count: cycle.recurring_total_count!,
          start_at: Math.floor(new Date(op.start_at).getTime() / 1000),
          notes: { fitdesk_billing_operation_id: op.id, fitdesk_organization_id: ctx.organization.id,
            fitdesk_package_id: op.package_id, environment },
        });
      } catch (error) {
        // Only a definite API rejection may release the reservation. Network/5xx
        // results remain submitted until GET/API/webhook reconciliation finds it.
        if (error instanceof RazorpayError && (error.kind === "invalid_request" || error.kind === "unauthorized")) {
          await service.from("platform_billing_operations").update({ state: "failed" }).eq("id", op.id).eq("state", "submitted");
        }
        throw error;
      }
    }
    await syncRecurringSubscription(service, credentials, environment, op, { subscription: remote });
    const afterCreate = await prepareAutoPayPriceChange(service, op);
    if (afterCreate.price_change_status) {
      await reconcileAutoPayPriceChange(service, afterCreate);
      refreshBilling(); return { error: null, message: "The price changed during setup. Previous setup stopped; authorize the updated price." };
    }
    if (remote.status !== "created") {
      refreshBilling(); return { error: null, message: "AutoPay status was verified. Refresh the page to view it." };
    }
    const { data: pkg } = await service.from("platform_packages").select("name").eq("id", op.package_id).single();
    return { error: null, session: { key: credentials.keyId, subscriptionId: remote.id,
      packageName: pkg?.name ?? "MyFitDesk", startAt: op.start_at, amountMinor: op.amount_minor, currency: op.currency } };
  } catch (error) { return { error: safeError(error) }; }
}

async function currentOperation(service: ReturnType<typeof createServiceClient>, organizationId: string): Promise<BillingOperation> {
  const { data, error } = await service.from("platform_billing_operations").select("*")
    .eq("organization_id", organizationId).neq("state", "failed").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error || !data) throw new Error(error?.message ?? "AutoPay setup was not found.");
  return data;
}
export async function verifyAutoPayAuthorization(input: { paymentId: string; subscriptionId: string; signature: string }) {
  try {
    const parsed = z.object({ paymentId: z.string().regex(/^pay_[A-Za-z0-9]+$/), subscriptionId: z.string().regex(/^sub_[A-Za-z0-9]+$/), signature: z.string().regex(/^[a-f0-9]{64}$/i) }).parse(input);
    const ctx = await ownerContext();
    const { credentials, environment } = getRecurringGateway();
    const service = createServiceClient();
    const op = await currentOperation(service, ctx.organization.id);
    if (op.provider_subscription_id !== parsed.subscriptionId || op.environment !== environment ||
      !razorpayClient.verifySubscriptionSignature(credentials, parsed.paymentId, op.provider_subscription_id, parsed.signature)) {
      throw new Error("This authorization could not be verified.");
    }
    const checked = await prepareAutoPayPriceChange(service, op);
    if (checked.price_change_status) {
      await reconcileAutoPayPriceChange(service, checked);
      refreshBilling();
      return { error: null, message: "The renewal price changed. Your previous mandate was stopped; authorize the current price from Billing." };
    }
    await syncRecurringSubscription(service, credentials, environment, checked);
    refreshBilling();
    return { error: null, message: "Checkout response verified. Your free trial and paid access dates are unchanged; charges are confirmed separately by Razorpay." };
  } catch (error) { return { error: safeError(error) }; }
}
export async function refreshAutoPayStatus() {
  try {
    const ctx = await ownerContext();
    const { credentials, environment } = getRecurringGateway();
    const service = createServiceClient();
    const op = await currentOperation(service, ctx.organization.id);
    const checked = await prepareAutoPayPriceChange(service, op);
    if (checked.price_change_status) {
      await reconcileAutoPayPriceChange(service, checked);
      refreshBilling(); return { error: null, message: "Previous mandate stopped. Authorize the updated price or use manual payment." };
    }
    const remote = op.provider_subscription_id
      ? await razorpayClient.fetchSubscription(credentials, op.provider_subscription_id)
      : await razorpayClient.findSubscriptionByOperation(credentials, op.id, op.created_at);
    if (!remote) throw new Error("Setup is awaiting reconciliation. Contact support if this persists; do not create another mandate.");
    await syncRecurringSubscription(service, credentials, environment, op, { subscription: remote, reconcile: true });
    refreshBilling(); return { error: null, message: "AutoPay status refreshed from Razorpay." };
  } catch (error) { return { error: safeError(error) }; }
}
export async function cancelAutoPay(atPeriodEnd: boolean) {
  try {
    if (typeof atPeriodEnd !== "boolean") throw new Error("Invalid cancellation choice.");
    const ctx = await ownerContext();
    const { credentials, environment } = getRecurringGateway();
    const service = createServiceClient();
    const op = await currentOperation(service, ctx.organization.id);
    if (op.environment !== environment || !op.provider_subscription_id) throw new Error("Refresh AutoPay status before cancelling.");
    let remote = await razorpayClient.fetchSubscription(credentials, op.provider_subscription_id);
    const atEnd = atPeriodEnd && remote.status === "active" && (remote.current_end ?? 0) * 1000 > Date.now();
    if (!TERMINAL_RECURRING_STATUSES.has(remote.status)) remote = await razorpayClient.cancelSubscription(credentials, remote.id, atEnd);
    if (!atEnd && !TERMINAL_RECURRING_STATUSES.has(remote.status)) throw new Error("Razorpay has not confirmed cancellation. Refresh status shortly.");
    await syncRecurringSubscription(service, credentials, environment, op, { subscription: remote, cancelAtEnd: atEnd, reconcile: true });
    refreshBilling();
    return { error: null, message: atEnd && remote.status !== "cancelled"
      ? "Razorpay accepted cancellation at the end of this billing period. Paid access continues."
      : "Razorpay confirmed AutoPay cancellation. Your already-paid access continues until its period ends." };
  } catch (error) { return { error: safeError(error) }; }
}

export async function setSaasWhatsAppReceipts(enabled: boolean) {
  try {
    if (typeof enabled !== "boolean") throw new Error("Invalid receipt preference.");
    const ctx = await ownerContext();
    if (enabled) {
      const sender = resolveManagedWhatsAppSender();
      if (!sender?.wabaId || !buildOwnerAppLink("subscription")) throw new Error("WhatsApp receipts are not available yet. Contact MyFitDesk support.");
      try {
        const template = await getWhatsAppTemplateMetadataAnyStatus({ wabaId: sender.wabaId, accessToken: sender.accessToken,
          templateName: "platform_purchase_confirmation", preferredLanguage: "en" });
        if (template.status.toUpperCase() !== "APPROVED") throw new Error("Receipt template is not approved.");
      } catch {
        throw new Error("WhatsApp receipts are not available yet. You can enable AutoPay without them. Contact MyFitDesk support for receipts.");
      }
    }
    const client = await createClient();
    const { error } = await client.from("owner_whatsapp_automation_settings")
      .upsert({ organization_id: ctx.organization.id, saas_receipts_enabled: enabled }, { onConflict: "organization_id" });
    if (error) throw new Error(error.message);
    refreshBilling();
    return { error: null, message: enabled ? "MyFitDesk WhatsApp payment receipts enabled." : "MyFitDesk WhatsApp payment receipts disabled." };
  } catch (error) { return { error: safeError(error) }; }
}
