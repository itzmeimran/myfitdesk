/** Money is stored as integer minor units (e.g. paise). These helpers convert
 * to/from the major-unit strings staff actually type and read. INR-only for
 * now — exponent isn't read from a `currencies` table in this trimmed schema. */

const EXPONENT = 2;

/** Parses a rupee amount typed by a user (e.g. "1,500.50") into minor units.
 * Returns null if the input isn't a valid non-negative amount. */
export function toMinorUnits(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return null;
  }
  const [whole, fraction = ""] = cleaned.split(".");
  const paddedFraction = fraction.padEnd(EXPONENT, "0");
  const minor = Number(whole) * 10 ** EXPONENT + Number(paddedFraction);
  return Number.isSafeInteger(minor) ? minor : null;
}

export function formatMinor(minor: number, currency = "INR"): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: EXPONENT,
  }).format(minor / 10 ** EXPONENT);
}
