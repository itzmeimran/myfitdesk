import { formatMinor } from "@/core/money/format";

/**
 * Compact money for axis ticks and tight labels — "₹24.8K", "₹1.2L".
 *
 * Indian digit grouping, matching `formatMinor`'s `en-IN` locale: a gym
 * owner reads lakhs, not hundred-thousands. Only ever used where the exact
 * figure is also reachable (tooltip, table view, summary card); a headline
 * number is always the full `formatMinor`.
 */
export function formatCompactMinor(
  minor: number,
  currency = "INR",
  { currencyDisplay = "symbol" }: { currencyDisplay?: "symbol" | "code" } = {},
): string {
  const major = minor / 100;
  const sign = major < 0 ? "-" : "";
  const abs = Math.abs(major);
  const prefix =
    currencyDisplay === "code"
      ? `${currency} `
      : formatMinor(0, currency).replace(/[\d.,\s]/g, "");

  if (abs >= 10_000_000) return `${sign}${prefix}${trim(abs / 10_000_000)}Cr`;
  if (abs >= 100_000) return `${sign}${prefix}${trim(abs / 100_000)}L`;
  if (abs >= 1_000) return `${sign}${prefix}${trim(abs / 1_000)}K`;
  return currencyDisplay === "code" ? formatMoneyCode(minor, currency) : formatMinor(minor, currency);
}

/**
 * Money written with the ISO code instead of the symbol — "INR 2,499.00".
 *
 * The PDF needs this. jsPDF's built-in Helvetica is WinAnsi-encoded and has
 * no glyph for ₹ (U+20B9), so every amount in the generated report printed
 * as a stray superscript instead of a rupee sign. Embedding a Unicode font
 * would fix the glyph at the cost of a few hundred KB of base64 in the
 * client bundle for one character; the ISO code is unambiguous, prints
 * everywhere, and is what a shared business document tends to use anyway.
 * On screen the symbol is used as normal.
 */
export function formatMoneyCode(minor: number, currency = "INR"): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    currencyDisplay: "code",
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

function trim(value: number): string {
  const rounded = value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return String(rounded);
}

/** Signed percentage for a delta chip. `null` means "no comparable figure"
 * — never rendered as 0% or ∞. */
export function formatPercentChange(percent: number | null): string | null {
  if (percent === null || !Number.isFinite(percent)) return null;
  const rounded = Math.abs(percent) >= 10 ? Math.round(percent) : Math.round(percent * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded}%`;
}

export function formatShare(fraction: number): string {
  const percent = fraction * 100;
  if (percent > 0 && percent < 1) return "<1%";
  return `${Math.round(percent)}%`;
}
