/**
 * Loads Razorpay's checkout.js once per page, on demand.
 *
 * Shared by both checkout surfaces — a member paying the gym
 * (RazorpayCheckoutButton) and a gym owner paying MyFitDesk
 * (BillingCheckoutButton) — so the script is fetched at most once even
 * when both are reachable, and never at all until someone actually starts
 * a payment.
 *
 * A memoised promise rather than next/script: a Transactions list renders
 * one button per row, and next/script dedupes by src but only fires onLoad
 * for the first instance, leaving later ones with no signal. A promise is
 * unambiguous about which callers are still waiting.
 */

export type RazorpayInstance = {
  open: () => void;
  on: (event: "payment.failed", handler: (response: { error?: { description?: string } }) => void) => void;
};

/** What checkout.js hands back to `handler` on success. */
export type CheckoutResponse = {
  razorpay_payment_id?: string;
  razorpay_order_id?: string;
  razorpay_subscription_id?: string;
  razorpay_signature?: string;
};

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

const CHECKOUT_SRC = "https://checkout.razorpay.com/v1/checkout.js";

let checkoutScript: Promise<void> | null = null;

export function loadCheckoutScript(): Promise<void> {
  if (checkoutScript) return checkoutScript;
  checkoutScript = new Promise<void>((resolve, reject) => {
    if (window.Razorpay) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = CHECKOUT_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      // Let the next click retry rather than caching the failure forever.
      checkoutScript = null;
      reject(new Error("Couldn't load Razorpay Checkout."));
    };
    document.body.appendChild(script);
  });
  return checkoutScript;
}
