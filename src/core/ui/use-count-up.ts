"use client";

import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

/**
 * Entrance-animation helpers for cards that count their figures up as they
 * arrive. Both respect `prefers-reduced-motion` and degrade to "just show the
 * value": server rendering, no JS and reduced motion all see the final number.
 */

/**
 * Counts a whole number up to `target`. The first time it runs (once `active`,
 * i.e. once the card has scrolled into view) it counts from zero after
 * `delayMs`, so a row of cards lands in step with its staggered entrance; after
 * that a changed target counts from the figure on screen.
 */
export function useCountUp(target: number | null, active: boolean, delayMs = 0): number | null {
  const [shown, setShown] = useState<number | null>(target);
  const shownRef = useRef<number | null>(target);
  const introDone = useRef(false);

  useEffect(() => {
    if (target == null || !active) return;
    const intro = !introDone.current;
    const from = intro ? 0 : (shownRef.current ?? target);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (from === target || reduce) {
      introDone.current = true;
      shownRef.current = target;
      const frame = requestAnimationFrame(() => setShown(target));
      return () => cancelAnimationFrame(frame);
    }
    const duration = intro ? 1000 : 450;
    const start = performance.now() + (intro ? delayMs : 0);
    let frame = 0;
    const tick = (now: number) => {
      if (now < start) {
        // Hold on the starting figure while the card's entrance is still delayed.
        shownRef.current = from;
        setShown(from);
        frame = requestAnimationFrame(tick);
        return;
      }
      const k = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - k, 3);
      const value = Math.round(from + (target - from) * eased);
      shownRef.current = value;
      setShown(value);
      if (k < 1) frame = requestAnimationFrame(tick);
      else introDone.current = true;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, active, delayMs]);

  return shown;
}

/**
 * True once the element has scrolled into view, and stays true. On a phone the
 * cards stack, so most are below the fold on first paint; starting their
 * entrance only when they arrive means it is seen rather than finished
 * off-screen. Without IntersectionObserver it is simply true.
 */
export function useSeen<T extends Element>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      const frame = requestAnimationFrame(() => setSeen(true));
      return () => cancelAnimationFrame(frame);
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { threshold: 0.12 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, seen];
}
