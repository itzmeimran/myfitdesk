"use client";

import { useState } from "react";
import { BiometricIcon, CancelIcon, CardTapIcon, ConfirmIcon, FaceScanIcon, type IconType } from "@/core/ui/icons";
import { SCAN_LABEL, SCAN_SEQUENCE, type ScanMethod } from "../content";
import { useInterval } from "../hooks";

const METHOD_ICON: Record<ScanMethod, IconType> = { face: FaceScanIcon, finger: BiometricIcon, card: CardTapIcon };
const LABEL = "text-[11px] font-bold uppercase tracking-[0.14em]";

type Entry = { id: number; name: string; method: ScanMethod; ok: boolean; time: string };
const SEED: Entry[] = [
  { id: -1, name: "Ashley Moore", method: "card", ok: true, time: "7:31 AM" },
  { id: -2, name: "Brandon Hayes", method: "face", ok: true, time: "7:28 AM" },
  { id: -3, name: "Olivia Reed", method: "finger", ok: false, time: "7:26 AM" },
];

/**
 * The sign-in screen's live-entrance illustration: a device that alternates
 * between "reading" and a granted/denied result for a scripted list of
 * members, with running counters and a short feed of recent entries.
 */
export function DoorScanner() {
  const [i, setI] = useState(0);
  const [scanning, setScanning] = useState(true);
  const [n, setN] = useState(0);
  const [counts, setCounts] = useState({ in: 142, denied: 6, staff: 7 });
  const [feed, setFeed] = useState<Entry[]>(SEED);

  // The device reads for 1.5s, shows its verdict for 2s, then moves to the next person.
  useInterval(
    () => {
      if (scanning) {
        const [name, method, ok, , kind] = SCAN_SEQUENCE[i];
        setScanning(false);
        setCounts((c) => (!ok ? { ...c, denied: c.denied + 1 } : kind === "staff" ? { ...c, staff: c.staff + 1 } : { ...c, in: c.in + 1 }));
        setFeed((f) => [{ id: n, name, method, ok, time: new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) }, ...f].slice(0, 3));
        setN(n + 1);
      } else {
        setScanning(true);
        setI((i + 1) % SCAN_SEQUENCE.length);
      }
    },
    scanning ? 1500 : 2000,
  );

  const [name, method, ok, note] = SCAN_SEQUENCE[i];
  const Icon = METHOD_ICON[method];
  const tone = scanning ? "text-hi border-hi" : ok ? "text-ok-on-ink border-ok-on-ink" : "text-deny-on-ink border-deny-on-ink";
  const stats = [
    { label: "Checked in", value: counts.in },
    { label: "Denied", value: counts.denied },
    { label: "Staff on shift", value: counts.staff },
  ];

  return (
    <div className="flex flex-col gap-7">
      <div role="status" aria-live="polite" className="flex items-center gap-5 border border-ink-rule bg-[#231c18] p-5">
        <div className={`relative flex h-24 w-24 flex-none items-center justify-center overflow-hidden border-[1.5px] transition-colors duration-300 ${tone.split(" ")[1]}`}>
          {scanning ? (
            <>
              <Icon size={42} className="text-paper opacity-90" aria-hidden />
              {method === "card" ? (
                <span aria-hidden className="absolute inset-[18px] animate-[lp-ring_1.2s_ease-out_infinite] rounded-full border-[1.5px] border-hi" />
              ) : (
                <span aria-hidden className="absolute right-2 left-2 h-0.5 animate-[lp-scan_.75s_ease-in-out_infinite_alternate] bg-hi shadow-[0_0_12px_var(--hi)]" />
              )}
            </>
          ) : (
            <span
              key={n}
              className={`flex h-[52px] w-[52px] animate-[lp-pop_.45s_cubic-bezier(.2,.8,.3,1.2)_both] items-center justify-center rounded-full text-ink ${ok ? "bg-ok-on-ink" : "bg-deny-on-ink"}`}
            >
              {ok ? <ConfirmIcon size={26} aria-hidden /> : <CancelIcon size={26} aria-hidden />}
            </span>
          )}
        </div>
        <div key={`${i}-${scanning}`} className="flex min-w-0 flex-1 animate-[lp-bump_.35s_ease-out_both] flex-col gap-1.5">
          <span className={`${LABEL} ${tone.split(" ")[0]}`}>
            {scanning ? `${SCAN_LABEL[method]} · reading` : ok ? "Access granted" : "Access denied"}
          </span>
          <span className="font-display text-2xl tracking-[-0.02em] text-paper">{scanning ? "Checking plan…" : name}</span>
          <span className="text-[13.5px] text-on-ink-mute">
            {scanning ? "Verifying identity on device" : ok ? `${note} · door opened` : `${note} · door stays locked`}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-3 border-y border-ink-rule">
        {stats.map((stat, idx) => (
          <div key={stat.label} className={`flex flex-col gap-1 py-4 ${idx ? "border-l border-ink-rule pl-4" : ""}`}>
            <span key={stat.value} className="inline-block animate-[lp-bump_.4s_ease-out_both] font-display text-[26px] tracking-[-0.02em] text-paper">
              {stat.value}
            </span>
            <span className="text-xs text-mute3">{stat.label}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2.5">
        <span className={`${LABEL} text-mute3`}>Recent entries</span>
        <div className="flex flex-col">
          {feed.map((entry, idx) => {
            const EntryIcon = METHOD_ICON[entry.method];
            return (
              <div
                key={entry.id}
                style={{ opacity: 1 - idx * 0.22 }}
                className={`flex items-center gap-3 border-b border-[#3a302a] py-2.5 transition-opacity duration-[400ms] ${idx === 0 && entry.id >= 0 ? "animate-[lp-in_.45s_ease-out_both]" : ""}`}
              >
                <EntryIcon size={16} className="text-mute3" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-sm font-bold text-paper">{entry.name}</span>
                <span className="text-xs text-mute3">{entry.time}</span>
                <span className={`w-16 text-right text-xs font-bold ${entry.ok ? "text-ok-on-ink" : "text-deny-on-ink"}`}>
                  {entry.ok ? "In" : "Denied"}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
