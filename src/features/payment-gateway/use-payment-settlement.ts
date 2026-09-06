"use client";

import { useEffect, useRef, useState, useTransition } from "react";

export type SettlementPhase = "verifying" | "settling" | null;

/**
 * The window between "Razorpay took the money" and "the page shows it".
 *
 * Both checkouts in this app — a member paying the gym, and the gym paying
 * MyFitDesk — have the same shape after capture: verify server-side, then
 * refetch the page. Neither step is instant, and `router.refresh()` returns
 * void and settles whenever the RSC payload lands, so the naive version
 * cleared its pending state the moment verification returned and left the
 * page on stale data with no indicator until the new data quietly replaced
 * it. That is what made a bought package "appear all of a sudden".
 *
 * Driving the refetch through a transition is what makes the tail
 * observable: `isSettling` stays true until the payload is applied.
 *
 * The `sawSettling` ref matters. Clearing the phase whenever `isSettling`
 * is false would close the overlay in the very first render after `settle`
 * — the state update and the transition are batched, but nothing
 * guarantees the effect sees them in that order. Latching on "it was
 * running, and now it is not" is order-independent.
 */
export function usePaymentSettlement(onSettled?: () => void) {
  const [pending, setPending] = useState(false);
  const [phase, setPhase] = useState<SettlementPhase>(null);
  const [isSettling, startSettling] = useTransition();

  const capturedRef = useRef(false);
  const sawSettlingRef = useRef(false);
  const notifyRef = useRef(false);

  useEffect(() => {
    if (isSettling) {
      sawSettlingRef.current = true;
      return;
    }
    if (!sawSettlingRef.current) return;
    sawSettlingRef.current = false;
    setPhase(null);
    setPending(false);
    if (notifyRef.current) {
      notifyRef.current = false;
      onSettled?.();
    }
  }, [isSettling, onSettled]);

  return {
    pending,
    phase,
    setPending,

    /** A fresh checkout attempt: nothing captured yet. */
    startAttempt() {
      capturedRef.current = false;
      setPending(true);
    },

    /** Razorpay handed back a captured payment — block the screen. */
    startVerifying() {
      capturedRef.current = true;
      setPending(true);
      setPhase("verifying");
    },

    /**
     * True once a payment has been captured in this attempt. Razorpay
     * closes its own modal on success and calls `handler`, so a following
     * `ondismiss` must not be allowed to report "nothing was charged" over
     * money that has actually moved.
     */
    wasCaptured() {
      return capturedRef.current;
    },

    /** Failed or unconfirmable: lower the overlay so the error can be read
     * and acted on. A spinner is the wrong answer to a question. */
    abandon() {
      setPhase(null);
      setPending(false);
    },

    /**
     * Succeeded: hold the overlay across the refetch or navigation, so the
     * page changes while the user is being told it is changing.
     *
     * `notify` defers the caller's `onSettled` (a sheet closing itself)
     * until after the refresh lands — closing it earlier unmounts the
     * component and takes the overlay down with it.
     */
    settle(run: () => void, options?: { notify?: boolean }) {
      notifyRef.current = options?.notify ?? false;
      setPhase("settling");
      startSettling(run);
    },
  };
}
