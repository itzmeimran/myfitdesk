"use client";

import { Sheet } from "@/components/Sheet";
import { Button } from "@/components/Button";
import { CancelIcon, type IconType } from "@/core/ui/icons";

/**
 * "Are you sure?" for an action that can't be quietly undone — deleting an
 * audience, cancelling a scheduled broadcast. Built on `Sheet` so it gets the
 * same backdrop, Escape-to-close and focus handling as every other modal in
 * the app. The consequence is spelled out in `children`, never just
 * "Are you sure?".
 *
 * `onConfirm` is the caller's own async work; while `pending` both buttons are
 * disabled so a double click can't fire it twice.
 */
export function ConfirmSheet({
  open,
  onClose,
  onCancel = onClose,
  eyebrow,
  title,
  children,
  confirmLabel,
  pendingLabel,
  cancelLabel = "Keep it",
  tone = "danger",
  icon,
  pending = false,
  confirmDisabled = false,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  onCancel?: () => void;
  eyebrow: string;
  title: string;
  children: React.ReactNode;
  confirmLabel: string;
  pendingLabel: string;
  cancelLabel?: string;
  tone?: "danger" | "primary";
  /** The icon that matches `confirmLabel` — Delete is the bin, Cancel the X. */
  icon: IconType;
  pending?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} eyebrow={eyebrow} title={title}>
      <div className="text-[12.5px] leading-relaxed text-mute">{children}</div>
      <div className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button
          variant="secondary"
          icon={CancelIcon}
          onClick={onCancel}
          disabled={pending}
          className="sm:min-w-[120px]"
        >
          {cancelLabel}
        </Button>
        <Button
          variant={tone}
          icon={icon}
          onClick={onConfirm}
          disabled={confirmDisabled}
          pending={pending}
          pendingLabel={pendingLabel}
          className="sm:min-w-[150px]"
        >
          {confirmLabel}
        </Button>
      </div>
    </Sheet>
  );
}
