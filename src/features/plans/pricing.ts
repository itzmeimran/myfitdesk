import { formatMinorTrimmed } from "@/core/money/format";

/**
 * Pure presentation maths for a plan's price. No "server-only" and no
 * "use client": the Plans cards (client) and the create/edit form (client)
 * both read it, so the two can never disagree about what a plan "works out
 * to per month".
 */

/** The duration shortcuts the plan form offers, in days. */
export const DURATION_PRESETS = [
  { days: 30, label: "1 mo" },
  { days: 90, label: "3 mo" },
  { days: 180, label: "6 mo" },
  { days: 365, label: "1 yr" },
] as const;

/** What a plan costs per 30 days, rounded to a whole currency unit — a
 * comparison figure, never a charge. */
export function perMonthMinor(priceMinor: number, durationDays: number): number {
  if (durationDays <= 0) return priceMinor;
  return Math.round((priceMinor * 30) / durationDays / 100) * 100;
}

/**
 * The quiet line under a plan's price.
 *
 * - exactly one month: "Billed monthly" (a "per month" figure would just
 *   repeat the price above it)
 * - shorter than a month: "Single payment" (a per-month figure would be
 *   *higher* than the price, which reads as a typo)
 * - longer: the per-month equivalent, so a 6-month and a 1-month plan can be
 *   compared at a glance
 */
export function perMonthLabel(priceMinor: number, durationDays: number, currency = "INR"): string {
  if (durationDays === 30) return "Billed monthly";
  if (durationDays < 30) return "Single payment";
  return `${formatMinorTrimmed(perMonthMinor(priceMinor, durationDays), currency)} / month`;
}

/** GST on top of a plan's price — the same rule the payment form applies
 * (`membershipPrice + round(price × percent / 100)`), so the figure a plan
 * previews is the figure a member is actually asked for. */
export function gstAmountMinor(priceMinor: number, gstPercent: number | null): number {
  if (gstPercent === null || gstPercent <= 0) return 0;
  return Math.round((priceMinor * gstPercent) / 100);
}

/** The payable amount shown on cards; stored list prices remain before GST. */
export function planTotalMinor(priceMinor: number, gstEnabled: boolean, gstPercent: number | null, gstDefaultPercent: number | null): number {
  return priceMinor + (gstEnabled ? gstAmountMinor(priceMinor, gstPercent ?? gstDefaultPercent) : 0);
}

/** The big outlined numeral behind a plan card: its length in months, or in
 * days when it is under four weeks. */
export function termGhost(days: number): { value: number; unit: string } {
  if (days > 0 && days < 28) return { value: days, unit: days === 1 ? "DAY" : "DAYS" };
  const months = Math.max(1, Math.round(days / 30));
  return { value: months, unit: months === 1 ? "MONTH" : "MONTHS" };
}

export function durationLabel(days: number): string {
  return `${days} day${days === 1 ? "" : "s"}`;
}
