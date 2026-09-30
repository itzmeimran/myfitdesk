import type { SessionContext } from "@/core/auth/get-session-context";

export type Role = SessionContext["role"];

/**
 * Who may see money.
 *
 * P0.2: financial *reporting* — revenue, collection totals, month-to-date,
 * per-branch takings and report dashboards — is owner-only. Staff may read
 * itemized receipts in their assigned branch and record payments when their
 * capability allows it, but they do not receive report/summary UI. Trainers
 * get no payment data at all.
 *
 * These helpers are the *frontend* half of the rule. The half that actually
 * enforces receipt visibility is RLS: the current `payments_select` policy
 * allows owner/staff within current org/branch scope and excludes trainers.
 * Never rely on this module alone to keep a number secret.
 */
export function canSeeFinancialReports(role: Role): boolean {
  return role === "owner";
}

/** Individual payment receipts/history in an allowed branch. Owner and
 * staff; never a trainer. Mutation capabilities are checked separately. */
export function canHandlePayments(role: Role): boolean {
  return role === "owner" || role === "staff";
}

/** Mutating permissions are explicit capabilities on the signed-in staff
 * membership. These mirror the app.can_* RLS predicates; UI checks are only
 * the friendly first gate. */
export function canRecordPayments(ctx: SessionContext): boolean {
  return ctx.paymentPermissions.canRecord;
}

export function canEditPayments(ctx: SessionContext): boolean {
  return ctx.paymentPermissions.canEdit;
}

export function canVoidPayments(ctx: SessionContext): boolean {
  return ctx.paymentPermissions.canVoid;
}

/** Confirming or rejecting a pending payment stays owner-only, matching
 * the `payments_confirm_owner` RLS policy. */
export function canConfirmPayments(role: Role): boolean {
  return role === "owner";
}

/** Writes to members and subscriptions — mirrors `app.is_owner_or_staff`. */
export function canWriteMembers(role: Role): boolean {
  return role === "owner" || role === "staff";
}
