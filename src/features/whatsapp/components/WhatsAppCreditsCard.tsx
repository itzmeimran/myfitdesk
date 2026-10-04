import Link from "next/link";
import { WhatsAppIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import type { WhatsAppConnectionMode } from "@/features/whatsapp/connection-status";
import { creditUsage } from "@/features/whatsapp/credit-usage";

/** Dashboard credit summary: usage fills in ink to 75%, then rust.
 * Shown for granted or purchased credits and previous usage. */
export function WhatsAppCreditsCard({ balance, purchasedTotal, usedTotal, mode, href }: {
  balance: number;
  purchasedTotal: number;
  usedTotal: number;
  mode: WhatsAppConnectionMode;
  href: string;
}) {
  const usage = creditUsage(balance, purchasedTotal, usedTotal);
  const stranded = mode === "none";
  return (
    <Link href={href} className={`flex flex-col gap-3 border-[1.5px] bg-paper p-3.5 transition-colors hover:border-ink ${stranded ? "border-accent bg-accent/8" : "border-line"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute">
          <WhatsAppIcon size={ICON_SIZE.button} aria-hidden />WhatsApp credits
        </span>
        <span className="text-[10.5px] font-bold text-accent">{stranded ? "Fix this →" : "Manage →"}</span>
      </div>
      <div role="progressbar" aria-label="WhatsApp credits used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={usage.usedPercent}
        aria-valuetext={`${usage.remaining} of ${usage.total} credits remaining`} className="flex h-2 overflow-hidden bg-sand">
        <span aria-hidden className="bg-ink" style={{ width: `${usage.blackPercent}%` }} />
        <span aria-hidden className="bg-accent" style={{ width: `${usage.rustPercent}%` }} />
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[12.5px] text-mute">Credits remaining</span>
        <span className="ml-auto text-right text-[13px] font-bold tabular-nums">{usage.remaining.toLocaleString("en-IN")} / {usage.total.toLocaleString("en-IN")}</span>
      </div>
      {stranded ? <p className="text-[10.5px] font-bold text-accent">Sending isn’t set up yet. Open WhatsApp to fix it.</p>
        : usage.remaining === 0 ? <p className="text-[12.5px] text-accent">Add credits to keep sending.</p> : null}
    </Link>
  );
}
