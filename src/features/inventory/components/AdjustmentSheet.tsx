"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { AdjustmentIcon } from "@/core/ui/icons";
import { Button, type ButtonStyleProps } from "@/components/Button";
import { AdjustmentForm } from "./AdjustmentForm";
import type { ProductRow, PurchaseRow } from "../queries";

export function AdjustmentSheet({
  product,
  batches,
  variant = "secondary",
  size,
  fullWidth,
  className,
}: ButtonStyleProps & { product: ProductRow; batches: PurchaseRow[] }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant={variant} size={size} fullWidth={fullWidth} className={className} icon={AdjustmentIcon} onClick={() => setOpen(true)}>
        Adjust
      </Button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Correction" title="Adjust stock">
        <AdjustmentForm product={product} batches={batches} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
