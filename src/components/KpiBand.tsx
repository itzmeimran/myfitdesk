import Link from "next/link";

export type KpiTone = "default" | "accent" | "positive";

export type KpiItem = {
  label: string;
  value: string;
  /** The quiet line under the figure. Omitted entirely when there is nothing
   * true to say — never padded out with filler. */
  note?: string | null;
  tone?: KpiTone;
  /** Makes a KPI a compact navigation affordance without changing the
   * band's visual language (used by Inventory's Needs Attention card). */
  onActivate?: () => void;
  /** Makes a KpiStrip cell a link (server-renderable, unlike `onActivate`). */
  href?: string;
};

const TONE_CLASS: Record<KpiTone, string> = {
  default: "",
  accent: "text-accent",
  positive: "text-positive",
};

const CELL = "@container flex flex-col gap-2.5 border-l-[1.5px] border-t-[1.5px] border-line p-4 md:p-5";

/**
 * Sizes a figure to the cell it sits in. A fixed 30px display figure is wider
 * than a 170px cell once it reaches lakhs (`₹1,20,700.00`) and, with the band's
 * `overflow-hidden`, was silently clipped. Container units make the font follow
 * the cell's own content width, capped at the design size, so a short figure
 * keeps the full size and a long one shrinks instead of being cut off.
 *
 * 0.66em per character is the measured average for the display face's digits,
 * commas and decimal point together.
 */
function fitVars(value: string): React.CSSProperties {
  return { "--fit": `calc(100cqw / ${(Math.max(value.length, 4) * 0.66).toFixed(2)})` } as React.CSSProperties;
}

/**
 * The imported Operations design's KPI band: one bordered block whose first
 * cell is solid-filled (the screen's headline figure) and whose remaining
 * cells are plain, separated by hairlines.
 *
 * The hairlines are per-cell top/left borders on a grid pulled up and left by
 * their own width, clipped by the wrapper's `overflow-hidden`. That survives
 * wrapping — on a phone these four cells become two rows — where neither a
 * `gap`-as-rule (which paints the container colour into the empty tail of the
 * last row) nor plain left borders (which leave a wrapped row with no divider
 * above it) does.
 */
export function KpiBand({
  hero,
  items,
  /** `accent` is the screen's own colour (Inventory value, Collected);
   * `ink` is used where accent would read as an alert (In stock, Expenses). */
  heroFill = "accent",
  minColumn = "150px",
  minColumnMd = "170px",
}: {
  hero: KpiItem;
  items: KpiItem[];
  heroFill?: "accent" | "ink";
  minColumn?: string;
  minColumnMd?: string;
}) {
  return (
    <div className="overflow-hidden border-[1.5px] border-line bg-paper">
      <div
        className="kpi-band -ml-[1.5px] -mt-[1.5px]"
        style={
          {
            "--kpi-min": minColumn,
            "--kpi-min-md": minColumnMd,
          } as React.CSSProperties
        }
      >
        <div className={`kpi-hero ${CELL} ${heroFill === "accent" ? "bg-accent text-paper" : "bg-ink text-paper"}`}>
          <span
            className={`text-[9.5px] font-bold uppercase leading-tight tracking-[0.16em] ${
              heroFill === "accent" ? "text-on-accent" : "text-mute3"
            }`}
          >
            {hero.label}
          </span>
          <span
            style={fitVars(hero.value)}
            className="whitespace-nowrap font-display text-[length:clamp(14px,var(--fit),25px)] leading-none tracking-[-0.025em] md:text-[length:clamp(14px,var(--fit),30px)]"
          >
            {hero.value}
          </span>
          {hero.note ? (
            <span
              className={`text-[11px] leading-snug ${heroFill === "accent" ? "text-on-accent" : "text-mute3"}`}
            >
              {hero.note}
            </span>
          ) : null}
        </div>

        {items.map((item) => {
          const body = (
            <>
              <span className="text-[9.5px] font-bold uppercase leading-tight tracking-[0.16em] text-mute2">
                {item.label}
              </span>
              <span
                style={fitVars(item.value)}
                className={`whitespace-nowrap font-display text-[length:clamp(14px,var(--fit),21px)] leading-none tracking-[-0.02em] md:text-[length:clamp(14px,var(--fit),23px)] ${
                  TONE_CLASS[item.tone ?? "default"]
                }`}
              >
                {item.value}
              </span>
              {item.note ? <span className="text-[11px] leading-snug text-mute">{item.note}</span> : null}
            </>
          );
          const interactive = "text-left transition-colors hover:bg-sand/50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink";
          if (item.href) {
            return (
              <Link key={item.label} href={item.href} className={`${CELL} ${interactive}`}>
                {body}
              </Link>
            );
          }
          if (item.onActivate) {
            return (
              <button key={item.label} type="button" onClick={item.onActivate} className={`${CELL} ${interactive}`}>
                {body}
              </button>
            );
          }
          return (
            <div key={item.label} className={CELL}>
              {body}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * A plain (no hero) band of the same shape — the design's second, smaller
 * "TRADING" strip under the main KPI band.
 */
export function KpiStrip({
  items,
  minColumn = "150px",
  minColumnMd = "170px",
}: {
  items: KpiItem[];
  minColumn?: string;
  minColumnMd?: string;
}) {
  return (
    <div className="overflow-hidden border-[1.5px] border-line bg-paper">
      <div
        className="kpi-band -ml-[1.5px] -mt-[1.5px]"
        style={
          {
            "--kpi-min": minColumn,
            "--kpi-min-md": minColumnMd,
          } as React.CSSProperties
        }
      >
        {items.map((item) => {
          const cell = "@container flex flex-col gap-2 border-l-[1.5px] border-t-[1.5px] border-line p-4 md:p-[18px]";
          const body = (
            <>
              <span className="text-[9.5px] font-bold uppercase leading-tight tracking-[0.16em] text-mute2">
                {item.label}
              </span>
              <span
                style={fitVars(item.value)}
                className={`whitespace-nowrap font-display text-[length:clamp(14px,var(--fit),19px)] leading-none tracking-[-0.02em] md:text-[length:clamp(14px,var(--fit),21px)] ${
                  TONE_CLASS[item.tone ?? "default"]
                }`}
              >
                {item.value}
              </span>
              {item.note ? <span className="text-[11px] leading-snug text-mute">{item.note}</span> : null}
            </>
          );
          return item.href ? (
            <Link
              key={item.label}
              href={item.href}
              className={`${cell} transition-colors hover:bg-sand/50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink`}
            >
              {body}
            </Link>
          ) : (
            <div key={item.label} className={cell}>
              {body}
            </div>
          );
        })}
      </div>
    </div>
  );
}
