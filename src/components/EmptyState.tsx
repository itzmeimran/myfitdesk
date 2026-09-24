import type { ReactNode } from "react";
import type { IconType } from "@/core/ui/icons";

/**
 * The bordered "nothing here" block — identical markup (`border-[1.5px]
 * border-line`, centered `font-display` title + a muted 12px line beneath)
 * was independently hand-written in 14 places across Members, Payments,
 * Expenses, Reports, Audit Log, Notifications and WhatsApp before this,
 * always the exact same classes with a different sentence. One component
 * now owns that shape, so "no results" / "nothing yet" / "search found
 * nothing" all read as one visual language instead of accidentally
 * drifting (a stray `py-12` vs `py-14`, a missing icon slot) screen by
 * screen.
 *
 * `title` is the one thing every call site actually varies; everything
 * else is optional so a plain "Nothing here yet." still renders correctly.
 */
export function EmptyState({
  title,
  body,
  icon: Icon,
  action,
  padding = "lg",
  border = "all",
  className = "",
  bodyClassName = "",
}: {
  title: string;
  body?: ReactNode;
  icon?: IconType;
  action?: ReactNode;
  /** Vertical padding — `lg` (py-14, the default, for a state standing
   * alone on the page) down to `sm` (py-10, for a smaller inline slot like
   * an onboarding picker's "nothing to pick yet" state). */
  padding?: "sm" | "md" | "lg";
  /** `bottom` — only a bottom rule, for a state sitting flush under a table
   * header row that already has its own top border. */
  border?: "all" | "bottom";
  className?: string;
  /** Extra classes on the body `<p>` — e.g. `max-w-sm` to cap a long
   * explanatory line's width instead of stretching it edge to edge. */
  bodyClassName?: string;
}) {
  const paddingClass = padding === "sm" ? "py-10" : padding === "md" ? "py-12" : "py-14";
  const borderClass = border === "bottom" ? "border-b-[1.5px] border-line" : "border-[1.5px] border-line";
  return (
    <div
      className={`flex flex-col items-center gap-2 px-6 text-center ${borderClass} ${paddingClass} ${className}`}
    >
      {Icon ? <Icon size={26} className="text-mute3" aria-hidden /> : null}
      <span className="font-display text-base">{title}</span>
      {body ? <p className={`text-[12px] text-mute ${bodyClassName}`}>{body}</p> : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}
