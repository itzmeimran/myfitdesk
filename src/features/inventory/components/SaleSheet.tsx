"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { SaleIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { SaleForm } from "./SaleForm";
import type { ProductRow } from "../queries";

export function SaleSheet({ product }: { product: ProductRow }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-[46px] flex-1 items-center justify-center gap-2 bg-hi text-[12px] font-bold text-ink hover:bg-ink hover:text-hi"
      >
        <SaleIcon size={ICON_SIZE.button} aria-hidden />
        Sell
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Stock out" title="Record a sale">
        <SaleForm product={product} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
