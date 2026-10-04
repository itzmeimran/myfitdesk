import type { ReactNode } from "react";

/**
 * One Settings group, in the design's two-column shape: a short heading and
 * explanation on the left, the controls on the right, separated from the next
 * group by a hairline. `flex-wrap` is what makes it responsive — once the
 * container is narrower than both columns' minimums the description simply
 * stacks above the controls, with no breakpoint to maintain.
 */
export function SettingsSection({
  id,
  title,
  description,
  tone = "default",
  children,
}: {
  id: string;
  title: string;
  description?: ReactNode;
  tone?: "default" | "danger";
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="flex min-w-0 scroll-mt-24 flex-wrap gap-x-12 gap-y-5 border-t border-line py-8"
    >
      <div className="flex min-w-0 flex-[1_1_200px] flex-col gap-1.5">
        <h2
          id={`${id}-title`}
          className={`text-[17px] font-bold ${tone === "danger" ? "text-accent" : ""}`}
        >
          {title}
        </h2>
        {description ? (
          <p className="text-[14px] leading-relaxed text-mute [text-wrap:pretty]">{description}</p>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-[3_1_420px] flex-col gap-6">{children}</div>
    </section>
  );
}
