import Link from "next/link";
import type { OverviewAlert } from "@/features/dashboard/alerts";
import { NextIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

/**
 * The "Needs attention" strip on Overview.
 *
 * Rows, not cards, and deliberately so: Overview already stacks four tiles,
 * a Collected card, a plan-usage widget, a branch strip, an expiring list
 * and a lapsed card, and on a phone that is a long scroll before anything
 * actionable. Each alert is one tappable line that states the number, what
 * it is, and what happens if it is ignored.
 *
 * Renders nothing at all when there is nothing wrong — see the alerts
 * module's own "silence when all is well" rule. There is no empty state
 * here by design.
 */
export function OverviewAlerts({ alerts }: { alerts: OverviewAlert[] }) {
  if (alerts.length === 0) return null;

  return (
    <div className="flex flex-col gap-2.5">
      <h2 className="text-[10px] font-bold uppercase tracking-[0.14em]">Needs attention</h2>
      <div className="flex flex-col gap-1.5">
        {alerts.map((a) => {
          const urgent = a.tone === "urgent";
          return (
            <Link
              key={a.id}
              href={a.href}
              className={`flex items-center gap-3 border-[1.5px] px-3 py-2.5 transition hover:border-ink ${
                urgent ? "border-accent bg-accent/8" : "border-line"
              }`}
            >
              {a.count === null ? (
                <span
                  aria-hidden
                  className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${urgent ? "bg-accent" : "bg-mute"}`}
                />
              ) : (
                <span
                  className={`min-w-[26px] flex-shrink-0 text-center font-display text-[19px] leading-none tracking-[-0.02em] ${
                    urgent ? "text-accent" : "text-ink"
                  }`}
                >
                  {a.count}
                </span>
              )}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[13px] font-bold">{a.label}</span>
                <span className="truncate text-[10.5px] text-mute">{a.detail}</span>
              </span>
              <NextIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute" aria-hidden />
            </Link>
          );
        })}
      </div>
    </div>
  );
}
