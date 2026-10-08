"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { AddIcon } from "@/core/ui/icons";
import { Button, type ButtonStyleProps } from "@/components/Button";
import { AddProductForm } from "./AddProductForm";

export function AddProductSheet({
  branchId,
  label = "Add a product",
  variant = "secondary",
  size,
  fullWidth,
  className,
}: ButtonStyleProps & {
  label?: string;
  branchId: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant={variant} size={size} fullWidth={fullWidth} className={className} icon={AddIcon} onClick={() => setOpen(true)}>
        {label}
      </Button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="New product" title="Add a product">
        <AddProductForm branchId={branchId} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
