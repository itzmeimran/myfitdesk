"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { CardIcon, type IconType } from "@/core/ui/icons";
import type { PaymentTarget } from "@/features/payments/payment-target";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { RecordPaymentForm } from "./RecordPaymentForm";
import type { MemberPaymentContext } from "@/features/payments/payment-context";

export function RecordPaymentSheet({
  context,
  label = "Record a payment",
  variant = "secondary",
  icon: Icon = CardIcon,
  eyebrow = "Payment",
  title = "Record a payment",
  initialTarget,
}: {
  /** Everything the form needs to decide what this payment is FOR —
   * resolved server-side and passed down whole, rather than the bare
   * subscription list the old form got and never used properly. */
  context: MemberPaymentContext;
  label?: string;
  variant?: "primary" | "secondary" | "link";
  icon?: IconType;
  eyebrow?: string;
  title?: string;
  initialTarget?: PaymentTarget;
}) {
  const [open, setOpen] = useState(false);
  const className =
    variant === "primary"
      ? "min-h-[46px] w-full border-none bg-hi text-[13px] font-bold text-ink hover:bg-ink hover:text-paper"
      : variant === "secondary"
        ? "min-h-[40px] flex-1 border-[1.5px] border-ink bg-transparent text-[11.5px] font-bold text-ink hover:bg-ink hover:text-paper"
        : "flex-shrink-0 text-[11px] font-bold text-accent";

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`flex items-center justify-center gap-2 ${className}`}
      >
        <Icon size={ICON_SIZE.button} className="flex-shrink-0" aria-hidden />
        {label}
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow={eyebrow} title={title}>
        <RecordPaymentForm
          context={context}
          initialTarget={initialTarget}
          onSuccess={() => setOpen(false)}
        />
      </Sheet>
    </>
  );
}
