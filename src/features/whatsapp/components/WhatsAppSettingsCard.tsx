import Link from "next/link";
import type { WhatsAppConnectionStatus } from "@/features/whatsapp/connection-status";

/** Compact owner summary shown as a Connections row; reminders, credits and
 * history live in the WhatsApp workspace it links to. */
export function WhatsAppSettingsCard({ status, creditBalance }: { status: WhatsAppConnectionStatus; creditBalance: number | null }) {
  const blockedCredits = !status.canSend && (creditBalance ?? 0) > 0;
  const label = blockedCredits ? "Needs attention" : status.label;
  const ok = status.canSend;
  return (
    <Link
      href="/dashboard/whatsapp"
      className="flex min-h-[52px] items-center justify-between gap-4 border-b border-line py-2 text-[15px] hover:text-accent"
    >
      <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        WhatsApp
        <span className={`flex items-center gap-1.5 text-[13px] ${ok ? "text-positive" : "text-accent"}`}>
          <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${ok ? "bg-positive" : "bg-accent"}`} />
          {label}
        </span>
      </span>
      <span aria-hidden className="text-mute">→</span>
    </Link>
  );
}
