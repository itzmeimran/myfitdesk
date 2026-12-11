import type { SessionContext } from "@/core/auth/get-session-context";

/**
 * The read-only gate for a gym whose SaaS package has lapsed.
 *
 * What is blocked: creating and changing gym data — members, memberships,
 * plans, branches, staff. What is deliberately NOT blocked:
 *
 *   - reading anything. The gym keeps full sight of its own records; a
 *     lapsed package must never look like data loss.
 *   - resolving money already in flight (confirming or rejecting a pending
 *     payment, refunding). Stranding a member's payment because the gym
 *     owes MyFitDesk would make a billing problem into the member's problem.
 *   - Settings, and everything under /dashboard/billing — locking an owner
 *     out of the screen where they renew would be self-defeating.
 *
 * Enforcement is in the server actions, not the UI. Hiding a button stops
 * an honest click; it does nothing about a replayed request, which is why
 * every gated action calls one of these two helpers itself.
 */

const READ_ONLY_MESSAGE =
  "Your MyFitDesk package has expired, so the dashboard is read-only. Renew it under Settings → Billing to start adding and changing records again.";

/** For actions that report failure by returning `{ error }` — the shape
 * most forms in this app use. Returns null when the write may proceed. */
export function billingWriteError(ctx: SessionContext): string | null {
  if (ctx.operationReadOnly) return "This gym is temporarily read-only.";
  return ctx.billing.canWrite ? null : READ_ONLY_MESSAGE;
}

/** For void actions bound straight to a `<form action>`, which signal
 * failure by throwing. */
export function assertBillingWriteAccess(ctx: SessionContext): void {
  const error = billingWriteError(ctx);
  if (error) throw new Error(error);
}
