import { InsightIcon, TrendUpIcon, TrendDownIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import type { Insight } from "../types";

/**
 * Observations the data actually supports, in plain sentences.
 *
 * The panel renders nothing but what `buildInsights` produced — it never
 * pads the list to a fixed length, because an invented observation is
 * worse than a short section. When there is nothing to say it explains why
 * rather than showing an empty box.
 */
export function InsightsPanel({ insights }: { insights: Insight[] }) {
  return (
    <section className="flex flex-col gap-3 border-[1.5px] border-ink bg-sand/40 p-3.5 md:p-4">
      <span className="flex items-center gap-2 text-[9px] font-bold uppercase tracking-[0.13em] text-mute">
        <InsightIcon size={ICON_SIZE.button} aria-hidden />
        Insights
      </span>

      {insights.length === 0 ? (
        <p className="text-[12px] leading-relaxed text-mute">
          There isn&apos;t enough recorded activity in this period to draw a reliable observation
          from. Pick a longer period, or record a few payments first.
        </p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {insights.map((insight) => (
            <li key={insight.id} className="flex items-start gap-2.5">
              <span
                aria-hidden
                className={`mt-[3px] flex h-[15px] w-[15px] flex-shrink-0 items-center justify-center ${
                  insight.tone === "positive"
                    ? "text-[#0a8a6f]"
                    : insight.tone === "negative"
                      ? "text-accent"
                      : "text-mute2"
                }`}
              >
                {insight.tone === "positive" ? (
                  <TrendUpIcon size={13} />
                ) : insight.tone === "negative" ? (
                  <TrendDownIcon size={13} />
                ) : (
                  <span className="h-1.5 w-1.5 bg-mute2" />
                )}
              </span>
              <p className="text-[12.5px] leading-relaxed">{insight.text}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
