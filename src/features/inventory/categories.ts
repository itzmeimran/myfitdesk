/** Suggestions only — `category` is a free-text column, not a lookup table
 * (same choice this app already made for city/state, see the P4.6 pass).
 * Typing anything else is accepted; these just prefill a <datalist>. */
export const SUGGESTED_PRODUCT_CATEGORIES = [
  "Protein Supplements",
  "Creatine",
  "Pre-workout",
  "Vitamins & Minerals",
  "Other Supplements",
  "Gym Merchandise",
  "Beverages",
  "Accessories",
  "Other",
] as const;
