"use client";

import { Button } from "@/components/Button";
import { useActionState, useEffect, useRef } from "react";
import { updateProduct, type ProductFormState } from "../actions";
import { ProductFieldset } from "./ProductFieldset";
import { SaveIcon } from "@/core/ui/icons";
import type { ProductRow } from "../queries";

const initialState: ProductFormState = { error: null };

export function EditProductForm({
  product,
  imageUrl,
  onSuccess,
}: {
  product: ProductRow;
  imageUrl: string | null;
  onSuccess?: () => void;
}) {
  const [state, formAction, pending] = useActionState(updateProduct, initialState);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="productId" value={product.id} />
      <ProductFieldset
        defaults={{
          name: product.name,
          category: product.category,
          sku: product.sku ?? "",
          description: product.description ?? "",
          supplier: product.supplier ?? "",
          purchasePriceRupees: (product.purchase_price_minor / 100).toFixed(2),
          sellingPriceRupees: (product.selling_price_minor / 100).toFixed(2),
          gstEnabled: product.gst_enabled,
          gstPercent: product.gst_percent !== null ? String(product.gst_percent) : "",
          lowStockThreshold: product.low_stock_threshold,
          expiryDate: product.expiry_date ?? "",
        }}
        imageUrl={imageUrl}
      />

      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <Button type="submit" variant="primary" fullWidth icon={SaveIcon} pending={pending} pendingLabel="Saving…">Save changes</Button>
    </form>
  );
}
