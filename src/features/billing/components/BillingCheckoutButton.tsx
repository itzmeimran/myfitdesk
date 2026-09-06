"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { createPackageOrder, verifyPackagePayment } from "@/app/dashboard/billing/actions";
import { loadCheckoutScript, type CheckoutResponse } from "@/features/payment-gateway/checkout-script";

/**
 * Buy or renew a MyFitDesk package — a gym owner paying MyFitDesk, through
 * MyFitDesk's own Razorpay account.
 *
 * Structurally the same two-step checkout as the member-payment button, and
 * for the same reason: the browser is handed an order id created server-side
 * for a price read off the package catalogue, and what it hands back is only
 * believed after the server verifies the signature and re-reads the payment
 * from Razorpay.
 *
 * Failing safe means the opposite thing here, though. A member payment that
 * cannot be verified stays pending and someone chases it. A package payment
 * that cannot be verified leaves the gym unrenewed while its money has
 * moved — so the failure copy points at the webhook catching up rather than
 * inviting a second payment, and the page refreshes either way so the owner
 * sees the real subscription state rather than this component's guess.
 */
export function BillingCheckoutButton({
  packageId,
  label,
  variant = "primary",
  onActivated,
}: {
  packageId: string;
  label: string;
  variant?: "primary" | "secondary";
  /** Called after a successful, verified activation — e.g. the onboarding
   * subscription step uses this to move on to the dashboard instead of
   * staying put the way the billing page does. */
  onActivated?: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function handleVerify(platformPaymentId: string, response: CheckoutResponse) {
    setPending(true);
    setNote("Confirming your payment…");

    let result;
    try {
      result = await verifyPackagePayment({
        platformPaymentId,
        razorpayOrderId: response.razorpay_order_id ?? "",
        razorpayPaymentId: response.razorpay_payment_id ?? "",
        razorpaySignature: response.razorpay_signature ?? "",
      });
    } catch {
      setPending(false);
      setNote(null);
      router.refresh();
      setError(
        "Couldn't confirm your payment from here — if money was deducted, it will still activate your package shortly once we hear from Razorpay. Refresh in a minute to check.",
      );
      return;
    }
    setPending(false);
    setNote(null);

    // Refresh regardless: if the webhook already activated the package, the
    // page should show that even when this call reported a problem.
    router.refresh();

    if (result.error) {
      setError(result.error);
      return;
    }
    toast.success(
      result.invoiceNumber ? `Package activated — invoice ${result.invoiceNumber}.` : "Package activated.",
    );
    onActivated?.();
  }

  async function handleClick() {
    if (pending) return;
    setPending(true);
    setError(null);
    setNote(null);

    let created;
    try {
      created = await createPackageOrder(packageId);
    } catch {
      // A network drop calling the server action itself, not a returned
      // `{ error }` — same user-facing outcome either way: stop the
      // spinner and let them retry, rather than leaving it stuck.
      setPending(false);
      setError("Couldn't reach the server. Check your connection and try again.");
      return;
    }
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
      name: "MyFitDesk",
      description: `${session.packageName} package`,
      order_id: session.orderId,
      prefill: session.prefill,
      notes: session.notes,
      theme: { color: "#bf3b15" },
      handler: (response: CheckoutResponse) => {
        void handleVerify(session.platformPaymentId, response);
      },
      modal: {
        ondismiss: () => {
          setPending(false);
          setNote("Checkout closed — nothing has been charged.");
        },
      },
    });

    checkout.on("payment.failed", (response) => {
      setPending(false);
      setError(response.error?.description ?? "The payment failed. Nothing has been charged.");
    });

    checkout.open();
  }

  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        disabled={pending}
        onClick={handleClick}
        className={
          variant === "primary"
            ? "press-scale w-full bg-accent py-3 text-[13px] font-bold text-on-accent transition hover:bg-ink disabled:pointer-events-none disabled:opacity-60"
            : "press-scale w-full border-[1.5px] border-ink py-3 text-[12.5px] font-bold text-ink transition hover:bg-ink hover:text-sand disabled:pointer-events-none disabled:opacity-60"
        }
      >
        {pending ? "Opening checkout…" : label}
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
