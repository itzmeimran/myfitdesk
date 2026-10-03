import Link from "next/link";
import type { WhatsAppConnectionStatus } from "@/features/whatsapp/connection-status";

/** Compact owner summary; reminders, credits and history live in WhatsApp. */
export function WhatsAppSettingsCard({ status, creditBalance }: { status: WhatsAppConnectionStatus; creditBalance: number | null }) {
  const blockedCredits = !status.canSend && (creditBalance ?? 0) > 0;
  return (
    <div className={`flex min-w-0 flex-col gap-3 border-[1.5px] p-4 ${blockedCredits ? "border-accent" : "border-line"}`}>
      <h3 className="text-[12px] font-bold uppercase tracking-[0.13em] text-mute">WhatsApp</h3>
      <span className={`text-[15px] font-bold ${status.canSend ? "text-positive" : "text-accent"}`}>
        {blockedCredits ? "Sending needs attention" : status.label}
      </span>
      <p className="text-[12.5px] leading-relaxed text-mute">
        {status.canSend ? "Manage member reminders, payment receipts and message credits in WhatsApp."
          : blockedCredits ? "You have unused credits. Contact support to restore sending before messaging members."
          : "Open WhatsApp to review availability and set up member messaging."}
      </p>
      <Link href="/dashboard/whatsapp" className="press-scale flex min-h-[44px] items-center justify-center border-[1.5px] border-ink px-3 py-2.5 text-center text-[12px] font-bold">Manage WhatsApp →</Link>
    </div>
  );
}
