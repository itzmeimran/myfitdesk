/**
 * The brochure's shared building blocks.
 *
 * Composition follows the reference brochure this was modelled on — centred
 * two-tone display headings, a dark stat band, highlighted phrase chips, a
 * zig-zag feature path, floating capability pills. The *rendering* is
 * MyFitDesk's own: Archivo Black over Space Grotesk, the Clay & Rust palette,
 * 1.5px hairlines, square corners and no shadows anywhere, exactly as
 * `PageHeader`, `SectionHeading` and `KpiBand` render every screen in the
 * product. The reference's blue gradients, pill-rounded cards, soft shadows
 * and 3D character art are deliberately not carried over — they belong to
 * another product's identity, and copying them would make this brochure look
 * like it was for a different app than the one the reader signs into.
 *
 * Everything here is a Server Component. The brochure renders statically.
 */

import type { IconType } from "@/core/ui/icons";

export type Tone = "light" | "dark";

// ── Section shell ─────────────────────────────────────────────────────────

/**
 * One band of the scroll. `tone` paints the band; `bleed` lets a dark band run
 * the full width of the page while its contents stay in the reading column.
 */
export function Section({
  tone = "light",
  className = "",
  children,
}: {
  tone?: Tone;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={`br-section ${tone === "dark" ? "bg-ink text-paper" : "bg-paper text-ink"} ${className}`}
    >
      <div className="mx-auto w-full max-w-[900px] px-5 sm:px-8">{children}</div>
    </section>
  );
}

// ── Brand ─────────────────────────────────────────────────────────────────

/**
 * The MyFitDesk lockup — the two bookend bars either side of an accent
 * crossbar (a barbell), plus the MYFIT/DESK wordmark.
 *
 * Redrawn here rather than importing `@/core/brand/BrandLockup`: that
 * component is fixed to cream-on-dark at one size because that is all the
 * app's dark header needs, and the brochure needs both tones at four sizes.
 * Widening the app's component to serve a brochure would be the tail wagging
 * the dog. The geometry (6/28/18×44 bars, 24/43/52×14 crossbar on a 100×100
 * viewBox) is copied from the brand SVGs so the two cannot drift apart.
 */
export function BrochureWordmark({
  tone = "light",
  size = "md",
}: {
  tone?: Tone;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  const mark = { sm: "h-6 w-6", md: "h-9 w-9", lg: "h-12 w-12", xl: "h-16 w-16" }[size];
  const text = { sm: "text-[17px]", md: "text-[26px]", lg: "text-[36px]", xl: "text-[46px]" }[size];
  const barFill = tone === "dark" ? "fill-paper" : "fill-ink";
  const wordFill = tone === "dark" ? "text-paper" : "text-ink";

  return (
    <div role="img" aria-label="MyFitDesk" className="flex items-center gap-2.5">
      <svg viewBox="0 0 100 100" aria-hidden="true" className={`${mark} shrink-0`}>
        <rect x="6" y="28" width="18" height="44" className={barFill} />
        <rect x="76" y="28" width="18" height="44" className={barFill} />
        <rect x="24" y="43" width="52" height="14" className="fill-accent" />
      </svg>
      <span aria-hidden="true" className={`font-display ${text} leading-none tracking-[-0.02em]`}>
        <span className={wordFill}>MYFIT</span>
        <span className="text-accent">DESK</span>
      </span>
    </div>
  );
}

// ── Headings ──────────────────────────────────────────────────────────────

export function Eyebrow({
  children,
  tone = "light",
  center = false,
}: {
  children: React.ReactNode;
  tone?: Tone;
  center?: boolean;
}) {
  return (
    <div className={center ? "text-center" : ""}>
      <span
        className={`text-[10.5px] font-bold uppercase leading-none tracking-[0.2em] ${
          tone === "dark" ? "text-hi" : "text-accent"
        }`}
      >
        {children}
      </span>
    </div>
  );
}

/**
 * The reference's signature heading: a large centred display line where part
 * of the phrase carries the brand colour. `lead` is the ink half, `accent` the
 * coloured half; the two wrap as one paragraph rather than as fixed lines, so
 * a narrow screen breaks it naturally instead of clipping.
 */
export function DisplayHeading({
  lead,
  accent,
  tone = "light",
  size = "lg",
  center = true,
  className = "",
}: {
  lead?: string;
  accent?: string;
  tone?: Tone;
  size?: "md" | "lg" | "xl";
  center?: boolean;
  className?: string;
}) {
  const scale = {
    md: "text-[26px] sm:text-[32px]",
    lg: "text-[30px] sm:text-[40px]",
    xl: "text-[36px] sm:text-[52px]",
  }[size];

  return (
    <h2
      className={`font-display leading-[1.06] tracking-[-0.035em] ${scale} ${
        center ? "text-center" : ""
      } ${className}`}
    >
      {lead ? <span className={tone === "dark" ? "text-paper" : "text-ink"}>{lead}</span> : null}
      {lead && accent ? " " : null}
      {accent ? <span className="text-accent">{accent}</span> : null}
    </h2>
  );
}

/** The quiet sentence under a display heading. */
export function Standfirst({
  children,
  tone = "light",
  className = "",
}: {
  children: React.ReactNode;
  tone?: Tone;
  className?: string;
}) {
  return (
    <p
      className={`mx-auto max-w-[58ch] text-center text-[14px] leading-relaxed sm:text-[15px] ${
        tone === "dark" ? "text-mute3" : "text-mute"
      } ${className}`}
    >
      {children}
    </p>
  );
}

/** The reference's highlighted phrase chip, squared off to match the app. */
export function Chip({
  children,
  tone = "sand",
}: {
  children: React.ReactNode;
  tone?: "sand" | "accent" | "highlight";
}) {
  const skin = {
    sand: "bg-sand text-ink",
    accent: "bg-accent text-paper",
    highlight: "bg-hi text-on-hi",
  }[tone];
  return (
    <span className={`inline-block px-2.5 py-[3px] align-baseline font-bold ${skin}`}>{children}</span>
  );
}

// ── Cards ─────────────────────────────────────────────────────────────────

/**
 * One step on the feature path. The icon badge sits half outside the card's
 * top edge, which is the reference's overlap without borrowing its 3D art.
 */
export function FeatureCard({
  icon: Icon,
  title,
  body,
  index,
}: {
  icon: IconType;
  title: string;
  body: string;
  index: number;
}) {
  return (
    /*
     * The `pt-[22px]` wrapper reserves the half of the icon badge that hangs
     * above the card, and carries `br-avoid-break` itself. Both matter for
     * print: a page break is calculated from an element's own box, and the
     * badge is absolutely positioned *outside* the card's — so with the
     * avoid-break on the card alone, a break could (and did) land straight
     * through the badge, slicing it across two sheets.
     */
    <div className="br-avoid-break pt-[22px]">
      <div className="relative border-[1.5px] border-line bg-paper pt-7">
        <span
          aria-hidden
          className="absolute -top-[1.5px] left-5 flex h-11 w-11 -translate-y-1/2 items-center justify-center border-[1.5px] border-ink bg-accent text-paper"
        >
          <Icon size={19} />
        </span>
        <span className="absolute right-4 top-3 font-display text-[11px] leading-none tracking-[0.02em] text-mute3">
          {String(index).padStart(2, "0")}
        </span>
        <div className="bg-sand/60 p-4">
          <h3 className="text-[15px] font-bold leading-snug text-ink">{title}</h3>
          <p className="mt-1.5 text-[12.5px] leading-[1.55] text-mute">{body}</p>
        </div>
      </div>
    </div>
  );
}

/** A numbered business benefit. */
export function BenefitCard({ index, title, body }: { index: number; title: string; body: string }) {
  return (
    <div className="br-avoid-break flex flex-col border-[1.5px] border-line bg-paper p-5">
      <span className="font-display text-[16px] leading-none tracking-[-0.02em] text-accent">
        {String(index).padStart(2, "0")}
      </span>
      <h3 className="mt-3 text-[15px] font-bold leading-snug text-ink">{title}</h3>
      <p className="mt-2 text-[12.5px] leading-[1.55] text-mute">{body}</p>
    </div>
  );
}

/** A tick line — used for what every plan includes. */
export function TickItem({ children, tone = "light" }: { children: React.ReactNode; tone?: Tone }) {
  return (
    <li className="flex gap-2.5">
      <svg viewBox="0 0 16 16" aria-hidden className="mt-[3px] h-3.5 w-3.5 shrink-0">
        <path
          d="M3 8.5l3.2 3.2L13 5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="square"
          className="text-accent"
        />
      </svg>
      <span className={`text-[12.5px] leading-[1.5] ${tone === "dark" ? "text-mute3" : "text-mute"}`}>
        {children}
      </span>
    </li>
  );
}
