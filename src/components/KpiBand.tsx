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
};

const TONE_CLASS: Record<KpiTone, string> = {
  default: "",
  accent: "text-accent",
  positive: "text-[#0a8a6f]",
};

const CELL = "flex flex-col gap-2.5 border-l-[1.5px] border-t-[1.5px] border-line p-4 md:p-5";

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
        className="kpi-band -ml-[1.5px] -mt-[1.5px] grid"
        style={
          {
            "--kpi-min": minColumn,
            "--kpi-min-md": minColumnMd,
          } as React.CSSProperties
        }
      >
        <div className={`${CELL} ${heroFill === "accent" ? "bg-accent text-paper" : "bg-ink text-paper"}`}>
          <span
            className={`text-[9.5px] font-bold uppercase leading-tight tracking-[0.16em] ${
              heroFill === "accent" ? "text-on-accent" : "text-mute3"
            }`}
          >
            {hero.label}
          </span>
          <span className="font-display text-[25px] leading-none tracking-[-0.025em] md:text-[30px]">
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
          const Tag = item.onActivate ? "button" : "div";
          return (
          <Tag key={item.label} type={item.onActivate ? "button" : undefined} onClick={item.onActivate} className={`${CELL} ${item.onActivate ? "text-left transition-colors hover:bg-sand/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink" : ""}`}>
            <span className="text-[9.5px] font-bold uppercase leading-tight tracking-[0.16em] text-mute2">
              {item.label}
            </span>
            <span
              className={`font-display text-[21px] leading-none tracking-[-0.02em] md:text-[23px] ${
                TONE_CLASS[item.tone ?? "default"]
              }`}
            >
              {item.value}
            </span>
            {item.note ? <span className="text-[11px] leading-snug text-mute">{item.note}</span> : null}
          </Tag>
        );})}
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
        className="kpi-band -ml-[1.5px] -mt-[1.5px] grid"
        style={
          {
            "--kpi-min": minColumn,
            "--kpi-min-md": minColumnMd,
          } as React.CSSProperties
        }
      >
        {items.map((item) => (
          <div
            key={item.label}
            className="flex flex-col gap-2 border-l-[1.5px] border-t-[1.5px] border-line p-4 md:p-[18px]"
          >
            <span className="text-[9.5px] font-bold uppercase leading-tight tracking-[0.16em] text-mute2">
              {item.label}
            </span>
            <span
              className={`font-display text-[19px] leading-none tracking-[-0.02em] md:text-[21px] ${
                TONE_CLASS[item.tone ?? "default"]
              }`}
            >
              {item.value}
            </span>
            {item.note ? <span className="text-[11px] leading-snug text-mute">{item.note}</span> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
