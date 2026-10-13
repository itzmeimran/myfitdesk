"use client";

import { Button } from "@/components/Button";
import { CardIcon } from "@/core/ui/icons";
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
export function WhatsAppCreditCheckout({
  packages,
  creditsPerMessage,
}: {
  packages: WhatsAppCreditPackage[];
  /** What one message costs, so a pack can be shown as a message count. */
  creditsPerMessage: number;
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
      <p className="text-[11.5px] font-semibold text-mute">
        WhatsApp credit packages aren&apos;t configured on this deployment yet.
      </p>
    );
  }

  return (
    <div id="buy-credits" className="flex scroll-mt-20 flex-col gap-3">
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
        <h3 className="font-display text-[18px] leading-tight text-ink">Choose a message pack</h3>
        <p className="text-[11.5px] leading-relaxed text-mute">
          Each message uses {creditsPerMessage} {creditsPerMessage === 1 ? "credit" : "credits"}. Select the pack that matches how many messages you send. Payment is handled securely by Razorpay.
        </p>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        {packages.map((pkg, i) => {
          // The highest-priced package is the best per-credit deal in this
          // catalogue's shape (more credits, lower cost-per-credit) — flagged
          // rather than hand-picked so a third tier slots in correctly.
          const isBestValue = packages.length > 1 && i === packages.length - 1;
          return (
            <article
              key={pkg.id}
              className={`relative flex min-h-[190px] flex-col border-[1.5px] p-4 transition-[border-color,background-color] ${
                isBestValue ? "border-ink bg-hi/8" : "border-line bg-paper hover:border-mute3"
              }`}
            >
              <div className="flex min-h-6 items-start justify-between gap-2">
                <span className="text-[9px] font-bold uppercase tracking-[0.13em] text-mute2">Message pack</span>
                {isBestValue ? (
                  <span className="bg-hi px-2 py-1 text-[9px] font-bold uppercase tracking-[0.08em] text-ink">
                    Best value
                  </span>
                ) : null}
              </div>

              <div className="mt-3 flex flex-col gap-2">
                <div>
                  <h4 className="font-display text-[27px] leading-none tabular-nums text-ink">
                    {Math.floor(pkg.credits / creditsPerMessage).toLocaleString("en-IN")}{" "}
                    <span className="text-[15px]">messages</span>
                  </h4>
                  <p className="mt-1.5 text-[12px] tabular-nums text-mute">{pkg.credits.toLocaleString("en-IN")} credits</p>
                </div>
                <div className="flex items-baseline justify-between gap-2 border-t border-line pt-2.5">
                  <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-mute">Price</span>
                  <span className="font-display text-[21px] leading-none tabular-nums text-ink">
                    {formatMinor(pkg.priceMinor, pkg.currency)}
                  </span>
                </div>
                <p className="text-right text-[11px] tabular-nums text-mute">
                  {formatMinor(Math.round((pkg.priceMinor * creditsPerMessage) / pkg.credits), pkg.currency)} per message
                </p>
              </div>

              <Button
                variant="primary"
                fullWidth
                icon={CardIcon}
                disabled={pending && buyingId !== pkg.id}
                pending={pending && buyingId === pkg.id}
                pendingLabel="Opening checkout…"
                onClick={() => void handleBuy(pkg)}
                aria-label={`Buy ${Math.floor(pkg.credits / creditsPerMessage).toLocaleString("en-IN")} WhatsApp messages for ${formatMinor(pkg.priceMinor, pkg.currency)}`}
                className="mt-auto"
              >
                Buy now
              </Button>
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
    </div>
  );
}
