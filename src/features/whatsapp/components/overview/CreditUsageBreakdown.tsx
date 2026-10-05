import { SectionHeading } from "@/components/SectionHeading";
import type { CreditBreakdownRow } from "../../overview-logic";
import Link from "next/link";

/**
 * Where this month's credits went, by kind of message. Derived from the same
 * message rows as the monthly stats (each row records the credits it cost), so
 * the rows always add up to the total shown in the summary panel. Rows are not
 * links: History can't filter by kind of message yet, so a link would have
 * landed on an unfiltered list and implied otherwise.
 */
export function CreditUsageBreakdown({
  breakdown,
}: {
  /** null when this month's stats couldn't be loaded. */
  breakdown: { total: number; rows: CreditBreakdownRow[] } | null;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3.5">
      <SectionHeading
        label="Credits used this month"
        note={breakdown && breakdown.total > 0 ? breakdown.total.toLocaleString("en-IN") : undefined}
      />

      {breakdown === null ? (
        <p className="border-[1.5px] border-line px-3.5 py-3 text-[12px] text-mute">
          We couldn&apos;t load your credit usage just now. Refresh the page to try again.
        </p>
      ) : breakdown.rows.length === 0 ? (
        <p className="border-[1.5px] border-line px-3.5 py-3 text-[12px] text-mute">
          No credits used yet this month.
        </p>
      ) : (
        <ul className="flex flex-col border-[1.5px] border-line">
          {breakdown.rows.map((row) => (
            <li key={row.key} className="flex flex-col gap-1.5 border-b-[1.5px] border-line px-3.5 py-2.5 last:border-b-0">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[12.5px] font-bold text-ink">{row.label}</span>
                <span className="whitespace-nowrap font-display text-[15px] tabular-nums text-ink">
                  {row.credits.toLocaleString("en-IN")}
                </span>
              </div>
              <div
                role="img"
                aria-label={`${Math.round(row.share * 100)}% of credits used`}
                className="h-1 w-full bg-sand"
              >
                <div className="h-full bg-accent" style={{ width: `${Math.max(2, Math.round(row.share * 100))}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <Link href="/dashboard/whatsapp?tab=history&record=credits&period=this_month"
        className="self-start text-[11px] font-semibold text-accent underline underline-offset-2">View credit ledger</Link>
    </div>
  );
}
