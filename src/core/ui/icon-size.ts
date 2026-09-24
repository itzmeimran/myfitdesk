/**
 * The two icon sizes this app uses, in px.
 *
 * `ICON_SIZE.button` (15) sits with the 10.5–13px button labels without
 * out-weighing them; `ICON_SIZE.nav` (18) is the slightly larger navigation
 * size. Pass one of these rather than a literal, so similar controls can't
 * drift to different sizes. Spacing between an icon and its label is always
 * Tailwind's `gap-2` (8px) — see `ButtonLabel`, which applies it centrally.
 *
 * Deliberately its own module, separate from `icons.ts`. `icons.ts` carries
 * a "use client" directive (see the note at the top of that file), which
 * turns *every* export of it into a client reference — a Server Component
 * importing a plain value from such a module gets a reference proxy, not
 * the object, and `ICON_SIZE.button` would read as `undefined` at request
 * time with no build or type error. That exact shape of bug is already
 * recorded in CLAUDE.md (the `NAV_ITEMS.map is not a function` case), so
 * the one non-component value lives here instead, where Server Components
 * can read it for real.
 */
export const ICON_SIZE = {
  button: 15,
  nav: 18,
  /** Small enough to sit inline in an uppercase status badge without
   * out-weighing its 10–10.5px label. */
  badge: 11,
} as const;
