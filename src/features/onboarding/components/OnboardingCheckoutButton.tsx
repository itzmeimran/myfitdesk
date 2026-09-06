"use client";

import { useRouter } from "next/navigation";
import { BillingCheckoutButton } from "@/features/billing/components/BillingCheckoutButton";

/**
 * The onboarding subscription step's package button. Identical checkout to
 * /dashboard/billing's own — same server actions, same Razorpay Checkout,
 * same two-gate verification — except a successful, verified activation
 * moves the new owner on to the dashboard rather than leaving them on this
 * page the way renewing from Settings does.
 */
export function OnboardingCheckoutButton({ packageId, label }: { packageId: string; label: string }) {
  const router = useRouter();
  return (
    <BillingCheckoutButton
      packageId={packageId}
      label={label}
      variant="primary"
      onActivated={() => router.push("/dashboard")}
    />
  );
}
