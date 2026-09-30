import { PendingLink } from "@/components/NavigationPending";
import { SectionHeading } from "@/components/SectionHeading";
import { BTN_SECONDARY_SM } from "@/core/ui/button-styles";
import type { AutomationSummary } from "../../overview-logic";

/**
 * What MyFitDesk is doing automatically for this gym. Built from the gym's
 * real configuration (see buildAutomationSummary): a flow that is switched off
 * or doesn't exist is simply not listed, and there is no made-up count.
 */
export function AutomationsSummary({ summary }: { summary: AutomationSummary | null }) {
  return (
    <div className="flex min-w-0 flex-col gap-3.5">
      <SectionHeading
        label="Automations"
        action={
          <PendingLink href="/dashboard/whatsapp?tab=automations" className={BTN_SECONDARY_SM}>
            Manage
          </PendingLink>
        }
      />

      {summary === null ? (
        <p className="border-[1.5px] border-line px-3.5 py-3 text-[12px] text-mute">
          We couldn&apos;t load your automations just now. Refresh the page to try again.
        </p>
      ) : summary.items.length === 0 ? (
        <p className="border-[1.5px] border-line px-3.5 py-3 text-[12px] leading-relaxed text-mute">
          No automations are switched on. Turn them on in Manage to send expiry reminders and payment receipts
          automatically.
        </p>
      ) : (
        <div className="flex flex-col border-[1.5px] border-line">
          {summary.items.map((item) => (
            <div
              key={item.key}
              className="flex items-start justify-between gap-3 border-b-[1.5px] border-line px-3.5 py-2.5 last:border-b-0"
            >
              <span className="min-w-0 text-[12.5px] font-bold text-ink">{item.label}</span>
              <div className="flex min-w-0 flex-col items-end gap-0.5 text-right">
                <span className={`font-display text-[15px] leading-tight ${item.paused ? "text-warning" : "text-ink"}`}>
                  {item.value}
                </span>
                {item.detail ? <span className="text-[11px] leading-snug text-mute">{item.detail}</span> : null}
              </div>
            </div>
          ))}
        </div>
      )}

      {summary?.next ? (
        <p className="text-[11.5px] text-mute">
          Next automation: <strong className="font-bold text-ink">{summary.next.label}</strong> · {summary.next.whenText}
        </p>
      ) : null}
    </div>
  );
}
