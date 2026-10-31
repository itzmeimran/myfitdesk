import { Button } from "@/components/Button";
import { NextIcon } from "@/core/ui/icons";
import { TONE, type DashTone } from "./tones";

/**
 * The heading row above an Overview section: tracked title, an optional count
 * badge, and one trailing action ("View all", "Details") with an arrow icon.
 * `badgeTone` colours the count (alert for things to fix, caution for things
 * that are merely coming up).
 */
export function DashSectionHeader({
  title,
  count,
  badgeTone = "alert",
  actionLabel,
  actionHref,
}: {
  title: string;
  count?: number | string;
  badgeTone?: DashTone;
  actionLabel?: string;
  actionHref?: string;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <h2 className="text-[10.5px] font-bold uppercase tracking-[0.16em]">{title}</h2>
      {count !== undefined ? (
        <span className={`flex h-5 items-center px-1.5 text-[11px] font-bold text-paper ${TONE[badgeTone].bar}`}>
          {count}
        </span>
      ) : null}
      {actionLabel && actionHref ? (
        <Button
          variant="text"
          size="sm"
          icon={NextIcon}
          iconPosition="end"
          href={actionHref}
          className="ml-auto whitespace-nowrap"
        >
          {actionLabel}
        </Button>
      ) : null}
    </div>
  );
}
