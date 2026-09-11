"use client";

import { useId, useState } from "react";
import { SUGGESTED_EXPENSE_CATEGORIES } from "../categories";

const fieldClass = "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";

export function ExpenseFieldset({
  defaults,
}: {
  defaults?: {
    category: string;
    amountRupees: string;
    gstEnabled: boolean;
    gstPercent: string;
    expenseDate: string;
    vendor: string;
    paymentMethod: string;
    description: string;
    notes: string;
  };
}) {
  const [category, setCategory] = useState(defaults?.category ?? "");
  const [gstEnabled, setGstEnabled] = useState(defaults?.gstEnabled ?? false);
  const categoryListId = useId();

  return (
    <>
      <input
        name="category"
        list={categoryListId}
        placeholder="Category *"
        value={category}
        onChange={(e) => setCategory(e.target.value)}
        required
        className={fieldClass}
      />
      <datalist id={categoryListId}>
        {SUGGESTED_EXPENSE_CATEGORIES.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      {category.trim().toLowerCase() === "inventory purchase" ? (
        <p className="text-[10.5px] text-mute">
          Real product purchases are already counted in Cost of Goods Sold from the Inventory module — only use
          this category for something the Inventory screen doesn&apos;t cover.
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-2.5">
        <input name="amountRupees" placeholder="Amount (₹) *" defaultValue={defaults?.amountRupees} required className={fieldClass} />
        <input name="expenseDate" type="date" defaultValue={defaults?.expenseDate} required className={`${fieldClass} normal-case`} />
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <input name="vendor" placeholder="Vendor / payee (optional)" defaultValue={defaults?.vendor} className={fieldClass} />
        <select name="paymentMethod" defaultValue={defaults?.paymentMethod ?? ""} className={fieldClass}>
          <option value="">Payment method (optional)</option>
          <option value="cash">Cash</option>
          <option value="upi">UPI</option>
          <option value="card">Card</option>
          <option value="bank_transfer">Bank transfer</option>
          <option value="cheque">Cheque</option>
        </select>
      </div>

      <input name="description" placeholder="Description (optional)" defaultValue={defaults?.description} className={fieldClass} />
      <textarea name="notes" placeholder="Notes (optional)" defaultValue={defaults?.notes} rows={2} className={`${fieldClass} resize-none`} />

      <label className="flex items-center gap-2.5 border-[1.5px] border-line px-3 py-2.5 text-[12.5px] font-bold">
        <input
          type="checkbox"
          name="gstEnabled"
          defaultChecked={gstEnabled}
          onChange={(e) => setGstEnabled(e.target.checked)}
          className="h-4 w-4"
        />
        This expense includes GST
      </label>
      {gstEnabled ? (
        <input
          name="gstPercent"
          type="number"
          step="0.01"
          min="0"
          max="100"
          placeholder="GST % (e.g. 18)"
          defaultValue={defaults?.gstPercent}
          className={fieldClass}
        />
      ) : null}
    </>
  );
}
