"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { EditIcon } from "@/core/ui/icons";
import { Button, type ButtonStyleProps } from "@/components/Button";
import { EditProductForm } from "./EditProductForm";
import type { ProductRow } from "../queries";

export function EditProductSheet({
  product,
  imageUrl,
  variant = "secondary",
  size,
  fullWidth,
  className,
}: ButtonStyleProps & {
  product: ProductRow;
  imageUrl: string | null;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant={variant} size={size} fullWidth={fullWidth} className={className} icon={EditIcon} onClick={() => setOpen(true)}>
        Edit
      </Button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Edit product" title={product.name}>
        <EditProductForm product={product} imageUrl={imageUrl} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
