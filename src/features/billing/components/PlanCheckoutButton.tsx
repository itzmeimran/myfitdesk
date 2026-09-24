"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { PaymentProcessingOverlay } from "@/components/PaymentProcessingOverlay";
import { usePaymentSettlement } from "@/features/payment-gateway/use-payment-settlement";
import { createPlanOrder, verifyPackagePayment } from "@/app/dashboard/billing/actions";
import { loadCheckoutScript, type CheckoutResponse } from "@/features/payment-gateway/checkout-script";

/**
 * The dynamic-plan counterpart to BillingCheckoutButton — same two-step
 * checkout, order created server-side then verified server-side, but for a
 * plan_id-owned billing cycle whose charge amount comes from
 * plan_effective_price() (createPlanOrder) instead of a legacy package's
 * price_minor directly (createPackageOrder).
 *
 * Deliberately reuses verifyPackagePayment as-is rather than a second verify
 * function: that step only ever compares Razorpay's captured amount against
 * `platform_payments.amount_minor`, which was already fixed correctly at
 * order-creation time regardless of which action created the row — it has
 * no legacy-specific logic to duplicate.
 */
export function PlanCheckoutButton({
  cycleId,
  label,
  variant = "primary",
  activatedHref,
}: {
  cycleId: string;
  label: string;
  variant?: "primary" | "secondary";
  activatedHref?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const settlement = usePaymentSettlement();
  const { pending, phase } = settlement;

  async function handleVerify(platformPaymentId: string, response: CheckoutResponse) {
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
      settlement.abandon();
      router.refresh();
      setError(
        "Couldn't confirm your payment from here — if money was deducted, it will still activate your plan shortly once we hear from Razorpay. Refresh in a minute to check.",
      );
      return;
    }

    if (result.error) {
      settlement.abandon();
      router.refresh();
      setError(result.error);
      return;
    }

    toast.success(
      result.scheduled
        ? `Payment received${result.invoiceNumber ? ` — invoice ${result.invoiceNumber}` : ""}. This plan will start automatically once your current period ends — see "Upcoming plan".`
        : result.invoiceNumber
          ? `Plan activated — invoice ${result.invoiceNumber}.`
          : "Plan activated.",
    );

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
      created = await createPlanOrder(cycleId);
    } catch {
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
      description: `${session.packageName} plan`,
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
        title={phase === "settling" ? "Activating your plan…" : "Confirming your payment…"}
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
