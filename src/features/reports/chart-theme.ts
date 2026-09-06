/**
 * The chart palette, and the one place it is defined.
 *
 * These four hues are the app's "Clay & Rust" identity re-stepped until a
 * categorical validator passed them against the `--paper` (#f7f2ea) chart
 * surface: every slot sits inside the OKLCH lightness band (0.43–0.77),
 * clears the chroma floor (C ≥ 0.10), and the worst pair separates by
 * ΔE 10.6 under deuteranopia / 17.8 under normal vision — measured on the
 * all-pairs list, not just neighbours, so a donut (where any two arcs can
 * touch) is as safe as a bar chart.
 *
 * Slot 3 (#c98a12) sits at 2.64:1 against the surface rather than 3:1. That
 * is a documented relief case, not an oversight: it is legal only because
 * every chart in this feature also ships **visible labels and a table
 * view**, so no value is reachable through that fill alone. If a future
 * chart drops its table view, this slot has to be re-stepped first.
 *
 * Rules that hold everywhere they are used:
 *  - hues are assigned in fixed slot order and never cycled. A fifth
 *    category folds into "Other" rather than inventing a colour.
 *  - colour follows the *entity*, never its rank, so filtering a series out
 *    never repaints the survivors.
 *  - text never wears a series colour; the swatch beside it carries the
 *    identity.
 *
 * Light-mode only, deliberately: this application has a single theme (see
 * globals.css — the dark-mode work in this repo is email-client defence,
 * not an app theme). If a dark app theme is ever added, these need
 * re-validating against that surface rather than being flipped.
 */

export const CHART_SURFACE = "#f7f2ea";

/** Fixed categorical order. Index 0 is the default single-series hue. */
export const CATEGORICAL = ["#bf3b15", "#0a8a6f", "#c98a12", "#6d4bb5"] as const;

/** Recessive chrome — gridlines, axis text, the previous-period reference
 * line. One step off the surface, never competing with the data. */
export const CHART_GRID = "#e4dacb";
export const CHART_AXIS_TEXT = "#8a7e73";
export const CHART_REFERENCE = "#b3a99d";

/**
 * Payment status is a *state*, not an identity, so it gets its own reserved
 * mapping rather than borrowing categorical slot N. Every status mark in
 * this feature is drawn with a written label beside it — colour alone never
 * carries the meaning.
 */
export const STATUS_COLOR: Record<string, string> = {
  succeeded: "#0a8a6f",
  pending_confirmation: "#c98a12",
  refunded: "#6d4bb5",
  cancelled: "#bf3b15",
};

/** Stable colour for a slice, by its position in the (entity-ordered)
 * series — folds anything past slot 4 onto the muted "Other" tone rather
 * than generating a hue. */
export function seriesColor(index: number): string {
  return CATEGORICAL[index] ?? CHART_REFERENCE;
}
