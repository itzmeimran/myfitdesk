/**
 * The button treatments the imported Operations design uses across Inventory,
 * Product detail, Expenses and Transactions: one filled accent primary, a
 * bordered secondary, and a bordered destructive.
 *
 * These are plain class strings rather than a `<Button>` component on purpose —
 * every button in this app is already either a `<button>`, a `<Link>`, a
 * `SubmitButton` (form-bound, `useFormStatus`) or an `AsyncButton`, and wrapping
 * four different element types in one component would fight all four. Sharing
 * the classes keeps the treatments identical without changing what any of them
 * renders.
 */
export const BTN_PRIMARY =
  "press-scale flex min-h-[44px] flex-shrink-0 items-center justify-center gap-2 border-none bg-accent px-5 text-[12.5px] font-bold text-paper transition-colors hover:bg-ink disabled:pointer-events-none disabled:opacity-60";

export const BTN_SECONDARY =
  "press-scale flex min-h-[44px] flex-shrink-0 items-center justify-center gap-2 border-[1.5px] border-line bg-paper px-4 text-[12.5px] font-bold text-ink transition-colors hover:border-ink disabled:pointer-events-none disabled:opacity-60";

/** Smaller bordered button, for a section header's own trailing action. */
export const BTN_SECONDARY_SM =
  "press-scale flex min-h-[34px] flex-shrink-0 items-center justify-center gap-1.5 border-[1.5px] border-line bg-paper px-3 text-[11px] font-bold text-mute transition-colors hover:border-ink hover:text-ink disabled:pointer-events-none disabled:opacity-60";

export const BTN_DANGER =
  "press-scale flex min-h-[44px] flex-shrink-0 items-center justify-center gap-2 border-[1.5px] border-accent/40 bg-transparent px-4 text-[12.5px] font-bold text-accent transition-colors hover:bg-accent/8 disabled:pointer-events-none disabled:opacity-60";

/** A square icon-only button matching `BTN_SECONDARY`'s border treatment. */
export const BTN_ICON =
  "flex h-[38px] w-[38px] flex-shrink-0 items-center justify-center border-[1.5px] border-line bg-paper text-mute transition-colors hover:border-ink hover:text-ink";

export const BTN_ICON_DANGER =
  "flex h-[38px] w-[38px] flex-shrink-0 items-center justify-center border-[1.5px] border-accent/40 bg-transparent text-accent transition-colors hover:bg-accent/8";
