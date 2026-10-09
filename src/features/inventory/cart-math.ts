import { toMinorUnits } from "@/core/money/format";

/** What a cart line holds while it is being edited: strings, exactly as typed. */
export type CartLineInput = {
  quantity: string;
  unitPrice: string;
  discountMode: "amount" | "percent";
  discountValue: string;
  gstPercent: string;
};

export type PricedCartLine = {
  /** Why this line cannot be sold yet, or null when it can. */
  error: string | null;
  grossMinor: number;
  discountMinor: number;
  baseMinor: number;
  gstMinor: number;
  totalMinor: number;
  /** Cost of the goods at the product's current average cost — for the
   * running margin only; the database snapshots the real figure at sale time. */
  costMinor: number;
};

const EMPTY: Omit<PricedCartLine, "error"> = { grossMinor: 0, discountMinor: 0, baseMinor: 0, gstMinor: 0, totalMinor: 0, costMinor: 0 };

/**
 * Prices one line the way the server will: GST is charged on the amount after
 * discount and rounded to the nearest paisa. Bad input yields an `error` and
 * zeroed figures rather than a NaN that would leak into a total.
 */
export function priceCartLine(input: CartLineInput, availableUnits: number, averageCostMinor: number): PricedCartLine {
  const quantity = Number(input.quantity);
  if (!Number.isInteger(quantity) || quantity < 1) return { ...EMPTY, error: "Enter a quantity of 1 or more." };
  if (quantity > availableUnits) {
    return { ...EMPTY, error: `Only ${availableUnits} sellable unit${availableUnits === 1 ? "" : "s"} available.` };
  }
  const unitMinor = toMinorUnits(input.unitPrice);
  if (unitMinor === null || unitMinor < 0) return { ...EMPTY, error: "Enter a valid selling price." };

  const grossMinor = quantity * unitMinor;
  let discountMinor = 0;
  if (input.discountValue.trim()) {
    if (input.discountMode === "percent") {
      const percent = Number(input.discountValue);
      if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
        return { ...EMPTY, grossMinor, error: "Discount must be between 0% and 100%." };
      }
      discountMinor = Math.round((grossMinor * percent) / 100);
    } else {
      const amount = toMinorUnits(input.discountValue);
      if (amount === null || amount < 0) return { ...EMPTY, grossMinor, error: "Enter a valid discount." };
      discountMinor = amount;
    }
  }
  if (discountMinor > grossMinor) return { ...EMPTY, grossMinor, error: "Discount can't be more than the line amount." };

  const gstRate = input.gstPercent.trim() ? Number(input.gstPercent) : 0;
  if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 100) {
    return { ...EMPTY, grossMinor, discountMinor, error: "GST must be between 0% and 100%." };
  }
  const baseMinor = grossMinor - discountMinor;
  const gstMinor = Math.round((baseMinor * gstRate) / 100);
  return {
    error: null,
    grossMinor,
    discountMinor,
    baseMinor,
    gstMinor,
    totalMinor: baseMinor + gstMinor,
    costMinor: quantity * averageCostMinor,
  };
}

export type CartSummary = {
  subtotalMinor: number;
  discountMinor: number;
  gstMinor: number;
  totalMinor: number;
  /** Revenue after discount, before GST, minus cost — what the sale earns. */
  profitMinor: number;
  /** True only when there is at least one line and every line is sellable. */
  valid: boolean;
};

export function summarizeCart(lines: PricedCartLine[]): CartSummary {
  const sum = (pick: (line: PricedCartLine) => number) => lines.reduce((total, line) => total + pick(line), 0);
  return {
    subtotalMinor: sum((line) => line.grossMinor),
    discountMinor: sum((line) => line.discountMinor),
    gstMinor: sum((line) => line.gstMinor),
    totalMinor: sum((line) => line.totalMinor),
    profitMinor: sum((line) => line.baseMinor - line.costMinor),
    valid: lines.length > 0 && lines.every((line) => line.error === null),
  };
}
