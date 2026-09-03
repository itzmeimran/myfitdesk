import "server-only";
import type { PaymentGatewayClient } from "@/features/payment-gateway/provider";

/**
 * PhonePe is not wired up yet. Its Payment Links API requires prior
 * approval from PhonePe's business team, and its current API version
 * (OAuth-based PG Checkout v2 vs. the older salt-key/checksum Standard
 * Checkout) couldn't be confirmed reliably from this environment — see the
 * "PhonePe scope" decision in CLAUDE.md. Rather than guess at request
 * shapes or a checksum formula for code that moves real money, every entry
 * point here fails loudly and explicitly instead of attempting a request or
 * accepting a webhook it can't actually verify.
 */

export class PhonePeNotSupportedError extends Error {
  constructor() {
    super("PhonePe isn't available yet — connect Razorpay for now.");
    this.name = "PhonePeNotSupportedError";
  }
}

async function createPaymentLink(): Promise<never> {
  throw new PhonePeNotSupportedError();
}

async function verifyCredentials(): Promise<never> {
  throw new PhonePeNotSupportedError();
}

/** Never trust or process a PhonePe webhook — there's no real signature
 * check implemented, so treating anything as verified here would be worse
 * than doing nothing. */
function verifyAndParseWebhook(): null {
  return null;
}

export const phonepeClient: PaymentGatewayClient = {
  provider: "phonepe",
  createPaymentLink,
  verifyCredentials,
  verifyAndParseWebhook,
};
