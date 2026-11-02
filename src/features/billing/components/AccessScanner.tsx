"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * The live entry panel on the Smart Access plan card ("Change Plan Cards"
 * design, 1a). Purely illustrative — it cycles face, fingerprint and RFID card
 * through a scan, a match and an unlocked door so an owner can see what the
 * plan does. It shows no member data and reads nothing from the gym.
 *
 * Each method runs three beats (scanning, matched, door unlocked) of 1.5s
 * before the next method takes over. Under `prefers-reduced-motion` it holds
 * on the finished state of the first method instead of cycling.
 */

type Method = "face" | "finger" | "card";

const METHODS: { id: Method; label: string; scanning: string }[] = [
  { id: "face", label: "FACE", scanning: "Scanning face…" },
  { id: "finger", label: "FINGERPRINT", scanning: "Reading fingerprint…" },
  { id: "card", label: "RFID CARD", scanning: "Reading card…" },
];

const BEAT_MS = 1500;
const LABEL_TRACKING = "tracking-[0.14em]";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function AccessScanner() {
  const [tick, setTick] = useState(0);
  const still = useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => false,
  );

  useEffect(() => {
    if (still) return;
    const timer = setInterval(() => setTick((t) => t + 1), BEAT_MS);
    return () => clearInterval(timer);
  }, [still]);

  const method = METHODS[Math.floor(tick / 3) % METHODS.length];
  const beat = still ? 2 : tick % 3;
  const percent = [34, 68, 100][beat];

  return (
    <div className="flex items-center gap-4 border border-caution-line bg-[#fffaf0] p-4" aria-live="off">
      <div
        aria-hidden
        className="relative h-[72px] w-[72px] flex-shrink-0 overflow-hidden bg-[radial-gradient(#e6d6b6_1px,transparent_1.2px)] [background-size:8px_8px]"
      >
        {/* key={method.id} re-mounts the glyph so its entrance and loops restart. */}
        {method.id === "face" ? <FaceGlyph key="face" /> : null}
        {method.id === "finger" ? <FingerGlyph key="finger" /> : null}
        {method.id === "card" ? <CardGlyph key="card" /> : null}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className={`text-[11px] leading-snug font-semibold uppercase text-mute ${LABEL_TRACKING}`}>
          Entry · Main door · {method.label}
        </p>
        {beat === 0 ? (
          <p className="flex items-center gap-2 text-[14px] font-semibold text-caution">
            <span className="pc-blink-slow h-2 w-2 rounded-full bg-[#e2a33a]" />
            {method.scanning}
          </p>
        ) : null}
        {beat === 1 ? (
          <p className="flex items-center gap-2 text-[14px] font-semibold text-ink">
            <span className="h-2 w-2 rounded-full bg-ok" />
            Matched · Member active
          </p>
        ) : null}
        {beat === 2 ? (
          <p className="flex items-center gap-2 text-[14px] font-semibold text-ok">
            <span className="pc-pulse h-2 w-2 rounded-full bg-ok" />
            Door unlocked · Checked in
          </p>
        ) : null}
        <div className="h-[3px] overflow-hidden bg-[#efe2c6]">
          <div
            className="h-full bg-accent transition-[width] duration-500 ease-out motion-reduce:transition-none"
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>
    </div>
  );
}

const CORNERS = [
  "left-0 top-0 border-l-2 border-t-2 origin-top-left",
  "right-0 top-0 border-r-2 border-t-2 origin-top-right",
  "bottom-0 left-0 border-b-2 border-l-2 origin-bottom-left",
  "bottom-0 right-0 border-b-2 border-r-2 origin-bottom-right",
];

const FACE_DOTS: { top: number; left: number; delay: string }[] = [
  { top: 29, left: 28, delay: "0.1s" },
  { top: 29, left: 40, delay: "0.25s" },
  { top: 35, left: 34, delay: "0.4s" },
  { top: 42, left: 30, delay: "0.55s" },
  { top: 42, left: 38, delay: "0.7s" },
];

function FaceGlyph() {
  return (
    <div className="pc-icon-in absolute inset-0">
      {CORNERS.map((corner) => (
        <span key={corner} className={`pc-lock-on absolute h-3.5 w-3.5 border-accent ${corner}`} />
      ))}
      <svg
        viewBox="0 0 24 24"
        width="40"
        height="40"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        className="absolute left-4 top-4 text-caution"
      >
        <path d="M12 3c-3.3 0-5.5 2.6-5.5 6.2 0 3.9 2.4 7.3 5.5 7.3s5.5-3.4 5.5-7.3C17.5 5.6 15.3 3 12 3z" />
        <path d="M10.2 13c1 .8 2.6.8 3.6 0" />
        <path d="M5 21c1.3-2.4 4-3.6 7-3.6s5.7 1.2 7 3.6" />
      </svg>
      {FACE_DOTS.map((dot) => (
        <span
          key={`${dot.top}-${dot.left}`}
          className="pc-dot-pop absolute h-1 w-1 rounded-full bg-accent"
          style={{ top: dot.top, left: dot.left, animationDelay: dot.delay }}
        />
      ))}
      <span className="pc-scan-line absolute inset-x-1.5 h-0.5 bg-accent shadow-[0_0_10px_2px_rgba(192,57,26,0.45)]" />
    </div>
  );
}

const FINGER_PATHS = [
  "M6.5 7.5A7 7 0 0 1 19 11.5v1.5",
  "M5 11.5c0 3 .6 5.6 1.8 7.8",
  "M8.5 11.5a3.5 3.5 0 0 1 7 0v1c0 2.6.5 4.8 1.4 6.6",
  "M12 11.5v1.5c0 3 .7 5.6 2 7.6",
  "M9 21c-.9-2-1.4-4.4-1.4-7",
];

function FingerGlyph() {
  return (
    <div className="pc-icon-in absolute inset-0 flex items-center justify-center">
      <span className="pc-ripple absolute inset-1 rounded-full border-[1.5px] border-gold-line" />
      <div className="relative flex h-14 w-14 items-center justify-center rounded-full bg-[#f5e7c8]">
        <svg viewBox="0 0 24 24" width="38" height="38" fill="none" stroke="#d9c39a" strokeWidth="1.5" strokeLinecap="round" className="absolute">
          {FINGER_PATHS.map((d) => (
            <path key={d} d={d} />
          ))}
        </svg>
        <svg viewBox="0 0 24 24" width="38" height="38" fill="none" strokeWidth="1.7" strokeLinecap="round" className="pc-fill-up absolute stroke-accent">
          {FINGER_PATHS.map((d) => (
            <path key={d} d={d} />
          ))}
        </svg>
      </div>
    </div>
  );
}

function CardGlyph() {
  return (
    <div className="pc-icon-in absolute inset-0">
      <div className="absolute left-1.5 top-3.5 flex h-11 w-[22px] items-center justify-center border-[1.5px] border-[#c9b48c] bg-[#f5e7c8]">
        <span className="pc-blink h-1.5 w-1.5 rounded-full bg-accent" />
      </div>
      <span className="pc-wave absolute left-[30px] top-6 h-6 w-3 rounded-r-[24px] border-2 border-l-0 border-accent" />
      <span
        className="pc-wave absolute left-[30px] top-[18px] h-9 w-5 rounded-r-[36px] border-2 border-l-0 border-accent"
        style={{ animationDelay: "0.2s" }}
      />
      <div className="pc-tap-in absolute right-0.5 top-[22px] h-5 w-[30px] border-[1.5px] border-caution bg-card shadow-[0_4px_10px_-4px_rgba(138,90,15,0.5)]">
        <span className="absolute left-1 top-[5px] h-1.5 w-[7px] bg-gold-line" />
        <span className="absolute bottom-[3px] left-1 h-[1.5px] w-[18px] bg-[#c9b48c]" />
      </div>
    </div>
  );
}
