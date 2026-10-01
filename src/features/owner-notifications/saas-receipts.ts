import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { toE164 } from "@/core/phone/normalize";
import { buildOwnerAppLink } from "./app-links";

/** Owner SaaS receipt added to the EXISTING queue, using its unique job key.
 * Called before the independent email claim so crash/replay cannot lose or
 * duplicate a WhatsApp job. No membership/member receipt path is involved. */
export async function enqueueSaasWhatsAppReceipt(client: SupabaseClient<Database>, paymentId: string) {
  const { data: payment, error } = await client.from("platform_payments")
    .select("organization_id, status, invoice_number, pricing_review_required").eq("id", paymentId).maybeSingle();
  if (error) throw new Error(error.message);
  if (payment?.status !== "succeeded" || !payment.invoice_number || payment.pricing_review_required) return;
  const { data: settings, error: settingsError } = await client.from("owner_whatsapp_automation_settings")
    .select("saas_receipts_enabled").eq("organization_id", payment.organization_id).maybeSingle();
  if (settingsError) throw new Error(settingsError.message);
  if (!settings?.saas_receipts_enabled) return;
  const { data: owner, error: ownerError } = await client.from("staff_memberships")
    .select("user_id, phone_e164").eq("organization_id", payment.organization_id).eq("role", "owner")
    .eq("access_status", "active").is("deletion_requested_at", null).order("created_at", { ascending: true }).limit(1).maybeSingle();
  if (ownerError) throw new Error(ownerError.message);
  const phone = owner?.phone_e164 ? toE164(owner.phone_e164) : null;
  if (!phone || !owner) return;
  const link = buildOwnerAppLink("subscription");
  if (!link) throw new Error("SaaS receipt delivery requires the configured owner app URL.");
  const { error: queueError } = await client.rpc("enqueue_owner_whatsapp_notifications", { p_jobs: [{
    organization_id: payment.organization_id, recipient_user_id: owner.user_id, phone_number_e164: phone,
    template_name: "saas_subscription_receipt", notification_type: "saas_subscription_receipt",
    scheduled_for: new Date().toISOString(), idempotency_key: `saas_receipt:${paymentId}`,
    payload: { platformPaymentId: paymentId }, deep_link: link, web_fallback_url: link,
  }] });
  if (queueError) throw new Error(queueError.message);
}
