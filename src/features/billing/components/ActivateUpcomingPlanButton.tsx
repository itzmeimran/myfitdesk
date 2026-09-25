"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { activatePendingPackageNow } from "@/app/dashboard/billing/actions";
import { PaymentProcessingOverlay } from "@/components/PaymentProcessingOverlay";
import { Sheet } from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { usePaymentSettlement } from "@/features/payment-gateway/use-payment-settlement";

/**
 * Same "the screen must never be witnessed half-changed" shape as the
 * Razorpay checkout buttons (BillingCheckoutButton, PlanCheckoutButton,
 * RazorpayCheckoutButton) — see usePaymentSettlement's own doc comment.
 * There is no external gateway round trip here (activatePendingPackageNow
 * does the read + guarded write itself), but the failure mode is the same
 * one that flow exists to prevent: `router.refresh()` returns void and
 * settles whenever the RSC payload lands, so closing the confirmation sheet
 * the instant the server call returns left the page showing the old
 * ("still trialing") state for however long the refetch took — read from
 * outside as "I clicked Activate and nothing happened."
 *
 * `onSettled` closes the sheet only once the refreshed page is actually on
 * screen, not the moment the server call resolves — see the hook.
 */
export function ActivateUpcomingPlanButton({
  packageName,
  currentPeriodLabel,
}: {
  packageName: string;
  currentPeriodLabel: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settlement = usePaymentSettlement(() => setOpen(false));
  const { pending, phase } = settlement;

  async function activate() {
    if (pending) return;
    setError(null);
    // Blocks the screen from here — see PaymentProcessingOverlay. There is
    // no separate "verify with a gateway" step here, so this one phase
    // covers both the server call and the refetch that follows it.
    settlement.startVerifying();

    let result;
    try {
      result = await activatePendingPackageNow();
    } catch {
      settlement.abandon();
      setError("Couldn't reach the server. Check your connection and try again.");
      return;
    }

    if (result.error) {
      settlement.abandon();
      // Refresh regardless: if a concurrent request already activated it
      // (or the daily cron beat this click to it), the page should show
      // that rather than the stale pending state this call saw.
      router.refresh();
      setError(result.error);
      return;
    }

    toast.success(`${result.packageName ?? packageName} is now active.`);
    // Hold the overlay across the refetch, so the page changes while the
    // owner is being told it is changing, and close the sheet only once
    // that refreshed state is actually on screen.
    settlement.settle(() => router.refresh(), { notify: true });
  }

  return (
    <>
      <PaymentProcessingOverlay
        open={phase !== null}
        title={`Activating ${packageName}…`}
        detail={
          phase === "settling"
            ? "Almost done — updating your account."
            : "Please don't close this window while we update your subscription."
        }
      />

      <button
        type="button"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        className="press-scale w-full border-[1.5px] border-ink bg-paper px-5 py-2.5 text-[12.5px] font-bold text-ink transition hover:bg-ink hover:text-paper focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink sm:w-auto"
      >
        Activate now
      </button>

      <Sheet
        open={open}
        onClose={() => {
          if (!pending) setOpen(false);
        }}
        eyebrow="Confirm activation"
        title={`Activate ${packageName} now?`}
        maxHeightClassName="max-h-[80%]"
      >
        <p className="text-[12.5px] leading-relaxed text-mute">
          Your {currentPeriodLabel} will end immediately. The full {packageName} period will start today,
          and any remaining time in the current period cannot be restored.
        </p>

        {error ? (
          <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
            {error}
          </p>
        ) : null}

        <div className="grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => setOpen(false)}
            className="min-h-11 border-[1.5px] border-ink px-4 text-[12.5px] font-bold text-ink transition hover:bg-sand disabled:opacity-50"
          >
            Keep current period
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={activate}
            className="min-h-11 bg-ink px-4 text-[12.5px] font-bold text-paper transition hover:bg-ink2 disabled:opacity-60"
          >
            {pending ? "Activating…" : `Activate ${packageName}`}
          </button>
        </div>
      </Sheet>
    </>
  );
}
