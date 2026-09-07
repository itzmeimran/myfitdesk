/**
 * What a payment is for.
 *
 * Its own module rather than an export from `actions.ts`, because a
 * `"use server"` file may only export async functions — a plain const there
 * breaks the build. Shared by the server action, its zod schema and the
 * form, so the three cannot disagree about what a valid target is.
 */
export const PAYMENT_TARGETS = ["current", "renew", "none"] as const;
export type PaymentTarget = (typeof PAYMENT_TARGETS)[number];

/** Where a renewal term is placed. `chain` never destroys days already paid
 * for; `now` deliberately starts today and cancels what it overlaps. */
export const RENEWAL_MODES = ["chain", "now"] as const;
export type RenewalModeValue = (typeof RENEWAL_MODES)[number];
