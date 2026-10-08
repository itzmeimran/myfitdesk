"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { SaleIcon } from "@/core/ui/icons";
import { Button, type ButtonStyleProps } from "@/components/Button";
import { SaleForm } from "./SaleForm";
import type { ProductRow } from "../queries";

export function SaleSheet({
  product,
  variant = "secondary",
  size,
  fullWidth,
  className,
}: ButtonStyleProps & { product: ProductRow }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant={variant} size={size} fullWidth={fullWidth} className={className} icon={SaleIcon} disabled={product.status !== "active" || product.sellable_stock <= 0} onClick={() => setOpen(true)}>
        Sell
      </Button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Stock out" title="Record a sale">
        <SaleForm product={product} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
