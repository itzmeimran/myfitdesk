export type BadgeTone = "success" | "warning" | "danger" | "neutral";

const TONE_CLASS: Record<BadgeTone, string> = {
  success: "border-positive/45 text-positive",
  warning: "border-warning/50 text-warning",
  danger: "border-accent/40 text-accent",
  neutral: "border-line text-mute",
};

/**
 * A small status label — "Approved", "Scheduled", "Failed". Colour is never
 * the only signal: the word always carries the meaning, the tone only
 * reinforces it. Inventory, Reports and the WhatsApp Templates tab each
 * hand-rolled this same bordered uppercase chip with slightly different
 * colours; new screens should use this instead.
 */
export function Badge({
  tone = "neutral",
  children,
  className = "",
}: {
  tone?: BadgeTone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex flex-shrink-0 items-center gap-1 whitespace-nowrap border-[1.5px] px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.1em] ${TONE_CLASS[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
