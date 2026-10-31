import type { CSSProperties } from "react";
import Link from "next/link";
import type { OverviewAlert } from "@/features/dashboard/alerts";
import { NextIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { DashSectionHeader } from "./DashSectionHeader";
import { TONE } from "./tones";

/**
 * The "Needs attention" strip on Overview.
 *
 * Rows, not cards, and deliberately so: Overview already stacks tiles, a
 * Collected card, a plan-usage widget and an expiring list, and on a phone
 * that is a long scroll before anything actionable. Each alert is one
 * tappable line that states the number, what it is, and what happens if it
 * is ignored. A numbered box with a live dot marks the count; the row lifts
 * its border to the tone on hover.
 *
 * Renders nothing at all when there is nothing wrong — see the alerts
 * module's own "silence when all is well" rule. There is no empty state
 * here by design.
 */
export function OverviewAlerts({ alerts }: { alerts: OverviewAlert[] }) {
  if (alerts.length === 0) return null;

  return (
    <section className="flex flex-col gap-3">
      <DashSectionHeader title="Needs attention" count={alerts.length} />
      <div className="flex flex-col gap-2">
        {alerts.map((a, i) => {
          const t = TONE[a.tone === "urgent" ? "alert" : "caution"];
          return (
            <Link
              key={a.id}
              href={a.href}
              style={{ "--d": `${0.2 + i * 0.08}s` } as CSSProperties}
              className={`db-in group flex items-center gap-3.5 border px-3.5 py-3.5 transition-colors duration-200 hover:bg-paper md:gap-[18px] md:px-5 md:py-4 ${t.border} ${t.bg} ${t.hoverBorder}`}
            >
              <span
                className={`relative flex h-11 w-11 flex-shrink-0 items-center justify-center border-[1.5px] bg-paper font-display text-lg md:h-12 md:w-12 md:text-xl ${t.text} ${
                  a.tone === "urgent" ? "border-accent" : "border-caution"
                }`}
              >
                {a.count ?? "!"}
                <span
                  aria-hidden
                  className={`db-pulse absolute -right-1 -top-1 h-[9px] w-[9px] rounded-full border-2 border-sand ${t.dot}`}
                />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-bold md:text-[15px]">{a.label}</span>
                <span className="text-[13px] text-mute">{a.detail}</span>
              </span>
              <NextIcon
                size={ICON_SIZE.nav}
                className={`flex-shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 ${t.text}`}
                aria-hidden
              />
            </Link>
          );
        })}
      </div>
    </section>
  );
}
