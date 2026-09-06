"use client";

import { useEffect, useState, type RefObject } from "react";

/**
 * The rendered width of an element, tracked through resize.
 *
 * SVG charts here are drawn at real pixel coordinates rather than being
 * scaled with `preserveAspectRatio` — scaling a viewBox stretches the
 * 2px strokes and the type along with the geometry, which is exactly how a
 * chart ends up unreadable on a phone. Measuring instead means every mark
 * keeps its specified thickness at any width, and label density can be
 * decided from the space actually available.
 *
 * Starts at 0 and renders nothing until the first measurement, so the
 * server and the first client paint agree (no hydration mismatch from a
 * guessed width).
 */
export function useElementWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const update = () => setWidth(element.clientWidth);
    update();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }

    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  return width;
}
