import type { CSSProperties, ReactNode } from "react";

/**
 * Fades and lifts its children in (the dashboard's `db-in` motion). The
 * stagger is a number of seconds passed as `delay`, written to the `--d`
 * custom property the CSS reads, so a list can step its delay per row without
 * a class per step. Under reduced motion the CSS never applies and the
 * content is simply there.
 */
export function Rise({
  children,
  delay = 0,
  className = "",
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  return (
    <div className={`db-in ${className}`} style={{ "--d": `${delay}s` } as CSSProperties}>
      {children}
    </div>
  );
}
