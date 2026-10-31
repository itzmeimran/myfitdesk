import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { toE164 } from "@/core/phone/normalize";
import { buildOwnerAppLink } from "./app-links";

type Client = SupabaseClient<Database>;

/** MyFitDesk purchase confirmations share the existing owner-notification
 * outbox. That lane is retried and written to WhatsApp History, but never
 * debits the gym's member-message credits. */
async function enqueuePurchaseConfirmation(
  client: Client,
  input:
    | { kind: "subscription"; paymentId: string }
    | { kind: "whatsapp_credits"; purchaseId: string },
): Promise<void> {
  const sourceId = input.kind === "subscription" ? input.paymentId : input.purchaseId;
  const table = input.kind === "subscription" ? "platform_payments" : "whatsapp_credit_purchases";
  const { data: purchase, error } = await client
    .from(table)
    .select("organization_id, status, invoice_number")
    .eq("id", sourceId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (purchase?.status !== "succeeded" || !purchase.invoice_number) return;

  if (input.kind === "subscription") {
    const { data: payment } = await client
      .from("platform_payments")
      .select("pricing_review_required")
      .eq("id", input.paymentId)
      .maybeSingle();
    if (payment?.pricing_review_required) return;
  }

  const { data: settings, error: settingsError } = await client
    .from("owner_whatsapp_automation_settings")
    .select("saas_receipts_enabled")
    .eq("organization_id", purchase.organization_id)
    .maybeSingle();
  if (settingsError) throw new Error(settingsError.message);
  if (!settings?.saas_receipts_enabled) return;

  const { data: owner, error: ownerError } = await client
    .from("staff_memberships")
    .select("user_id, phone_e164")
    .eq("organization_id", purchase.organization_id)
    .eq("role", "owner")
    .eq("access_status", "active")
    .is("deletion_requested_at", null)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (ownerError) throw new Error(ownerError.message);
  const phone = owner?.phone_e164 ? toE164(owner.phone_e164) : null;
  if (!phone || !owner) return;

  const destination = input.kind === "subscription" ? "subscription" : "whatsapp_credits";
  const link = buildOwnerAppLink(destination);
  if (!link) throw new Error("Purchase confirmation delivery requires the configured owner app URL.");

  const idempotencyKey = input.kind === "subscription"
    // Preserve the historical key so a payment already sent through the old
    // receipt template cannot receive a second message after this upgrade.
    ? `saas_receipt:${input.paymentId}`
    : `whatsapp_credit_purchase:${input.purchaseId}`;
  const payload = input.kind === "subscription"
    ? { platformPaymentId: input.paymentId }
    : { whatsappCreditPurchaseId: input.purchaseId };

  const { error: queueError } = await client.rpc("enqueue_owner_whatsapp_notifications", {
    p_jobs: [{
      organization_id: purchase.organization_id,
      recipient_user_id: owner.user_id,
      phone_number_e164: phone,
      template_name: "platform_purchase_confirmation",
      notification_type: "saas_subscription_receipt",
      scheduled_for: new Date().toISOString(),
      idempotency_key: idempotencyKey,
      payload,
      deep_link: link,
      web_fallback_url: link,
    }],
  });
  if (queueError) throw new Error(queueError.message);
}

async function enqueueBestEffort(
  client: Client,
  input:
    | { kind: "subscription"; paymentId: string }
    | { kind: "whatsapp_credits"; purchaseId: string },
): Promise<void> {
  try {
    await enqueuePurchaseConfirmation(client, input);
  } catch (error) {
    // The purchase has already committed. Notification transport/outbox
    // failures must never turn a paid purchase into an error response.
    console.error("PURCHASE CONFIRMATION: couldn't queue WhatsApp message", {
      kind: input.kind,
      id: input.kind === "subscription" ? input.paymentId : input.purchaseId,
      error: error instanceof Error ? error.message : "unknown error",
    });
  }
}

export async function enqueueSaasWhatsAppReceipt(client: Client, paymentId: string): Promise<void> {
  await enqueueBestEffort(client, { kind: "subscription", paymentId });
}

export async function enqueueWhatsAppCreditPurchaseConfirmation(
  client: Client,
  purchaseId: string,
): Promise<void> {
  await enqueueBestEffort(client, { kind: "whatsapp_credits", purchaseId });
}
