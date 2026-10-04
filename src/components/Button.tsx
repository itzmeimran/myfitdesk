"use client";

import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";
import type { IconType } from "@/core/ui/icons";
import { buttonClasses, type ButtonSize, type ButtonVariant } from "@/core/ui/button-styles";
import { ButtonLabel } from "./ButtonLabel";
import { PendingLink } from "./NavigationPending";

/**
 * The icon rule: **a button with a look always has an icon, and the icon
 * says what the label says** — Save is the disk, Cancel the X, Delete the
 * bin, Export the download arrow. Enforced by the type: give a `variant` and
 * `icon` is required, so an icon-less styled button doesn't compile. Whether
 * the icon *matches* is a judgement; pick it from `@/core/ui/icons` by the
 * action it names, and add an alias there if none fits.
 *
 * The second arm is only for `SubmitButton`/`AsyncButton` call sites that
 * still bring their own look and haven't been migrated yet. For a
 * square icon-only control use `IconButton`, whose label is its `aria-label`.
 */
export type ButtonLook =
  | {
      /** `primary` (accent fill) is the one main action on a screen or sheet;
       * `secondary` (bordered) is everything beside it; `text` is a quiet
       * inline action; `danger` is a destructive one. */
      variant: ButtonVariant;
      /** A semantic alias from `@/core/ui/icons`, shown *before* the label —
       * on a `<button>` and on a link alike. */
      icon: IconType;
    }
  | { variant?: undefined; icon?: IconType };

type CommonProps = ButtonLook & {
  size?: ButtonSize;
  fullWidth?: boolean;
  /** `end` puts the icon after the label — for a pager's "Next →" only. */
  iconPosition?: "start" | "end";
  /** Shows a spinner in the icon slot and disables the button. */
  pending?: boolean;
  /** Label shown while `pending`; the button keeps its width and icon column. */
  pendingLabel?: string;
  /** Layout only — `flex-1`, `self-start`, `sm:min-w-[150px]`. Never colour,
   * height or padding: use `variant` and `size`. */
  className?: string;
  children: ReactNode;
};

/** The look props, for a component that renders a `Button` as its trigger
 * (the "Add product" / "Sell" sheets). They pass these straight through
 * instead of accepting a `className` of colours. */
export type ButtonStyleProps = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
};

type NativeButtonProps = CommonProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, keyof CommonProps> & { href?: undefined };

type LinkButtonProps = CommonProps &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, keyof CommonProps | "href"> & {
    href: string;
    /** Render a plain `<a>` (full page load) instead of the app's client-side
     * link. External URLs, `mailto:` and `tel:` always do. */
    native?: boolean;
    /** A link has no `disabled` attribute; this sets `aria-disabled` and
     * swallows the click. */
    disabled?: boolean;
  };

export type ButtonProps = NativeButtonProps | LinkButtonProps;

function isExternal(href: string): boolean {
  return /^(https?:|mailto:|tel:|\/\/)/i.test(href);
}

/**
 * The app's one button. Everything that looks like an action — Save, Cancel,
 * Add member, Download, "View all" — is this, in one of four variants and two
 * sizes (see `button-styles.ts`). Pass `href` and it becomes a link with the
 * identical look; pass `icon` and the icon sits before the label either way.
 *
 * Defaults to `type="button"`: a `<button>` inside a `<form>` with no `type`
 * submits it, which is how a "Cancel" ends up saving.
 *
 * For a form submit that should show its own pending state, use
 * `SubmitButton` (it reads `useFormStatus`); for an imperative async click,
 * `AsyncButton`. Both render this.
 */
export function Button(props: ButtonProps) {
  const { variant, size, fullWidth, icon, iconPosition, pending, pendingLabel, className, children } = props;
  const classes = [buttonClasses({ variant, size, fullWidth }), className].filter(Boolean).join(" ");
  const content = (
    <ButtonLabel icon={icon} pending={pending} iconPosition={iconPosition}>
      {pending && pendingLabel ? pendingLabel : children}
    </ButtonLabel>
  );

  if (props.href !== undefined) {
    const {
      href, native, disabled, onClick, target, rel,
      variant: _v, size: _s, fullWidth: _f, icon: _i, iconPosition: _ip, pending: _p, pendingLabel: _pl, className: _c, children: _ch,
      ...anchorRest
    } = props;
    void [_v, _s, _f, _i, _ip, _p, _pl, _c, _ch];
    const blocked = disabled || pending;
    const shared = {
      ...anchorRest,
      className: `${classes}${blocked ? " pointer-events-none opacity-60" : ""}`,
      "aria-disabled": blocked || undefined,
      "aria-busy": pending || undefined,
      tabIndex: blocked ? -1 : anchorRest.tabIndex,
      onClick: blocked ? (e: React.MouseEvent<HTMLAnchorElement>) => e.preventDefault() : onClick,
    };
    if (native || isExternal(href)) {
      return (
        <a href={href} target={target} rel={target === "_blank" ? (rel ?? "noreferrer") : rel} {...shared}>
          {content}
        </a>
      );
    }
    return (
      <PendingLink href={href} target={target} rel={rel} {...shared}>
        {content}
      </PendingLink>
    );
  }

  const {
    type = "button", disabled,
    variant: _v, size: _s, fullWidth: _f, icon: _i, iconPosition: _ip, pending: _p, pendingLabel: _pl, className: _c, children: _ch,
    ...buttonRest
  } = props;
  void [_v, _s, _f, _i, _ip, _p, _pl, _c, _ch];
  return (
    <button {...buttonRest} type={type} disabled={disabled || pending} aria-busy={pending || undefined} className={classes}>
      {content}
    </button>
  );
}
