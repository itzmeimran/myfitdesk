/**
 * The MyFitDesk mark and wordmark. `surface` is the background it sits on:
 * `dark` (default: the sign-in header, the marketing footer) uses paper
 * bookends and a paper "MYFIT"; `light` swaps those to ink for the cream
 * marketing header.
 */
export function BrandLockup({
  className = "",
  surface = "dark",
}: {
  className?: string;
  surface?: "dark" | "light";
}) {
  const bar = surface === "light" ? "fill-ink" : "fill-paper";
  return (
    <div role="img" aria-label="MyFitDesk" className={`flex items-center gap-2.5 ${className}`}>
      <svg viewBox="0 0 100 100" aria-hidden="true" className="h-7 w-7 shrink-0">
        <rect x="6" y="28" width="18" height="44" className={bar} />
        <rect x="76" y="28" width="18" height="44" className={bar} />
        <rect x="24" y="43" width="52" height="14" className="fill-accent" />
      </svg>
      <span aria-hidden="true" className="font-display text-xl tracking-[-0.01em]">
        <span className={surface === "light" ? "text-ink" : "text-paper"}>MYFIT</span>
        <span className="text-accent">DESK</span>
      </span>
    </div>
  );
}
