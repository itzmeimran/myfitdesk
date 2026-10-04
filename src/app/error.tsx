"use client";

/**
 * The boundary for everything outside /dashboard — login, signup, the
 * onboarding steps, invite-accept, password reset. Those screens are where a
 * brand-new gym owner meets the product for the first time, so a raw crash
 * page there is the most expensive one in the app.
 *
 * Sends people to /login rather than /dashboard: someone hitting an error on
 * a signed-out screen usually has no session to go back to.
 */

import { useEffect } from "react";
import { ErrorState } from "@/components/ErrorState";
import { SignInIcon } from "@/core/ui/icons";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Route error", error);
  }, [error]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-sand">
      <ErrorState
        title="Something went wrong"
        description="We couldn't finish loading this page. Nothing you entered was lost — try again, or head back to sign in."
        digest={error.digest}
        onRetry={reset}
        homeHref="/login"
        homeLabel="Go to sign in"
        homeIcon={SignInIcon}
      />
    </main>
  );
}
