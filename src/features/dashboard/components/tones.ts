/**
 * The four status tones the dashboard uses. Every class is spelled out in full
 * so Tailwind can see it; build nothing from fragments.
 */
export type DashTone = "ok" | "ink" | "caution" | "alert";

export const TONE = {
  ok: {
    text: "text-ok",
    bar: "bg-ok",
    dot: "bg-ok",
    border: "border-ok-line",
    bg: "bg-ok-bg",
    hoverBorder: "hover:border-ok",
  },
  ink: {
    text: "text-ink",
    bar: "bg-ink",
    dot: "bg-ink",
    border: "border-line",
    bg: "bg-paper",
    hoverBorder: "hover:border-ink",
  },
  caution: {
    text: "text-caution",
    bar: "bg-caution",
    dot: "bg-caution",
    border: "border-caution-line",
    bg: "bg-caution-bg",
    hoverBorder: "hover:border-caution",
  },
  alert: {
    text: "text-accent",
    bar: "bg-accent",
    dot: "bg-accent",
    border: "border-alert-line",
    bg: "bg-alert-bg",
    hoverBorder: "hover:border-accent",
  },
} as const satisfies Record<DashTone, Record<string, string>>;
