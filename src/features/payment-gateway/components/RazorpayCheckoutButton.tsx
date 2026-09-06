"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { PaymentProcessingOverlay } from "@/components/PaymentProcessingOverlay";
import { usePaymentSettlement } from "@/features/payment-gateway/use-payment-settlement";
import { createCheckoutOrder, verifyCheckoutPayment } from "@/features/payment-gateway/checkout-actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { CardIcon } from "@/core/ui/icons";

import { loadCheckoutScript, type CheckoutResponse } from "@/features/payment-gateway/checkout-script";

/**
 * Razorpay Standard Checkout — the in-page modal, for taking a pending
 * payment there and then (member at the desk, owner's phone or laptop).
 * The alternative already in this app is "Send payment link", which is the
 * right tool when the member pays later, on their own device.
 *
 * The browser never decides anything financial here. It receives an order
 * id created server-side for an amount read off the payments row, and hands
 * back three values that only mean something once the server has verified
 * their signature and re-read the payment from Razorpay
 * (see checkout-actions.ts). Every path out of the modal that isn't a
 * verified capture — dismissed, failed, network dropped — leaves the
 * payment pending, which is the safe direction to fail in: an owner can
 * still confirm or reject it by hand, and Razorpay's webhook settles it
 * independently if the money did land.
 */
export function RazorpayCheckoutButton({
  paymentId,
  amountLabel,
  onSettled,
}: {
  paymentId: string;
  amountLabel: string;
  /** Lets the surrounding sheet close itself once the money is in. */
  onSettled?: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // `notify` below defers onSettled (the sheet closing itself) until the
  // refreshed page is in — see the hook.
  const settlement = usePaymentSettlement(onSettled);
  const { pending, phase } = settlement;

  async function handleVerify(response: CheckoutResponse) {
    // The modal has closed with the member's money taken. Block the screen
    // until the payment actually reads as paid — see
    // PaymentProcessingOverlay.
    setNote(null);
    setError(null);
    settlement.startVerifying();

    let result;
    try {
      result = await verifyCheckoutPayment({
        paymentId,
        razorpayOrderId: response.razorpay_order_id ?? "",
        razorpayPaymentId: response.razorpay_payment_id ?? "",
        razorpaySignature: response.razorpay_signature ?? "",
      });
    } catch {
      // Without this the overlay would have nothing to lower it — a
      // blocking screen that cannot be dismissed is worse than no overlay.
      // The payment stays pending, which is the safe direction: the
      // webhook settles it, or an owner confirms it by hand.
      settlement.abandon();
      router.refresh();
      setError(
        "Couldn't confirm this payment from here. If the money was taken it will settle shortly — check this payment again in a minute rather than charging it twice.",
      );
      return;
    }

    if (result.error) {
      settlement.abandon();
      setError(result.error);
      return;
    }

    toast.success(result.invoiceNumber ? `Payment received — invoice ${result.invoiceNumber}.` : "Payment received.");

    settlement.settle(() => router.refresh(), { notify: true });
  }

  async function handleClick() {
    if (pending) return;
    settlement.startAttempt();
    setError(null);
    setNote(null);

    const created = await createCheckoutOrder(paymentId);
    if (created.error || !created.session) {
      settlement.abandon();
      setError(created.error ?? "Couldn't start checkout.");
      return;
    }

    try {
      await loadCheckoutScript();
    } catch {
      settlement.abandon();
      setError("Couldn't load Razorpay Checkout. Check the connection and try again.");
      return;
    }

    const Razorpay = window.Razorpay;
    if (!Razorpay) {
      settlement.abandon();
      setError("Razorpay Checkout isn't available in this browser.");
      return;
    }

    const session = created.session;
    const checkout = new Razorpay({
      key: session.key,
      amount: session.amountMinor,
      currency: session.currency,
      name: session.gymName,
      description: session.description,
      order_id: session.orderId,
      prefill: session.prefill,
      notes: session.notes,
      theme: { color: "#bf3b15" },
      handler: (response: CheckoutResponse) => {
        void handleVerify(response);
      },
      modal: {
        ondismiss: () => {
          if (settlement.wasCaptured()) return;
          settlement.abandon();
          setNote("Checkout closed — this payment is still pending.");
        },
      },
    });

    checkout.on("payment.failed", (response) => {
      settlement.abandon();
      setError(response.error?.description ?? "The payment failed. Nothing has been charged for this attempt.");
    });

    // The modal owns the interaction from here; `pending` is cleared by
    // whichever of handler / ondismiss / payment.failed fires.
    checkout.open();
  }

  return (
    <div className="flex flex-col gap-1.5">
      <PaymentProcessingOverlay
        open={phase !== null}
        title={phase === "settling" ? "Recording the payment…" : "Confirming the payment…"}
        detail={
          phase === "settling"
            ? "Payment confirmed. Updating the member's record and generating the receipt."
            : "Please don't close this window or press back while we confirm it with Razorpay."
        }
      />
      <button
        type="button"
        disabled={pending}
        onClick={handleClick}
        className="press-scale flex items-center justify-center bg-accent py-3 text-[13px] font-bold text-on-accent transition hover:bg-ink disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={CardIcon} pending={pending}>
          {pending ? "Opening checkout…" : `Collect ${amountLabel} now`}
        </ButtonLabel>
      </button>
      {note ? <p className="px-1 text-[11.5px] font-medium text-mute">{note}</p> : null}
      {error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {error}
        </p>
      ) : null}
    </div>
  );
}
