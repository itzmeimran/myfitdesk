"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteProduct } from "../actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { DeleteIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

/** Permanent deletion is offered only for a zero-stock product with no
 * movements. The database repeats that check; anything historical is
 * archived from ProductDetailView instead. */
export function DeleteProductButton({
  productId,
  productName,
  listHref,
  className = "flex min-h-[38px] items-center gap-1.5 border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-accent hover:text-accent active:scale-[0.97]",
  iconOnly = false,
}: {
  productId: string;
  productName: string;
  listHref: string;
  className?: string;
  /** Renders the trigger as the design's square icon button (the label moves
   * to aria-label so it is still announced). */
  iconOnly?: boolean;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onDelete() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await deleteProduct(productId);
        if (result.error) {
          setError(result.error);
          return;
        }
        router.replace(listHref);
        router.refresh();
      } catch {
        setError("Couldn't delete this product. Check your connection and try again.");
      }
    });
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className={className}
        aria-label={iconOnly ? `Delete ${productName}` : undefined}
      >
        <DeleteIcon size={ICON_SIZE.button} aria-hidden />
        {iconOnly ? null : "Delete"}
      </button>
    );
  }

  return (
    <div role="alertdialog" aria-label={`Delete ${productName}`} className="flex w-full flex-col gap-2.5 border-[1.5px] border-accent bg-accent/8 p-3">
      <span className="text-[13px] font-bold">Delete {productName}?</span>
      <p className="text-[11.5px] text-mute">
        This unused product and its photo will be permanently removed. Products with stock history can only be archived.
      </p>
      {error ? <p className="text-[11.5px] font-medium text-accent">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onDelete}
          disabled={pending}
          className="flex items-center gap-1.5 bg-accent px-3 py-2 text-[10.5px] font-bold uppercase tracking-[0.08em] text-paper transition hover:bg-ink active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
        >
          <ButtonLabel icon={DeleteIcon} pending={pending}>
            {pending ? "Deleting…" : "Permanently delete"}
          </ButtonLabel>
        </button>
        <button
          type="button"
          onClick={() => {
            setConfirming(false);
            setError(null);
          }}
          disabled={pending}
          className="border-[1.5px] border-line px-3 py-2 text-[10.5px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-ink hover:text-ink disabled:opacity-60"
        >
          Keep it
        </button>
      </div>
    </div>
  );
}
