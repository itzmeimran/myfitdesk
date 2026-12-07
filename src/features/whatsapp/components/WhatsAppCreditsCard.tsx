import Link from "next/link";
import { availableWhatsAppMessages } from "../overview-logic";
import { WhatsAppIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import type { WhatsAppConnectionMode } from "@/features/whatsapp/connection-status";

export function WhatsAppCreditsCard({ balance, monthLabel, sentThisMonth, creditsPerMessage, mode, href }: {
  balance: number;
  monthLabel: string;
  sentThisMonth: number | null;
  /** Credits one message costs; the card shows messages, not credits. */
  creditsPerMessage: number;
  mode: WhatsAppConnectionMode;
  href: string;
}) {
  const messagesLeft = availableWhatsAppMessages(balance, creditsPerMessage);
  const stranded = mode === "none" && balance > 0;
  return (
    <Link href={href} className={`flex flex-col gap-3 border-[1.5px] bg-paper p-3.5 transition-colors hover:border-ink ${stranded ? "border-accent bg-accent/8" : "border-line"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute">
          <WhatsAppIcon size={ICON_SIZE.button} aria-hidden />WhatsApp messages
        </span>
        <span className="text-[11px] font-semibold text-mute">{monthLabel}</span>
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="flex items-baseline gap-1.5">
          <span className="text-[12.5px] text-mute">Sent this month</span>
          <span className="whitespace-nowrap text-[13px] font-bold tabular-nums">
            {sentThisMonth?.toLocaleString("en-IN") ?? "Unavailable"}
          </span>
        </span>
        <span className="flex items-baseline gap-1.5">
          <span className="text-[12.5px] text-mute">Available now</span>
          <span className="whitespace-nowrap text-[13px] font-bold tabular-nums">
            {messagesLeft.toLocaleString("en-IN")} <span className="text-[12px] font-normal text-mute">msgs</span>
          </span>
        </span>
      </div>
      <span className="text-[10.5px] font-bold text-accent">{stranded ? "Fix sending →" : "View message breakdown →"}</span>
      {stranded ? <p className="text-[10.5px] font-bold text-accent">Sending isn’t set up yet. Open WhatsApp to fix it.</p> : null}
    </Link>
  );
}
