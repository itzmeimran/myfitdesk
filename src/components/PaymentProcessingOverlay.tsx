"use client";

import { SpinnerIcon } from "@/core/ui/icons";

/**
 * The blocking "money has moved, don't touch anything" screen.
 *
 * Razorpay's modal closes the instant a payment is captured, but the work
 * is not done at that point: the server still has to verify the signature,
 * re-read the payment from Razorpay, allocate an invoice number and extend
 * the subscription — and then the page has to re-fetch and re-render before
 * any of that is visible. Without this, those seconds looked like nothing
 * was happening and the new package appeared out of nowhere.
 *
 * Deliberately blocking rather than an inline note under one card. The
 * modal has just closed, so the eye is at the centre of the screen, not on
 * the button that opened it; and a second click, a navigation or a closed
 * tab during this window is exactly what should be prevented while a real
 * payment settles.
 *
 * Fully opaque, not a translucent scrim: the stale page underneath is
 * the exact thing being complained about — showing the old package
 * dimly behind a spinner while it is replaced is the same confusion in
 * lighter ink. Covering it means the change is never witnessed
 * half-done.
 *
 * Errors are NOT shown here — a failure dismisses the overlay and surfaces
 * inline at the button, where it can be read and retried in context.
 */
export function PaymentProcessingOverlay({
  open,
  title,
  detail,
}: {
  open: boolean;
  title: string;
  detail: string;
}) {
  if (!open) return null;

  return (
    <div
      // `alertdialog` + aria-busy is what tells a screen reader this is a
      // blocking, in-progress state rather than decoration it can skip.
      role="alertdialog"
      aria-busy="true"
      aria-live="assertive"
      aria-label={title}
      className="fade-in fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 bg-ink px-6 text-center"
    >
      <SpinnerIcon size={30} className="animate-spin text-paper" aria-hidden />
      <span className="font-display text-[19px] tracking-[-0.025em] text-paper">{title}</span>
      <p className="max-w-[280px] text-[12.5px] leading-relaxed text-paper/75">{detail}</p>
    </div>
  );
}
