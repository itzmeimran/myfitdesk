import type { ReactNode } from "react";

/** The page's content column: 1200px, with a gutter that grows with the viewport. */
export const CONTAINER = "mx-auto w-full max-w-[1200px] px-[clamp(18px,4vw,40px)]";

/**
 * One full-bleed band of the landing page: a ruled bottom edge, an optional
 * ink background, and the padded content column. `innerClassName` carries the
 * section's own grid/flex layout.
 */
export function Section({
  id,
  labelledBy,
  dark = false,
  ruled = true,
  innerClassName = "",
  children,
}: {
  id?: string;
  labelledBy?: string;
  dark?: boolean;
  ruled?: boolean;
  innerClassName?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={labelledBy}
      className={`scroll-mt-[68px] ${ruled ? "border-b-[1.5px] border-ink" : ""} ${dark ? "bg-ink text-paper" : ""}`}
    >
      <div className={`${CONTAINER} py-[clamp(56px,8vw,96px)] ${innerClassName}`}>{children}</div>
    </section>
  );
}

/** The small tracked label above a heading. */
export function Eyebrow({ children, onDark = false }: { children: ReactNode; onDark?: boolean }) {
  return (
    <span className={`text-[11px] font-bold uppercase tracking-[0.16em] ${onDark ? "text-hi" : "text-accent"}`}>
      {children}
    </span>
  );
}

/** A section's display heading. */
export function SectionTitle({
  id,
  children,
  className = "",
}: {
  id: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <h2
      id={id}
      className={`font-display text-[clamp(30px,4vw,46px)] font-normal leading-[1.04] tracking-[-0.03em] text-balance ${className}`}
    >
      {children}
    </h2>
  );
}

/** Eyebrow + heading + optional lead paragraph, the opening of most sections. */
export function SectionIntro({
  eyebrow,
  titleId,
  title,
  lead,
  onDark = false,
  leadClassName = "max-w-[460px]",
}: {
  eyebrow: string;
  titleId: string;
  title: ReactNode;
  lead?: ReactNode;
  onDark?: boolean;
  leadClassName?: string;
}) {
  return (
    <div className="flex flex-col gap-3.5">
      <Eyebrow onDark={onDark}>{eyebrow}</Eyebrow>
      <SectionTitle id={titleId}>{title}</SectionTitle>
      {lead ? (
        <p className={`text-[15.5px] leading-relaxed text-pretty ${onDark ? "text-on-ink-mute" : "text-mute"} ${leadClassName}`}>
          {lead}
        </p>
      ) : null}
    </div>
  );
}

/** A bordered row of label/number pairs used under the Finance and Leads panels. */
export function StatRow({ stats }: { stats: readonly { label: string; value: string; tone?: string }[] }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] border-t-[1.5px] border-ink">
      {stats.map((stat) => (
        <div key={stat.label} className="flex flex-col gap-1 pt-[18px] pr-5">
          <span className="text-[12.5px] text-mute2">{stat.label}</span>
          <span className={`font-display text-2xl tracking-[-0.02em] ${stat.tone ?? ""}`}>{stat.value}</span>
        </div>
      ))}
    </div>
  );
}

/** Tone names the demos use, mapped to token text classes. */
export const TONE_TEXT = { ink: "text-ink", accent: "text-accent", ok: "text-ok" } as const;
export type Tone = keyof typeof TONE_TEXT;
