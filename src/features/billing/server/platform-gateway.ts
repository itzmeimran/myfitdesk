import "server-only";
import { serverEnv } from "@/core/config/server";
import type { GatewayCredentials } from "@/features/payment-gateway/provider";
import { resolveRecurringEnvironment } from "@/features/billing/autopay-policy";

/**
 * MyFitDesk's OWN Razorpay account — the one SaaS package payments are
 * collected into.
 *
 * This is the deliberate opposite of `features/payment-gateway/server/
 * credentials.ts`, which resolves the *gym's* account for member payments.
 * Two accounts, two directions of money, and they must never be confused:
 *   - a gym's member paying the gym  -> the gym's connected account;
 *   - a gym owner paying MyFitDesk   -> this one, from env.
 *
 * Because these credentials are app-level rather than per-tenant, they are
 * a plain env var — and unlike the gym flow there is no NODE_ENV or
 * test-key restriction here, since this IS the production path for billing.
 * Whether it is a live or test key is simply which key you deploy.
 */
export function getPlatformGatewayCredentials(): GatewayCredentials | null {
  const keyId = serverEnv.RAZORPAY_KEY_ID;
  const keySecret = serverEnv.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) return null;
  return { keyId, keySecret, webhookSecret: serverEnv.RAZORPAY_WEBHOOK_SECRET ?? null };
}

/** Whether package checkout can run at all on this deployment. The billing
 * page uses this to explain itself instead of showing a button that would
 * fail. */
export function isPlatformBillingConfigured(): boolean {
  return getPlatformGatewayCredentials() !== null;
}

/** True when billing is running against a Razorpay test key — surfaced in
 * the UI so nobody mistakes a test capture for a real charge. */
export function isPlatformTestMode(): boolean {
  return (serverEnv.RAZORPAY_KEY_ID ?? "").startsWith("rzp_test_");
}

export function getRecurringGateway() {
  if (!serverEnv.PLATFORM_AUTOPAY_ENABLED) throw new Error("AutoPay is disabled on this deployment.");
  return getRecurringSettlementGateway();
}

/** Verify/record genuine charges from previously authorized mandates even if
 * enrollment is switched off. The rollout flag does not cancel provider-side
 * mandates and must never cause a captured payment to disappear from billing. */
export function getRecurringSettlementGateway() {
  const credentials = getPlatformGatewayCredentials();
  if (!credentials?.webhookSecret) throw new Error("AutoPay is not configured on this deployment.");
  const environment = resolveRecurringEnvironment(credentials.keyId, serverEnv.RAZORPAY_BILLING_ENVIRONMENT, process.env.VERCEL_ENV, serverEnv.SUPABASE_URL);
  return { credentials, environment };
}
export function isAutoPayConfigured(): boolean {
  try { getRecurringGateway(); return true; } catch { return false; }
}
