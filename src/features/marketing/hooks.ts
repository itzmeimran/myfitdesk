"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReduced(onChange: () => void) {
  const query = window.matchMedia(REDUCED_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** True when the visitor asked for less motion. Server render assumes motion. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReduced,
    () => window.matchMedia(REDUCED_QUERY).matches,
    () => false,
  );
}

/** Calls `callback` every `ms` while `active`; the latest closure always runs. */
export function useInterval(callback: () => void, ms: number, active = true) {
  const saved = useRef(callback);
  useEffect(() => {
    saved.current = callback;
  });
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => saved.current(), ms);
    return () => clearInterval(id);
  }, [ms, active]);
}

/** Flips to true the first time the element is at least `threshold` visible. */
export function useInView<T extends Element>(threshold = 0.25) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (!("IntersectionObserver" in window)) {
      const id = requestAnimationFrame(() => setSeen(true));
      return () => cancelAnimationFrame(id);
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { threshold },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [seen, threshold]);
  return [ref, seen] as const;
}

/**
 * 0 → 1 over `durationMs` once `active` turns true (after `delayMs`), driven
 * by requestAnimationFrame. Jumps straight to 1 under reduced motion.
 */
export function useProgress(active: boolean, durationMs: number, delayMs = 0): number {
  const reduced = usePrefersReducedMotion();
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    if (reduced) {
      raf = requestAnimationFrame(() => setValue(1));
      return () => cancelAnimationFrame(raf);
    }
    const start = performance.now() + delayMs;
    const step = (now: number) => {
      const next = Math.min(1, Math.max(0, (now - start) / durationMs));
      setValue(next);
      if (next < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [active, reduced, durationMs, delayMs]);
  return value;
}

/** The element's content-box width in px, kept current by a ResizeObserver. */
export function useElementWidth<T extends Element>(initial: number) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export const easeOutCubic = (p: number) => 1 - Math.pow(1 - p, 3);
export const inr = (value: number) => "₹" + Math.round(value).toLocaleString("en-IN");
export const lakh = (value: number) => "₹" + (value / 100000).toFixed(2) + "L";
