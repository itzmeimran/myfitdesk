"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteProduct } from "../actions";
import { Button } from "@/components/Button";
import { IconButton } from "@/components/IconButton";
import { CancelIcon, DeleteIcon } from "@/core/ui/icons";

/** Permanent deletion is offered only for a zero-stock product with no
 * movements. The database repeats that check; anything historical is
 * archived from ProductDetailView instead. */
export function DeleteProductButton({
  productId,
  productName,
  listHref,
  className,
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
    return iconOnly ? (
      <IconButton icon={DeleteIcon} label={`Delete ${productName}`} variant="danger" className={className} onClick={() => setConfirming(true)} />
    ) : (
      <Button variant="danger" size="sm" icon={DeleteIcon} className={className} onClick={() => setConfirming(true)}>
        Delete
      </Button>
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
        <Button variant="primary" size="sm" icon={DeleteIcon} onClick={onDelete} pending={pending} pendingLabel="Deleting…">
          Permanently delete
        </Button>
        <Button
          variant="secondary"
          size="sm"
          icon={CancelIcon}
          onClick={() => {
            setConfirming(false);
            setError(null);
          }}
          disabled={pending}
        >
          Keep it
        </Button>
      </div>
    </div>
  );
}
