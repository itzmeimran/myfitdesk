import Link from "next/link";
import { WhatsAppIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import type { WhatsAppConnectionMode } from "@/features/whatsapp/connection-status";
import { creditUsage } from "@/features/whatsapp/credit-usage";

/** Dashboard credit summary: the whole bar is green below 50% used, amber from 50%, rust from 75%.
 * Shown for granted or purchased credits and previous usage. */
export function WhatsAppCreditsCard({ balance, purchasedTotal, usedTotal, creditsPerMessage, mode, href }: {
  balance: number;
  purchasedTotal: number;
  usedTotal: number;
  /** Credits one message costs; the card shows messages, not credits. */
  creditsPerMessage: number;
  mode: WhatsAppConnectionMode;
  href: string;
}) {
  const usage = creditUsage(balance, purchasedTotal, usedTotal);
  const unit = Math.max(1, creditsPerMessage);
  const messagesLeft = Math.floor(usage.remaining / unit);
  const messagesTotal = Math.floor(usage.total / unit);
  const messagesSent = Math.max(0, messagesTotal - messagesLeft);
  const stranded = mode === "none" && balance > 0;
  return (
    <Link href={href} className={`flex flex-col gap-3 border-[1.5px] bg-paper p-3.5 transition-colors hover:border-ink ${stranded ? "border-accent bg-accent/8" : "border-line"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute">
          <WhatsAppIcon size={ICON_SIZE.button} aria-hidden />WhatsApp messages
        </span>
        <span className="text-[10.5px] font-bold text-accent">{stranded ? "Fix this →" : "Manage →"}</span>
      </div>
      <div role="progressbar" aria-label="WhatsApp messages used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={usage.usedPercent}
        aria-valuetext={`${messagesLeft} of ${messagesTotal} messages remaining`} className="flex h-2 overflow-hidden bg-sand">
        <span
          aria-hidden
          className={usage.tone === "low" ? "bg-accent" : usage.tone === "watch" ? "bg-warning" : "bg-positive"}
          style={{ width: `${usage.usedPercent}%` }}
        />
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="flex items-baseline gap-1.5">
          <span className="text-[12.5px] text-mute">Sent</span>
          <span className="whitespace-nowrap text-[13px] font-bold tabular-nums">
            {messagesSent.toLocaleString("en-IN")} <span className="text-[12px] font-normal text-mute">msgs</span>
          </span>
        </span>
        <span className="flex items-baseline gap-1.5">
          <span className="text-[12.5px] text-mute">Remaining</span>
          <span className="whitespace-nowrap text-[13px] font-bold tabular-nums">
            {messagesLeft.toLocaleString("en-IN")} <span className="text-[12px] font-normal text-mute">msgs</span>
          </span>
        </span>
      </div>
      {stranded ? <p className="text-[10.5px] font-bold text-accent">Sending isn’t set up yet. Open WhatsApp to fix it.</p> : null}
    </Link>
  );
}
