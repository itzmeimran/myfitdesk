import { z } from "zod";

/**
 * Shared length and range bounds for every form this app accepts.
 *
 * Audit finding M-3: almost nothing was bounded. `z.string().trim().min(1)`
 * accepts a megabyte of text, and `z.coerce.number().int().positive()`
 * accepts 2,000,000,000 days. That is not only a storage and rendering
 * problem — an unbounded plan name goes onto a membership's
 * `plan_name_snapshot`, then onto a receipt PDF and a receipt email, so a
 * pasted document breaks a member-facing document rather than being
 * rejected at the form. Postgres `text` columns impose no limit of their
 * own, so the validation layer is the only place this can be caught.
 *
 * The numbers are deliberately generous — this is a guard against absurd
 * input, not a product rule. Anything a real gym would type passes. Where a
 * rule *is* a product decision (a price can't be negative; a term can't be
 * zero days), it already lives with the feature that owns it and is not
 * restated here.
 *
 * Every message reads as something an owner can act on, in the same voice
 * as the rest of the app's validation.
 */

export const MAX = {
  /** A person's given or family name. */
  name: 80,
  /** A username for an owner-provisioned staff login. */
  username: 32,
  /** RFC 5321 caps an address at 254 characters. */
  email: 254,
  /** E.164 allows at most 15 digits; this leaves room for the +, spaces and
   * separators a person might type before normalization. */
  phone: 24,
  /** A plan, branch, gym or organization name — anything that ends up as a
   * heading or on a receipt. */
  label: 120,
  /** A gym's tagline under its name on receipts (organizations.tagline,
   * migration 0112 enforces the same cap). */
  tagline: 120,
  /** A single line of free text: an address line, a payment reference, a
   * city. */
  line: 200,
  /** A sentence or two: a price-override reason, a cancellation note. */
  note: 500,
  /** A postal code, in any country's format. */
  postalCode: 16,
  /** Where bcrypt truncates, so a longer password is not a stronger one. */
  password: 72,
  /** Rupees typed into a price or amount field, as a string before it is
   * converted to minor units. Long enough for "1,00,00,000.00". */
  moneyInput: 20,
} as const;

export const RANGE = {
  /** A membership term. One day up to ten years — a lifetime membership is
   * not a concept in this schema, and anything beyond this is a typo. */
  durationDays: { min: 1, max: 3650 },
  /** Any amount of money, in minor units. ₹10,00,000 — comfortably above
   * any real annual membership and below the point where a mistyped figure
   * looks plausible. */
  amountMinor: { min: 0, max: 100_000_000 },
  /** Days a gym lets a membership run past its end date before treating it
   * as expired. */
  gracePeriodDays: { min: 0, max: 90 },
  /** A stock quantity — a purchase, a sale, an adjustment. Comfortably above
   * any real single transaction and below the point where a mistyped figure
   * (an extra zero) looks plausible. */
  quantity: { min: 1, max: 100_000 },
  /** A GST/tax percentage. */
  gstPercent: { min: 0, max: 100 },
} as const;

/** A person's name. */
export function nameField(message: string) {
  return z.string().trim().min(1, message).max(MAX.name, `Keep this under ${MAX.name} characters.`);
}

/** A short label shown as a heading or printed on a document. */
export function labelField(message: string) {
  return z.string().trim().min(1, message).max(MAX.label, `Keep this under ${MAX.label} characters.`);
}

/** One line of free text, optional. */
export function lineField(max: number = MAX.line) {
  return z.string().trim().max(max, `Keep this under ${max} characters.`);
}

/** An email address. */
export function emailField(message = "Enter a valid email.") {
  return z.string().trim().max(MAX.email, "That email address is too long.").email(message);
}

/** A phone number as typed, before `toE164` normalizes it. */
export function phoneField(message: string) {
  return z.string().trim().min(1, message).max(MAX.phone, "That doesn't look like a mobile number.");
}

/** A rupee amount as typed. The string is converted and range-checked by
 * the caller (`toMinorUnits`, then RANGE.amountMinor); this only stops an
 * absurdly long input reaching that conversion. */
export function moneyInputField(message: string) {
  return z.string().trim().min(1, message).max(MAX.moneyInput, "That doesn't look like an amount.");
}

/** A password being set or entered.
 *
 * Capped at 72 bytes because that is where bcrypt — which Supabase Auth
 * (GoTrue) uses — truncates anyway, so anything beyond it is silently
 * ignored rather than being extra security. An uncapped password field is
 * also the cheapest denial-of-service in any auth system: hashing is
 * deliberately slow, and the cost rises with the input.
 */
export function passwordField(minMessage: string, min = 8) {
  return z
    .string()
    .min(min, minMessage)
    .max(MAX.password, `A password can be at most ${MAX.password} characters.`);
}

/** A membership duration in days. */
export function durationDaysField(message: string) {
  return z.coerce
    .number()
    .int(message)
    .min(RANGE.durationDays.min, message)
    .max(RANGE.durationDays.max, `A membership can run for at most ${RANGE.durationDays.max} days.`);
}

/** A stock quantity — purchase, sale, or adjustment magnitude. */
export function quantityField(message: string) {
  return z.coerce
    .number()
    .int(message)
    .min(RANGE.quantity.min, message)
    .max(RANGE.quantity.max, `Enter a quantity of at most ${RANGE.quantity.max.toLocaleString("en-IN")}.`);
}

/** A GST/tax percentage, 0–100. Optional at the schema level — callers that
 * need it mandatory add `.min(...)` themselves. */
export function gstPercentField() {
  return z.coerce
    .number()
    .min(RANGE.gstPercent.min, "GST percent can't be negative.")
    .max(RANGE.gstPercent.max, "GST percent can't exceed 100.");
}

/** True when a converted minor-unit amount is inside the accepted range.
 * Kept as a predicate rather than a schema because every call site converts
 * from a rupee string first and wants to phrase its own message. */
export function isAcceptableAmountMinor(minor: number): boolean {
  return Number.isSafeInteger(minor) && minor >= RANGE.amountMinor.min && minor <= RANGE.amountMinor.max;
}

/** The message every call site uses when `isAcceptableAmountMinor` fails,
 * so a member and an owner are told the same thing. */
export const AMOUNT_OUT_OF_RANGE = `Enter an amount between 0 and ${(
  RANGE.amountMinor.max / 100
).toLocaleString("en-IN")}.`;
