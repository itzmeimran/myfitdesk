"use client";

import type { ButtonHTMLAttributes } from "react";
import { ICON_SIZE } from "@/core/ui/icon-size";
import type { IconType } from "@/core/ui/icons";
import { ICON_BUTTON_BASE, ICON_BUTTON_VARIANT } from "@/core/ui/button-styles";

/**
 * A square, icon-only button. `label` is required and becomes both the
 * accessible name and the hover tooltip — an icon with no words has to say
 * what it does to anyone who can't see it. Use `Button` whenever there is
 * room for a text label.
 */
export function IconButton({
  icon: Icon,
  label,
  variant = "secondary",
  className,
  type = "button",
  ...rest
}: {
  icon: IconType;
  label: string;
  variant?: keyof typeof ICON_BUTTON_VARIANT;
  /** Layout only. */
  className?: string;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "className" | "aria-label">) {
  return (
    <button
      {...rest}
      type={type}
      aria-label={label}
      title={label}
      className={[ICON_BUTTON_BASE, ICON_BUTTON_VARIANT[variant], className].filter(Boolean).join(" ")}
    >
      <Icon size={ICON_SIZE.button} aria-hidden />
    </button>
  );
}
