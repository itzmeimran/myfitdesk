"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { encryptSecret } from "@/core/crypto/secret-box";
import { checkRateLimit } from "@/core/rate-limit";
import { resolveOrigin } from "@/core/http/resolve-origin";
import { getGatewayClient } from "@/features/payment-gateway/clients";
import { resolveOrgGateway } from "@/features/payment-gateway/server/credentials";
import { PhonePeNotSupportedError } from "@/features/payment-gateway/providers/phonepe";

export type PaymentGatewayActionResult = { error: string | null };

const connectSchema = z.object({
  provider: z.enum(["razorpay", "phonepe"]),
  keyId: z.string().trim().min(1, "Enter the Key ID."),
  keySecret: z.string().trim().min(1, "Enter the Key Secret."),
  webhookSecret: z.string().trim().min(1, "Enter the webhook secret."),
});

/** Owner connects their own gateway account — the Key ID/Secret/webhook
 * secret they paste from their own Razorpay dashboard, never a shared
 * MyFitDesk-level credential. Verified against the provider before saving,
 * same reasoning as the WhatsApp connect flow confirming the token against
 * Meta first. */
export async function connectPaymentGateway(input: {
  provider: string;
  keyId: string;
  keySecret: string;
  webhookSecret: string;
}): Promise<PaymentGatewayActionResult> {
  const parsed = connectSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can connect a payment gateway." };
  }

  if (!(await checkRateLimit(`payment-gateway:connect:${ctx.organization.id}`, 5, 10 * 60 * 1000))) {
    return { error: "Too many connection attempts. Wait a few minutes and try again." };
  }

  if (parsed.data.provider === "phonepe") {
    return { error: new PhonePeNotSupportedError().message };
  }

  const client = getGatewayClient(parsed.data.provider);
  const credentials = { keyId: parsed.data.keyId, keySecret: parsed.data.keySecret, webhookSecret: parsed.data.webhookSecret };

  try {
    await client.verifyCredentials(credentials);
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't verify these keys." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("payment_gateway_integrations").upsert(
    {
      organization_id: ctx.organization.id,
      provider: parsed.data.provider,
      status: "connected",
      key_id: parsed.data.keyId,
      key_secret_encrypted: encryptSecret(parsed.data.keySecret),
      webhook_secret_encrypted: encryptSecret(parsed.data.webhookSecret),
      last_error: null,
      connected_by: ctx.userId,
      connected_at: new Date().toISOString(),
      disconnected_at: null,
    },
    { onConflict: "organization_id" },
  );

  if (error) {
    return { error: `Couldn't save the connection: ${error.message}` };
  }

  revalidatePath("/dashboard/settings");
  return { error: null };
}

export async function disconnectPaymentGateway(): Promise<PaymentGatewayActionResult> {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can disconnect the payment gateway." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("payment_gateway_integrations")
    .update({
      status: "disconnected",
      key_id: null,
      key_secret_encrypted: null,
      webhook_secret_encrypted: null,
      last_error: null,
      disconnected_at: new Date().toISOString(),
    })
    .eq("organization_id", ctx.organization.id);

  if (error) {
    return { error: `Couldn't disconnect: ${error.message}` };
  }

  revalidatePath("/dashboard/settings");
  return { error: null };
}

export type SendPaymentLinkResult = { error: string | null; url?: string };

/** Creates (or regenerates) a real payment link for an existing pending
 * payment and stores it on that row — this is the real equivalent of the
 * mockup's "Send payment link again". The payment's own status is never
 * touched here; only the gateway's webhook, once it verifies the money
 * actually moved, is allowed to do that (see the webhook route). */
export async function sendPaymentLink(paymentId: string): Promise<SendPaymentLinkResult> {
  const parsedId = z.string().uuid().safeParse(paymentId);
  if (!parsedId.success) {
    return { error: "Invalid payment." };
  }

  const ctx = await getSessionContext();
  if (!(await checkRateLimit(`payment-gateway:send-link:${ctx.organization.id}`, 20, 10 * 60 * 1000))) {
    return { error: "Too many link requests. Wait a few minutes and try again." };
  }

  const supabase = await createClient();

  const { data: payment, error: paymentError } = await supabase
    .from("payments")
    .select("id, member_id, amount_minor, currency, status")
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsedId.data)
    .maybeSingle();
  if (paymentError) return { error: `Couldn't load this payment: ${paymentError.message}` };
  if (!payment) return { error: "Payment not found." };
  if (payment.status !== "pending_confirmation") {
    return { error: "Only a payment still awaiting confirmation can get a payment link." };
  }

  const { data: integration, error: integrationError } = await supabase
    .from("payment_gateway_integrations")
    .select("provider, status, key_id, key_secret_encrypted, webhook_secret_encrypted")
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();
  if (integrationError) return { error: `Couldn't load the payment gateway: ${integrationError.message}` };

  // Same resolution the checkout flow uses, so both collection paths agree
  // on which account a gym is collecting through.
  const gateway = resolveOrgGateway(integration ?? null);
  if (!gateway) {
    return { error: "Connect a payment gateway in Settings first." };
  }

  const { data: member, error: memberError } = await supabase
    .from("members")
    .select("first_name, last_name, phone_e164, email")
    .eq("organization_id", ctx.organization.id)
    .eq("id", payment.member_id)
    .maybeSingle();
  if (memberError) return { error: `Couldn't load the member: ${memberError.message}` };
  if (!member) return { error: "Member not found." };

  const client = getGatewayClient(gateway.provider);

  try {
    const credentials = gateway.credentials;
    const memberName = [member.first_name, member.last_name].filter(Boolean).join(" ");
    const origin = await resolveOrigin();
    const result = await client.createPaymentLink(credentials, {
      amountMinor: payment.amount_minor,
      currency: payment.currency,
      description: `${ctx.organization.name} membership payment`,
      customerName: memberName,
      customerContactE164: member.phone_e164,
      customerEmail: member.email,
      referenceId: payment.id,
      // A landing page only — the redirect never changes payment.status
      // itself, per plan.md §12.4: only a verified webhook does that.
      callbackUrl: `${origin}/dashboard/payments`,
    });

    const { error: updateError } = await supabase
      .from("payments")
      .update({
        provider: gateway.provider,
        payment_link_id: result.linkId,
        payment_link_url: result.shortUrl,
      })
      .eq("id", payment.id);
    if (updateError) return { error: `Link created but couldn't be saved: ${updateError.message}` };

    revalidatePath("/dashboard/payments");
    return { error: null, url: result.shortUrl };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't create a payment link." };
  }
}
