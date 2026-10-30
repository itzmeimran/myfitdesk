"use client";

import { useEffect } from "react";

/**
 * Smooth in-page anchor jumps (the header and footer section links) for the
 * landing page only. `scroll-behavior` is a root-element property, so it is
 * set on mount and removed on unmount instead of living in the global
 * stylesheet, where it would also slow every other page's scrolling.
 */
export function SmoothScroll() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const root = document.documentElement;
    root.style.scrollBehavior = "smooth";
    return () => {
      root.style.scrollBehavior = "";
    };
  }, []);
  return null;
}
