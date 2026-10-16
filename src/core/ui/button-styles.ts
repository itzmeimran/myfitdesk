/**
 * The one source of truth for how a button looks.
 *
 * `buttonClasses()` builds the class string for the four action variants —
 * primary (accent fill), secondary (bordered), text (no box) and danger
 * (bordered, accent) — in two sizes. The `<Button>` component
 * (`@/components/Button`) is what almost every call site should use; this
 * module exists so that component, `SubmitButton`, `AsyncButton` and the rare
 * non-React caller all read the same classes instead of keeping copies.
 *
 * Sizing is a prop (`size`), never a class override. The repo has no
 * `tailwind-merge`, and Tailwind v4 resolves two conflicting utilities by CSS
 * order rather than by their order in the string, so
 * `${BTN_SECONDARY} min-h-[38px]` never reliably did what it looked like it
 * did. Callers may still add *layout* classes (`w-full`, `flex-1`,
 * `self-start`, `sm:min-w-[150px]`) — those don't collide with anything here.
 */

/** Appended to every button treatment, so keyboard focus is always visible.
 * Only form-field-shaped controls (Select, inputs) had an explicit
 * `focus-visible` ring before this; a plain `<button>` relied on whatever
 * the browser's own default outline looked like, which is inconsistent and
 * easy to lose against a bordered button. `outline-offset-2` keeps the ring
 * outside a button's own 1.5px border instead of overlapping it. */
export const FOCUS_RING = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

export type ButtonVariant = "primary" | "secondary" | "text" | "danger" | "ink";
export type ButtonSize = "md" | "sm";

/** What `SubmitButton`/`AsyncButton` always had: centred icon + label, the
 * press animation, the disabled treatment, the focus ring. Used on its own
 * when no `variant` is given, so call sites that still bring their own look
 * render exactly as they did before. */
const STRUCTURE = `press-scale inline-flex items-center justify-center disabled:pointer-events-none disabled:opacity-60 ${FOCUS_RING}`;

/** `STRUCTURE` plus what every *variant* shares. */
export const BUTTON_BASE = `${STRUCTURE} flex-shrink-0 font-bold transition-colors`;

const SIZE: Record<ButtonSize, string> = {
  /** 44px — the touch-target minimum. */
  md: "min-h-[44px] gap-2 text-[12.5px]",
  /** 34px — a section header's own trailing action, a dense row. */
  sm: "min-h-[34px] gap-1.5 text-[11px]",
};

const VARIANT: Record<ButtonVariant, Record<ButtonSize, string>> = {
  primary: {
    md: "border-none bg-accent px-5 text-paper hover:bg-ink",
    sm: "border-none bg-accent px-3.5 text-paper hover:bg-ink",
  },
  secondary: {
    md: "border-[1.5px] border-line bg-paper px-4 text-ink hover:border-ink",
    sm: "border-[1.5px] border-line bg-paper px-3 text-mute hover:border-ink hover:text-ink",
  },
  /** Ink fill with the highlight-yellow label — the subscription card's
   * "Choose a plan" action, which has to read as the card's one decision. */
  ink: {
    md: "border-none bg-ink px-5 text-hi hover:bg-accent hover:text-paper",
    sm: "border-none bg-ink px-3.5 text-hi hover:bg-accent hover:text-paper",
  },
  danger: {
    md: "border-[1.5px] border-accent/40 bg-transparent px-4 text-accent hover:bg-accent/8",
    sm: "border-[1.5px] border-accent/40 bg-transparent px-3 text-accent hover:bg-accent/8",
  },
  text: {
    md: "border-none bg-transparent px-2 text-accent underline-offset-4 hover:text-ink hover:underline",
    sm: "border-none bg-transparent px-1.5 text-accent underline-offset-4 hover:text-ink hover:underline",
  },
};

export function buttonClasses({
  variant,
  size = "md",
  fullWidth = false,
}: {
  /** Omit for the structural base only — `SubmitButton`/`AsyncButton` call
   * sites that still bring their own look use this until they're migrated. */
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
}): string {
  const parts = variant ? [BUTTON_BASE, SIZE[size], VARIANT[variant][size]] : [STRUCTURE];
  if (fullWidth) parts.push("w-full");
  return parts.join(" ");
}

/** Square icon-only buttons (`<IconButton>`): one 38px box, secondary or
 * danger tint. */
export const ICON_BUTTON_BASE = `press-scale inline-flex h-[38px] w-[38px] flex-shrink-0 items-center justify-center border-[1.5px] transition-colors disabled:pointer-events-none disabled:opacity-60 ${FOCUS_RING}`;

export const ICON_BUTTON_VARIANT = {
  dark: "border-inkline bg-transparent text-paper hover:border-paper focus-visible:outline-paper",
  secondary: "border-line bg-paper text-mute hover:border-ink hover:text-ink",
  danger: "border-accent/40 bg-transparent text-accent hover:bg-accent/8",
} as const;
