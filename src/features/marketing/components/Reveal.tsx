"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { usePrefersReducedMotion } from "../hooks";

/**
 * Fades and lifts its children in the first time they scroll into view.
 *
 * Content is visible in the server HTML and for anyone with scripting off or
 * reduced motion on: only an element that is *below the fold at mount* is
 * hidden (it is off-screen anyway) and then revealed, so nothing flashes and
 * nothing depends on this component to be readable.
 */
export function Reveal({
  delay = 0,
  className = "",
  style,
  children,
}: {
  /** Milliseconds to wait after becoming visible; stagger siblings with it. */
  delay?: number;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState(false);
  const reduced = usePrefersReducedMotion();

  useEffect(() => {
    const el = ref.current;
    if (!el || reduced || !("IntersectionObserver" in window)) return;
    if (el.getBoundingClientRect().top < window.innerHeight) return;
    const arm = requestAnimationFrame(() => setHidden(true));
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setHidden(false);
          observer.disconnect();
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -40px 0px" },
    );
    observer.observe(el);
    return () => {
      cancelAnimationFrame(arm);
      observer.disconnect();
    };
  }, [reduced]);

  return (
    <div
      ref={ref}
      className={className}
      style={{
        ...style,
        opacity: hidden ? 0 : 1,
        transform: hidden ? "translateY(18px)" : "none",
        transition: `opacity .7s ease ${delay}ms, transform .8s cubic-bezier(.2,.7,.2,1) ${delay}ms`,
      }}
    >
      {children}
    </div>
  );
}
