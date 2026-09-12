/** Suggestions only — `category` is free-text, same choice as
 * inventory products' categories (see that module's own categories.ts). */
export const SUGGESTED_EXPENSE_CATEGORIES = [
  "Salaries",
  "Rent",
  "Electricity",
  "Water",
  "Internet",
  "Telephone",
  "Cleaning",
  "Maintenance & Repairs",
  "Equipment Purchase",
  "Equipment Maintenance",
  "Marketing & Advertising",
  "Software Subscriptions",
  "Bank/Payment Gateway Charges",
  "Insurance",
  "Transportation",
  "Professional/Consulting Fees",
  "Government/Licensing Fees",
  "Inventory Purchase",
  "Other",
] as const;

/** Dropdown options. `current` keeps an existing expense's category
 * selectable when it predates this list (the column stays free text, so
 * older rows may hold anything) — editing it must not silently re-file it. */
export function expenseCategoryOptions(current?: string | null): { value: string; label: string }[] {
  const options: { value: string; label: string }[] = SUGGESTED_EXPENSE_CATEGORIES.map((c) => ({ value: c, label: c }));
  const trimmed = current?.trim();
  if (trimmed && !options.some((o) => o.value === trimmed)) options.unshift({ value: trimmed, label: trimmed });
  return options;
}

export const EXPENSE_PAYMENT_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "cheque", label: "Cheque" },
] as const;

export const RECURRING_FREQUENCIES = [
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
] as const;
