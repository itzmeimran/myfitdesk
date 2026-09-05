"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { createCheckoutOrder, verifyCheckoutPayment } from "@/features/payment-gateway/checkout-actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { CardIcon } from "@/core/ui/icons";

/** Razorpay's checkout.js response, handed to `handler` on success. */
type CheckoutResponse = {
  razorpay_payment_id?: string;
  razorpay_order_id?: string;
  razorpay_signature?: string;
};

type RazorpayInstance = {
  open: () => void;
  on: (event: "payment.failed", handler: (response: { error?: { description?: string } }) => void) => void;
};

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

const CHECKOUT_SRC = "https://checkout.razorpay.com/v1/checkout.js";

/** Module-level so the script is fetched at most once per page even though
 * a Transactions list renders one of these per row, and not at all until
 * someone actually starts a payment. next/script would also dedupe by src,
 * but only fires onLoad for the first instance — a promise is unambiguous
 * about which callers are still waiting. */
let checkoutScript: Promise<void> | null = null;

function loadCheckoutScript(): Promise<void> {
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
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function handleVerify(response: CheckoutResponse) {
    setPending(true);
    setNote("Verifying payment…");
    const result = await verifyCheckoutPayment({
      paymentId,
      razorpayOrderId: response.razorpay_order_id ?? "",
      razorpayPaymentId: response.razorpay_payment_id ?? "",
      razorpaySignature: response.razorpay_signature ?? "",
    });
    setPending(false);
    setNote(null);

    if (result.error) {
      setError(result.error);
      return;
    }

    toast.success(result.invoiceNumber ? `Payment received — invoice ${result.invoiceNumber}.` : "Payment received.");
    router.refresh();
    onSettled?.();
  }

  async function handleClick() {
    if (pending) return;
    setPending(true);
    setError(null);
    setNote(null);

    const created = await createCheckoutOrder(paymentId);
    if (created.error || !created.session) {
      setPending(false);
      setError(created.error ?? "Couldn't start checkout.");
      return;
    }

    try {
      await loadCheckoutScript();
    } catch {
      setPending(false);
      setError("Couldn't load Razorpay Checkout. Check the connection and try again.");
      return;
    }

    const Razorpay = window.Razorpay;
    if (!Razorpay) {
      setPending(false);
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
          setPending(false);
          setNote("Checkout closed — this payment is still pending.");
        },
      },
    });

    checkout.on("payment.failed", (response) => {
      setPending(false);
      setError(response.error?.description ?? "The payment failed. Nothing has been charged for this attempt.");
    });

    // The modal owns the interaction from here; `pending` is cleared by
    // whichever of handler / ondismiss / payment.failed fires.
    checkout.open();
  }

  return (
    <div className="flex flex-col gap-1.5">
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
