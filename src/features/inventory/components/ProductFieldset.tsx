"use client";

import { useId, useState } from "react";
import { SUGGESTED_PRODUCT_CATEGORIES } from "../categories";

const fieldClass =
  "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";

/** The product-form field set, shared by AddProductForm and EditProductForm
 * so the ~11 fields (Phase 2's "Product Master") aren't duplicated the way
 * Plans' 3-field form is — this is a presentational fieldset only, each
 * caller still owns its own <form action={...}> and useActionState. */
export function ProductFieldset({
  defaults,
}: {
  defaults?: {
    name: string;
    category: string;
    sku: string;
    description: string;
    supplier: string;
    purchasePriceRupees: string;
    sellingPriceRupees: string;
    gstEnabled: boolean;
    gstPercent: string;
    lowStockThreshold: number;
    expiryDate: string;
  };
}) {
  const [gstEnabled, setGstEnabled] = useState(defaults?.gstEnabled ?? false);
  const categoryListId = useId();

  return (
    <>
      <input
        name="name"
        placeholder="Product name (e.g. Whey Protein) *"
        defaultValue={defaults?.name}
        required
        className={fieldClass}
      />
      <div className="grid grid-cols-2 gap-2.5">
        <input
          name="category"
          list={categoryListId}
          placeholder="Category"
          defaultValue={defaults?.category}
          className={fieldClass}
        />
        <datalist id={categoryListId}>
          {SUGGESTED_PRODUCT_CATEGORIES.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <input name="sku" placeholder="SKU (optional)" defaultValue={defaults?.sku} className={fieldClass} />
      </div>
      <input
        name="supplier"
        placeholder="Supplier / vendor (optional)"
        defaultValue={defaults?.supplier}
        className={fieldClass}
      />
      <textarea
        name="description"
        placeholder="Description (optional)"
        defaultValue={defaults?.description}
        rows={2}
        className={`${fieldClass} resize-none`}
      />
      <div className="grid grid-cols-2 gap-2.5">
        <input
          name="purchasePriceRupees"
          placeholder="Purchase price (₹) *"
          defaultValue={defaults?.purchasePriceRupees}
          required
          className={fieldClass}
        />
        <input
          name="sellingPriceRupees"
          placeholder="Selling price (₹) *"
          defaultValue={defaults?.sellingPriceRupees}
          required
          className={fieldClass}
        />
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
          Low-stock alert at
          <input
            name="lowStockThreshold"
            type="number"
            min="0"
            defaultValue={defaults?.lowStockThreshold ?? 5}
            className={`${fieldClass} normal-case tracking-normal`}
          />
        </label>
        <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
          Expiry date (optional)
          <input
            name="expiryDate"
            type="date"
            defaultValue={defaults?.expiryDate}
            className={`${fieldClass} normal-case tracking-normal`}
          />
        </label>
      </div>
      <label className="flex items-center gap-2.5 border-[1.5px] border-line px-3 py-2.5 text-[12.5px] font-bold">
        <input
          type="checkbox"
          name="gstEnabled"
          defaultChecked={gstEnabled}
          onChange={(e) => setGstEnabled(e.target.checked)}
          className="h-4 w-4"
        />
        Apply GST to this product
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
