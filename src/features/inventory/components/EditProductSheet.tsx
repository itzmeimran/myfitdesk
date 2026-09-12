"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { EditIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { EditProductForm } from "./EditProductForm";
import type { ProductRow } from "../queries";

export function EditProductSheet({
  product,
  imageUrl,
  className = "flex min-h-[38px] items-center gap-1.5 border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-ink hover:text-ink active:scale-[0.97]",
}: {
  product: ProductRow;
  imageUrl: string | null;
  className?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className}
      >
        <EditIcon size={ICON_SIZE.button} aria-hidden />
        Edit
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Edit product" title={product.name}>
        <EditProductForm product={product} imageUrl={imageUrl} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
