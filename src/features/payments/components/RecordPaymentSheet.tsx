"use client";

import { Button } from "@/components/Button";
import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { CardIcon, type IconType } from "@/core/ui/icons";
import type { PaymentTarget } from "@/features/payments/payment-target";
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

  return (
    <>
      {variant === "primary" ? (
        <Button variant="primary" fullWidth icon={Icon} onClick={() => setOpen(true)}>
          {label}
        </Button>
      ) : variant === "secondary" ? (
        <Button variant="secondary" icon={Icon} onClick={() => setOpen(true)} className="flex-1">
          {label}
        </Button>
      ) : (
        <Button variant="text" size="sm" icon={Icon} onClick={() => setOpen(true)}>
          {label}
        </Button>
      )}

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow={eyebrow} title={title}>
        <RecordPaymentForm
          context={context}
          initialTarget={initialTarget}
          warmDoorInventory={open}
          onSuccess={() => setOpen(false)}
        />
      </Sheet>
    </>
  );
}
