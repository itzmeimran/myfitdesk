"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { PurchaseIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { PurchaseForm } from "./PurchaseForm";
import type { ProductRow } from "../queries";

const DEFAULT_TRIGGER =
  "flex min-h-[46px] flex-1 items-center justify-center gap-2 border-[1.5px] border-line bg-transparent text-[12px] font-bold text-ink hover:border-ink";

export function PurchaseSheet({ product, className }: { product: ProductRow; className?: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className ?? DEFAULT_TRIGGER}
      >
        <PurchaseIcon size={ICON_SIZE.button} aria-hidden />
        Purchase
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Stock in" title="Record a purchase">
        <PurchaseForm product={product} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
