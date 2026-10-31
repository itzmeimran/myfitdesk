"use client";

import { useEffect, useState } from "react";

/**
 * A figure that counts up to its value when it first appears, easing out over
 * `duration` ms. It renders the final value on the server and on the first
 * client paint, so no-JS and reduced-motion users see the real number, and
 * only then restarts from zero to animate.
 *
 * Pass `format` for anything other than a plain count (currency, percent).
 * It is called with the in-between value on every frame.
 */
export function AnimatedNumber({
  value,
  format = (n) => Math.round(n).toLocaleString("en-IN"),
  duration = 900,
  delay = 200,
}: {
  value: number;
  format?: (n: number) => string;
  duration?: number;
  delay?: number;
}) {
  const [shown, setShown] = useState(value);

  useEffect(() => {
    // Reduced motion keeps the final value it rendered with. The first frame
    // below drops to zero (the delay holds it there), which is the restart.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const start = performance.now() + delay;
    const step = (t: number) => {
      const p = Math.max(0, Math.min(1, (t - start) / duration));
      setShown(value * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration, delay]);

  return <span className="tabular-nums">{format(shown)}</span>;
}
