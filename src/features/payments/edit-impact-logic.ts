/**
 * What a payment correction does to the membership period it paid for, worded
 * for the Edit form. Pure on purpose (no formatting library, no clock): the
 * form passes in a money formatter, so this can be walked in a plain Node test.
 *
 * Nothing here decides anything. The server (`edit_recorded_payment`) still
 * refuses an amount that takes the membership above its price, and
 * `changeTermDatesCore` still validates the dates; these notes only tell the
 * person making the correction, before they save, what will follow from it.
 */

export type Note = { tone: "info" | "warn"; text: string };

export type PeriodBalance = {
  paidMinor: number;
  dueMinor: number;
  /** How far above the membership's price the corrected total would be. */
  overMinor: number;
};

/** The period's balance if this payment were `amountMinor`. */
export function periodBalance(input: { agreedPriceMinor: number; otherPaidMinor: number; amountMinor: number }): PeriodBalance {
  const paidMinor = input.otherPaidMinor + input.amountMinor;
  return {
    paidMinor,
    dueMinor: Math.max(0, input.agreedPriceMinor - paidMinor),
    overMinor: Math.max(0, paidMinor - input.agreedPriceMinor),
  };
}

/** Parses the amount box. null for anything that isn't a positive amount. */
export function parseAmountMinor(raw: string): number | null {
  const cleaned = raw.replace(/,/g, "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const minor = Math.round(Number(cleaned) * 100);
  return Number.isFinite(minor) && minor > 0 ? minor : null;
}

export type PeriodDatesCheck = { error: string | null; days: number | null };

/** Whole days from `from` to `to`, inclusive of both ends, for ISO dates. */
function inclusiveDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000) + 1;
}

/** Mirrors the server's date rules so the form can say so before saving. */
export function checkPeriodDates(startDate: string, endDate: string, limits: { min: number; max: number }): PeriodDatesCheck {
  if (!startDate || !endDate) return { error: "Pick both a start and an end date.", days: null };
  if (endDate < startDate) return { error: "The end date can't be before the start date.", days: null };
  const days = inclusiveDays(startDate, endDate);
  if (days < limits.min || days > limits.max) {
    return { error: `A membership period can run for ${limits.min} to ${limits.max} days.`, days };
  }
  return { error: null, days };
}

export function editEffectNotes(input: {
  term: { planName: string; agreedPriceMinor: number; startDate: string; endDate: string } | null;
  otherPaidMinor: number;
  currentAmountMinor: number;
  /** null while the amount box doesn't hold a usable amount. */
  newAmountMinor: number | null;
  paidDateChanged: boolean;
  formatMoney: (minor: number) => string;
  formatDate: (iso: string) => string;
}): Note[] {
  const { term, formatMoney, formatDate } = input;
  if (!term) return [];
  const notes: Note[] = [];

  if (input.newAmountMinor !== null) {
    const after = periodBalance({
      agreedPriceMinor: term.agreedPriceMinor,
      otherPaidMinor: input.otherPaidMinor,
      amountMinor: input.newAmountMinor,
    });
    if (after.overMinor > 0) {
      notes.push({
        tone: "warn",
        text: `That is ${formatMoney(after.overMinor)} more than ${term.planName} costs (${formatMoney(term.agreedPriceMinor)}). A correction can't take a membership above its price.`,
      });
    } else if (input.newAmountMinor < input.currentAmountMinor && after.dueMinor > 0) {
      notes.push({
        tone: "warn",
        text: `Lowering this payment leaves ${formatMoney(after.dueMinor)} due on ${term.planName}. The membership keeps running (${formatDate(term.startDate)} – ${formatDate(term.endDate)}); it is not shortened or cancelled.`,
      });
    } else if (after.dueMinor > 0) {
      notes.push({ tone: "info", text: `After this correction ${formatMoney(after.dueMinor)} is still due on ${term.planName}.` });
    } else {
      notes.push({ tone: "info", text: `After this correction ${term.planName} is paid in full.` });
    }
  }

  if (input.paidDateChanged) {
    notes.push({
      tone: "info",
      text: `Changing the payment date doesn't move the membership period, which still runs ${formatDate(term.startDate)} – ${formatDate(term.endDate)}. Use "Change membership period" to move it.`,
    });
  }
  return notes;
}
