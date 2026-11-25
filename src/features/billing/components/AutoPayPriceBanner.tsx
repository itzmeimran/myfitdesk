import Link from "next/link";
import { formatMinorRounded } from "@/core/money/format";

export function AutoPayPriceBanner({
  renewalPrice,
}: {
  renewalPrice: { status: string; amountMinor: number; currency: string } | null;
}) {
  if (!renewalPrice) return null;
  return <div className="border-b-[1.5px] border-accent bg-accent/8 px-4 py-3 text-[12px] text-accent">
    Your MyFitDesk renewal price changed to {formatMinorRounded(renewalPrice.amountMinor, renewalPrice.currency)}. Action is required to continue automatic renewals.
    {" "}<Link className="font-bold underline" href="/dashboard/billing#autopay" prefetch={false}>Review in Billing</Link>
  </div>;
}
