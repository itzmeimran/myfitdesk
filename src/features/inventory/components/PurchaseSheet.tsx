"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { PurchaseIcon } from "@/core/ui/icons";
import { Button, type ButtonStyleProps } from "@/components/Button";
import { PurchaseForm } from "./PurchaseForm";
import type { ProductRow } from "../queries";

export function PurchaseSheet({
  product,
  variant = "secondary",
  size,
  fullWidth,
  className,
}: ButtonStyleProps & { product: ProductRow }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant={variant} size={size} fullWidth={fullWidth} className={className} icon={PurchaseIcon} onClick={() => setOpen(true)}>
        Receive stock
      </Button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Stock in" title="Record a purchase">
        <PurchaseForm product={product} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
