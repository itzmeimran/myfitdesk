"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { PaymentProcessingOverlay } from "@/components/PaymentProcessingOverlay";
import { usePaymentSettlement } from "@/features/payment-gateway/use-payment-settlement";
import {
  createWhatsAppCreditOrder,
  verifyWhatsAppCreditPayment,
} from "@/app/dashboard/whatsapp/credit-actions";
import { loadCheckoutScript, type CheckoutResponse } from "@/features/payment-gateway/checkout-script";
import { formatMinor } from "@/core/money/format";
import type { WhatsAppCreditPackage } from "@/features/whatsapp/credits";
import { rankCreditPackages, type CreditLevel } from "@/features/whatsapp/overview-logic";

/**
 * Buy WhatsApp credits — a gym owner paying MyFitDesk, through MyFitDesk's
 * own Razorpay account. Structurally the same two-step checkout as
 * BillingCheckoutButton (createPackageOrder/verifyPackagePayment): the
 * browser is handed an order id created server-side for a price read off
 * the package catalogue, and what it hands back is only believed once the
 * server verifies the signature and re-reads the payment from Razorpay.
 * Credits are added the instant that verification succeeds — see
 * verifyWhatsAppCreditPayment/settleWhatsAppCreditPurchase.
 */
const HEADING: Record<CreditLevel, string> = {
  healthy: "Buy more credits",
  low: "Top up your credits",
  exhausted: "Add credits to resume sending",
};
const BLURB: Record<CreditLevel, string> = {
  healthy: "No rush — you have plenty for now. Payment is handled securely by Razorpay.",
  low: "Your balance is running low. Payment is handled securely by Razorpay.",
  exhausted: "Automatic messages are paused until you add credits. Payment is handled securely by Razorpay.",
};

/** The grid only ever uses as many columns as there are packs, so one or two
 * packs never sit beside empty cells. */
function gridColumns(count: number): string {
  if (count >= 3) return "md:grid-cols-3";
  if (count === 2) return "md:grid-cols-2";
  return "md:max-w-xs";
}

export function WhatsAppCreditCheckout({
  packages,
  level = "healthy",
}: {
  packages: WhatsAppCreditPackage[];
  /** How prominent the purchase UI is. A healthy balance gets a quiet, compact
   * set of packs; a low or empty one gets an outlined, louder block. */
  level?: CreditLevel;
}) {
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [buyingId, setBuyingId] = useState<string | null>(null);
  const settlement = usePaymentSettlement();
  const { pending, phase } = settlement;

  async function handleVerify(purchaseId: string, response: CheckoutResponse) {
    // Razorpay's modal has just closed with the money taken — see
    // PaymentProcessingOverlay for why the screen is blocked from here
    // until the new balance is actually on screen.
    setNote(null);
    setError(null);
    settlement.startVerifying();

    let result;
    try {
      result = await verifyWhatsAppCreditPayment({
        purchaseId,
        razorpayOrderId: response.razorpay_order_id ?? "",
        razorpayPaymentId: response.razorpay_payment_id ?? "",
        razorpaySignature: response.razorpay_signature ?? "",
      });
    } catch {
      settlement.abandon();
      setBuyingId(null);
      router.refresh();
      setError(
        "Couldn't confirm your payment from here — if money was deducted, your credits will still be added shortly once we hear from Razorpay. Refresh in a minute to check.",
      );
      return;
    }

    if (result.error) {
      settlement.abandon();
      setBuyingId(null);
      // Refresh regardless: if the webhook already settled the purchase,
      // the page should show that even when this call reported a problem.
      router.refresh();
      setError(result.error);
      return;
    }

    toast.success(
      typeof result.credits === "number"
        ? `${result.credits.toLocaleString("en-IN")} credits added.`
        : "Credits added.",
    );

    settlement.settle(() => {
      setBuyingId(null);
      router.refresh();
    });
  }

  async function handleBuy(pkg: WhatsAppCreditPackage) {
    if (pending) return;
    setBuyingId(pkg.id);
    settlement.startAttempt();
    setError(null);
    setNote(null);

    let created;
    try {
      created = await createWhatsAppCreditOrder(pkg.id);
    } catch {
      settlement.abandon();
      setBuyingId(null);
      setError("Couldn't reach the server. Check your connection and try again.");
      return;
    }
    if (created.error || !created.session) {
      settlement.abandon();
      setBuyingId(null);
      setError(created.error ?? "Couldn't start checkout.");
      return;
    }

    try {
      await loadCheckoutScript();
    } catch {
      settlement.abandon();
      setBuyingId(null);
      setError("Couldn't load Razorpay Checkout. Check the connection and try again.");
      return;
    }

    const Razorpay = window.Razorpay;
    if (!Razorpay) {
      settlement.abandon();
      setBuyingId(null);
      setError("Razorpay Checkout isn't available in this browser.");
      return;
    }

    const session = created.session;
    const checkout = new Razorpay({
      key: session.key,
      amount: session.amountMinor,
      currency: session.currency,
      name: "MyFitDesk",
      description: `${session.packageName} — WhatsApp credits`,
      order_id: session.orderId,
      prefill: session.prefill,
      notes: session.notes,
      theme: { color: "#bf3b15" },
      handler: (response: CheckoutResponse) => {
        void handleVerify(session.purchaseId, response);
      },
      modal: {
        ondismiss: () => {
          if (settlement.wasCaptured()) return;
          settlement.abandon();
          setBuyingId(null);
          setNote("Checkout closed — nothing has been charged.");
        },
      },
    });

    checkout.on("payment.failed", (response) => {
      settlement.abandon();
      setBuyingId(null);
      setError(response.error?.description ?? "The payment failed. Nothing has been charged.");
    });

    checkout.open();
  }

  if (packages.length === 0) {
    return (
      <p id="buy-credits" className="text-[11.5px] font-semibold text-mute">
        WhatsApp credit packages aren&apos;t configured on this deployment yet.
      </p>
    );
  }

  const ranked = rankCreditPackages(packages);
  const urgent = level !== "healthy";

  return (
    <section
      id="buy-credits"
      aria-label="Buy WhatsApp credits"
      className={`flex scroll-mt-20 flex-col gap-3 ${urgent ? "border-[1.5px] border-accent p-3.5" : ""}`}
    >
      <PaymentProcessingOverlay
        open={phase !== null}
        title={phase === "settling" ? "Adding your credits…" : "Confirming your payment…"}
        detail={
          phase === "settling"
            ? "Payment confirmed. Crediting your balance — this only takes a moment."
            : "Please don't close this window or press back while we confirm it with Razorpay."
        }
      />

      <div className="flex flex-col gap-1">
        <h3 className={`font-display leading-tight text-ink ${urgent ? "text-[18px]" : "text-[15px]"}`}>
          {HEADING[level]}
        </h3>
        <p className="text-[11.5px] leading-relaxed text-mute">{BLURB[level]}</p>
      </div>

      <div className={`grid grid-cols-1 gap-2 ${gridColumns(ranked.length)}`}>
        {ranked.map((pkg) => {
          const isBestValue = pkg.badge === "best_value";
          return (
            <article
              key={pkg.id}
              className={`flex items-center justify-between gap-3 border-[1.5px] p-3 transition-[border-color,background-color] md:flex-col md:items-stretch md:p-4 ${
                isBestValue ? "border-ink bg-hi/8" : "border-line bg-paper hover:border-mute3"
              }`}
            >
              <div className="flex min-w-0 flex-col gap-1">
                {isBestValue ? (
                  <span className="self-start bg-hi px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-ink">
                    Best value
                  </span>
                ) : null}
                <h4 className="font-display text-[20px] leading-none tabular-nums text-ink md:text-[24px]">
                  {pkg.credits.toLocaleString("en-IN")} <span className="text-[12px] md:text-[14px]">credits</span>
                </h4>
                <span className="font-display text-[15px] leading-none tabular-nums text-ink md:mt-1 md:text-[18px]">
                  {formatMinor(pkg.priceMinor, pkg.currency)}
                </span>
              </div>

              <button
                type="button"
                disabled={pending}
                onClick={() => void handleBuy(pkg)}
                aria-label={`Buy ${pkg.credits.toLocaleString("en-IN")} WhatsApp credits for ${formatMinor(pkg.priceMinor, pkg.currency)}`}
                className="press-scale flex min-h-[44px] min-w-[104px] flex-shrink-0 items-center justify-center gap-2 bg-accent px-4 text-[12.5px] font-bold text-on-accent transition-colors hover:bg-ink disabled:pointer-events-none disabled:opacity-60 md:w-full"
              >
                {pending && buyingId === pkg.id ? "Opening…" : "Buy now"}
              </button>
            </article>
          );
        })}
      </div>

      {note ? <p className="px-1 text-[11.5px] font-medium text-mute">{note}</p> : null}
      {error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {error}
        </p>
      ) : null}
    </section>
  );
}
