import type { SessionContext } from "@/core/auth/get-session-context";

export type Role = SessionContext["role"];

/**
 * Who may see money.
 *
 * P0.2: financial *reporting* — revenue, collection totals, month-to-date,
 * per-branch takings, outstanding dues — is owner-only. Staff still record
 * and confirm individual payments (that is their job, and the RLS policies
 * in migration 0005 already allow it); what they must not receive is the
 * aggregate view of the gym's income. Trainers get no payment data at all.
 *
 * These helpers are the *frontend* half of the rule. The half that actually
 * enforces it is RLS — see migration 0025, which narrows `payments_select`
 * so a staff or trainer session cannot read another member's payment rows
 * even by calling PostgREST directly with their own token. Never rely on
 * this module alone to keep a number secret.
 */
export function canSeeFinancialReports(role: Role): boolean {
  return role === "owner";
}

/** Individual payment records: recording one, confirming it, seeing a
 * member's own payment history. Owner and staff; never a trainer. */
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
