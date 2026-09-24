"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { PaymentProcessingOverlay } from "@/components/PaymentProcessingOverlay";
import { usePaymentSettlement } from "@/features/payment-gateway/use-payment-settlement";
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
  activatedHref,
}: {
  packageId: string;
  label: string;
  variant?: "primary" | "secondary";
  /** Where to go after a successful, verified activation — the onboarding
   * subscription step moves on to the dashboard, while renewing from the
   * billing page stays put and simply refreshes (omit it).
   *
   * A plain href rather than a callback so the whole post-payment sequence
   * — verify, then refresh or navigate — is owned here, which is what lets
   * the overlay below stay up until the new state is actually on screen. */
  activatedHref?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const settlement = usePaymentSettlement();
  const { pending, phase } = settlement;

  async function handleVerify(platformPaymentId: string, response: CheckoutResponse) {
    // Razorpay's modal has just closed with the money taken. From here to
    // the moment the new package is on screen, the screen is blocked —
    // see PaymentProcessingOverlay for why this is not an inline note.
    setNote(null);
    setError(null);
    settlement.startVerifying();

    let result;
    try {
      result = await verifyPackagePayment({
        platformPaymentId,
        razorpayOrderId: response.razorpay_order_id ?? "",
        razorpayPaymentId: response.razorpay_payment_id ?? "",
        razorpaySignature: response.razorpay_signature ?? "",
      });
    } catch {
      // Drop the overlay: this needs reading and deciding on, not a
      // spinner. The refresh still runs, in case the webhook got there.
      settlement.abandon();
      router.refresh();
      setError(
        "Couldn't confirm your payment from here — if money was deducted, it will still activate your package shortly once we hear from Razorpay. Refresh in a minute to check.",
      );
      return;
    }

    if (result.error) {
      settlement.abandon();
      // Refresh regardless: if the webhook already activated the package,
      // the page should show that even when this call reported a problem.
      router.refresh();
      setError(result.error);
      return;
    }

    toast.success(
      result.scheduled
        ? `Payment received${result.invoiceNumber ? ` — invoice ${result.invoiceNumber}` : ""}. This plan will start automatically once your current period ends — see "Upcoming plan".`
        : result.invoiceNumber
          ? `Package activated — invoice ${result.invoiceNumber}.`
          : "Package activated.",
    );

    // Verified. The package is real now, but the page is still showing the
    // old one — keep the overlay up across the refetch so it changes while
    // the user is being told it is changing, rather than a few seconds
    // later out of nowhere. The effect above lowers it once this settles;
    // on the onboarding path the component unmounts into the dashboard
    // with the overlay still covering the swap.
    settlement.settle(() => {
      if (activatedHref) router.push(activatedHref);
      else router.refresh();
    });
  }

  async function handleClick() {
    if (pending) return;
    settlement.startAttempt();
    setError(null);
    setNote(null);

    let created;
    try {
      created = await createPackageOrder(packageId);
    } catch {
      // A network drop calling the server action itself, not a returned
      // `{ error }` — same user-facing outcome either way: stop the
      // spinner and let them retry, rather than leaving it stuck.
      settlement.abandon();
      setError("Couldn't reach the server. Check your connection and try again.");
      return;
    }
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
          if (settlement.wasCaptured()) return;
          settlement.abandon();
          setNote("Checkout closed — nothing has been charged.");
        },
      },
    });

    checkout.on("payment.failed", (response) => {
      settlement.abandon();
      setError(response.error?.description ?? "The payment failed. Nothing has been charged.");
    });

    checkout.open();
  }

  return (
    <div className="flex flex-col gap-1.5">
      <PaymentProcessingOverlay
        open={phase !== null}
        title={phase === "settling" ? "Activating your package…" : "Confirming your payment…"}
        detail={
          phase === "settling"
            ? "Payment confirmed. Setting up your subscription — this only takes a moment."
            : "Please don't close this window or press back while we confirm it with Razorpay."
        }
      />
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
