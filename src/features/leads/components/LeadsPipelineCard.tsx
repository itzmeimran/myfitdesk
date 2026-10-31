import type { CSSProperties } from "react";
import Link from "next/link";
import type { LeadsPipelineSnapshot } from "@/features/leads/queries";
import { NextIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { TONE, type DashTone } from "@/features/dashboard/components/tones";

/**
 * Overview's "Leads pipeline" — "is anything in track" at a glance, same
 * thin-summary-links-to-the-real-screen shape as `PlanUsageCompact`/
 * `CollectedCard`. Shows the *active* pipeline stages (New, Contacted,
 * Follow-up, Trial) rather than the lifetime KpiBand the Leads page itself
 * has — this answers "what's currently moving", that one "how has this gym
 * done overall".
 *
 * Each stage is its own tile with a bar that grows to its share of the busiest
 * stage. A stage with nothing in it greys out instead of shouting a zero.
 *
 * Rendered above the "No members yet" gate on Overview, not inside it — a
 * gym commonly works leads before its first member exists.
 */
export function LeadsPipelineCard({
  snapshot,
  href,
}: {
  snapshot: LeadsPipelineSnapshot;
  href: string;
}) {
  const stages: { label: string; value: number; tone: DashTone }[] = [
    { label: "New", value: snapshot.new, tone: "alert" },
    { label: "Contacted", value: snapshot.contacted, tone: "ink" },
    { label: "Follow-up", value: snapshot.followUp, tone: "caution" },
    { label: "Trial visit", value: snapshot.trial, tone: "ok" },
  ];
  const busiest = Math.max(1, ...stages.map((s) => s.value));

  return (
    <section className="db-in flex flex-col gap-3" style={{ "--d": "0.35s" } as CSSProperties}>
      <div className="flex items-center gap-2.5">
        <h2 className="text-[10.5px] font-bold uppercase tracking-[0.16em]">Leads pipeline</h2>
        <Link
          href={href}
          className="ml-auto flex items-center gap-1.5 text-[11px] font-bold text-accent transition-colors hover:text-ink"
        >
          View all
          <NextIcon size={ICON_SIZE.button} aria-hidden />
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4 md:gap-3">
        {stages.map((s, i) => {
          const t = TONE[s.tone];
          return (
            <Link
              key={s.label}
              href={href}
              className={`flex flex-col gap-3 border bg-paper p-3.5 transition duration-200 hover:-translate-y-0.5 md:px-5 md:py-[18px] ${
                s.value > 0 ? t.border : "border-line"
              } ${t.hoverBorder}`}
            >
              <span className="flex items-center gap-2">
                <span aria-hidden className={`h-2 w-2 flex-shrink-0 ${t.bar}`} />
                <span className="truncate text-[10px] font-bold uppercase tracking-[0.14em] text-mute2">
                  {s.label}
                </span>
              </span>
              <span
                className={`font-display text-[26px] leading-none tabular-nums md:text-[30px] ${
                  s.value > 0 ? (s.tone === "ink" || s.tone === "ok" ? "text-ink" : t.text) : "text-mute3"
                }`}
              >
                {s.value}
              </span>
              <span className="flex h-1 bg-wash">
                <span
                  className={`db-grow ${t.bar}`}
                  style={{ width: `${(s.value / busiest) * 100}%`, "--d": `${0.5 + i * 0.08}s` } as CSSProperties}
                />
              </span>
            </Link>
          );
        })}
      </div>
      {snapshot.converted > 0 ? (
        <p className="text-[13px] text-mute">
          {snapshot.conversionRate}% conversion rate · {snapshot.converted} converted overall
        </p>
      ) : null}
    </section>
  );
}
