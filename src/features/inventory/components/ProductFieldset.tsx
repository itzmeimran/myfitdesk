"use client";
import { DatePicker } from "@/components/DatePicker";


import { useState } from "react";
import { PRODUCT_CATEGORIES } from "../categories";
import { Select } from "@/components/Select";
import { ProductImageField } from "./ProductImageField";
import { formatMinor, toMinorUnits } from "@/core/money/format";

const fieldClass =
  "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";

/** The product-form field set, shared by AddProductForm and EditProductForm
 * so the ~12 fields (Phase 2's "Product Master") aren't duplicated the way
 * Plans' 3-field form is — this is a presentational fieldset only, each
 * caller still owns its own <form action={...}> and useActionState. */
export function ProductFieldset({
  defaults,
  imageUrl,
  showExpiry = true,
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
  /** Presigned URL of the product's current photo (edit form only). */
  imageUrl?: string | null;
  /** Add Product places expiry with Opening stock so the field is not
   * duplicated; Edit keeps the backward-compatible product expiry here. */
  showExpiry?: boolean;
}) {
  const [gstEnabled, setGstEnabled] = useState(defaults?.gstEnabled ?? false);
  const [purchasePrice, setPurchasePrice] = useState(defaults?.purchasePriceRupees ?? "");
  const [sellingPrice, setSellingPrice] = useState(defaults?.sellingPriceRupees ?? "");
  const purchaseMinor = toMinorUnits(purchasePrice);
  const sellingMinor = toMinorUnits(sellingPrice);
  const profitMinor = purchaseMinor !== null && sellingMinor !== null ? sellingMinor - purchaseMinor : null;
  const margin = profitMinor !== null && sellingMinor !== null && sellingMinor > 0
    ? (profitMinor / sellingMinor) * 100
    : null;
  const labelClass = "flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute";

  return (
    <>
      <ProductImageField existingUrl={imageUrl} />
      <label className={labelClass}>
        Product name *
        <input name="name" placeholder="e.g. Whey Protein" defaultValue={defaults?.name} required className={`${fieldClass} normal-case tracking-normal`} />
      </label>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <label className={labelClass}>
          Category *
          <Select
            name="category"
            options={PRODUCT_CATEGORIES}
            defaultValue={defaults?.category ?? ""}
            placeholder="Choose a category"
            aria-label="Category"
            required
            requiredMessage="Choose a category."
          />
        </label>
        <label className={labelClass}>
          SKU
          <input name="sku" placeholder="Optional, e.g. WHEY-1KG" defaultValue={defaults?.sku} className={`${fieldClass} normal-case tracking-normal`} />
        </label>
      </div>
      <label className={labelClass}>
        Supplier / Vendor
        <input name="supplier" placeholder="Optional supplier name" defaultValue={defaults?.supplier} className={`${fieldClass} normal-case tracking-normal`} />
      </label>
      <label className={labelClass}>
        Description
        <textarea name="description" placeholder="Optional product details" defaultValue={defaults?.description} rows={2} className={`${fieldClass} resize-none normal-case tracking-normal`} />
      </label>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <label className={labelClass}>
          Purchase price *
          <span className="flex border-[1.5px] border-line bg-paper focus-within:border-ink">
            <span className="flex items-center border-r border-line px-3 text-[13px] text-mute">₹</span>
            <input name="purchasePriceRupees" inputMode="decimal" placeholder="2200.00" defaultValue={defaults?.purchasePriceRupees} onChange={(e) => setPurchasePrice(e.target.value)} required className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-[13px] normal-case tracking-normal outline-none" />
          </span>
        </label>
        <label className={labelClass}>
          Selling price *
          <span className="flex border-[1.5px] border-line bg-paper focus-within:border-ink">
            <span className="flex items-center border-r border-line px-3 text-[13px] text-mute">₹</span>
            <input name="sellingPriceRupees" inputMode="decimal" placeholder="2600.00" defaultValue={defaults?.sellingPriceRupees} onChange={(e) => setSellingPrice(e.target.value)} required className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-[13px] normal-case tracking-normal outline-none" />
          </span>
        </label>
      </div>
      {profitMinor !== null ? (
        <div className={`flex flex-wrap items-center justify-between gap-2 border-[1.5px] px-3 py-2 text-[11.5px] ${profitMinor < 0 ? "border-accent bg-accent/8 text-accent" : "border-line bg-sand/40 text-mute"}`}>
          {profitMinor < 0 ? (
            <span className="font-medium">You&apos;re selling below cost by {formatMinor(Math.abs(profitMinor))} per unit.</span>
          ) : (
            <><span>Profit per unit <strong className="text-ink">{formatMinor(profitMinor)}</strong></span><span>Margin <strong className="text-ink">{margin?.toFixed(2) ?? "0.00"}%</strong></span></>
          )}
        </div>
      ) : null}
      <div className={`grid grid-cols-1 gap-2.5 ${showExpiry ? "sm:grid-cols-2" : ""}`}>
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
        {showExpiry ? <label className={labelClass}>Expiry date<DatePicker name="expiryDate"
defaultValue={defaults?.expiryDate}
ariaLabel={"expiryDate"}
size="field" /></label> : null}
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
        <label className={labelClass}>
          GST percentage
          <input name="gstPercent" type="number" inputMode="decimal" step="0.01" min="0" max="100" placeholder="e.g. 18" defaultValue={defaults?.gstPercent} className={`${fieldClass} normal-case tracking-normal`} />
          <span className="normal-case font-normal tracking-normal">Selling price is GST exclusive; GST is added at sale.</span>
        </label>
      ) : null}
    </>
  );
}
