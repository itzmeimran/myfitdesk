/** Shared class strings for the Settings screens (the Settings design's type
 * and control sizes: 13px labels, 15px values, 44px controls). */

export const fieldLabel = "text-[13px] text-mute";
export const fieldHint = "text-[13px] leading-relaxed text-mute [text-wrap:pretty]";

export const fieldInput = (hasError = false) =>
  `h-11 w-full min-w-0 border-[1.5px] bg-paper px-3 text-[15px] text-ink outline-none transition-colors focus:border-ink ${
    hasError ? "border-accent" : "border-line"
  }`;

export const fieldTextarea = (hasError = false) =>
  `w-full min-w-0 resize-none border-[1.5px] bg-paper px-3 py-2.5 text-[15px] leading-relaxed text-ink outline-none transition-colors focus:border-ink ${
    hasError ? "border-accent" : "border-line"
  }`;

/** Full width on a phone, content-width from `sm`. */
export const primaryButton =
  "press-scale inline-flex min-h-[44px] w-full items-center justify-center bg-ink px-[18px] text-[14px] font-medium text-paper transition-colors hover:bg-ink2 disabled:pointer-events-none disabled:opacity-60 sm:w-auto sm:self-start";

export const outlineButton =
  "press-scale inline-flex min-h-[44px] w-full items-center justify-center gap-2 border-[1.5px] border-ink px-[18px] text-[14px] font-medium text-ink transition-colors hover:bg-ink hover:text-paper disabled:pointer-events-none disabled:opacity-60 sm:w-auto sm:self-start";

export const errorBox = "border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[13px] font-medium text-accent";
export const okText = "text-[13px] font-bold text-positive";
