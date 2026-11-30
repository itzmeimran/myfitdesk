"use client";

import { useEffect, useRef, useState } from "react";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { useToast } from "@/components/Toast";
import { createClient } from "@/core/db/browser-client";
import { ConfirmIcon } from "@/core/ui/icons";
import { confirmK90NetworkChange } from "../k90-fingerprint-actions";

type Change = { device_id: string; serial: string; challenge: string };

export function K90NetworkNotice({ organizationId }: { organizationId: string }) {
  const [changes, setChanges] = useState<Change[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [review, setReview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ challenge: string; message: string } | null>(null);
  const confirmed = useRef(new Set<string>());
  const toast = useToast();

  useEffect(() => {
    const client = createClient();
    let alive = true;
    let reading = false;
    async function refresh() {
      if (reading || document.hidden) return;
      reading = true;
      try {
        const { data } = await client.rpc("pending_k90_network_changes", { p_organization_id: organizationId });
        if (alive && data) setChanges(data.filter(item => !confirmed.current.has(item.challenge)));
      } finally {
        reading = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [organizationId]);

  const current = changes.find(item => item.challenge === review)
    ?? changes.find(item => !dismissed.includes(item.challenge));

  function later() {
    if (busy || !current) return;
    setDismissed(previous => [...new Set([...previous, current.challenge])]);
    setReview(null);
    setFailure(null);
  }

  async function confirm(change: Change) {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const response = await fetch("https://push.myfitdesk.app/_k90/network-proof", {
        method: "POST", credentials: "omit", redirect: "error", cache: "no-store",
        body: new URLSearchParams({ serial: change.serial, challenge: change.challenge }),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 409) {
        setFailure({ challenge: change.challenge, message: "We couldn’t match this connection to the terminal. Make sure the terminal is online, connect to its gym Wi-Fi, turn off mobile data and VPN, then try again." });
        return;
      }
      if (!response.ok) throw new Error("Connection check unavailable");
      const { proof } = await response.json();
      const error = await confirmK90NetworkChange(change.device_id, change.challenge, proof);
      if (error) {
        setFailure({ challenge: change.challenge, message: error });
        return;
      }
      confirmed.current.add(change.challenge);
      setChanges(previous => previous.filter(item => item.challenge !== change.challenge));
      setReview(null);
      toast.success("Connection confirmed. Pending fingerprint jobs will resume when the terminal checks in.");
    } catch {
      setFailure({ challenge: change.challenge, message: "We couldn’t check the connection. Your request is still here. Please try again." });
    } finally {
      setBusy(false);
    }
  }

  if (changes.length === 0) return null;
  return (
    <>
      {changes.map(change => (
        <div key={change.challenge} className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-sand px-4 py-3 text-sm">
          <span>K90 {change.serial} is waiting for you to confirm the gym’s new IP address.</span>
          <button type="button" className="font-bold underline" onClick={() => setReview(change.challenge)}>Review IP change</button>
        </div>
      ))}
      {current && (
        <ConfirmSheet open onClose={later} eyebrow={`K90 · ${current.serial}`} title="Your gym’s IP address has changed recently"
          confirmLabel="Yes, confirm connection" pendingLabel="Checking connection…" cancelLabel="No, remind me later"
          tone="primary" icon={ConfirmIcon} pending={busy} onConfirm={() => void confirm(current)}>
          <p>Does this terminal belong to your gym? Connect this phone or computer to the same gym Wi-Fi and confirm to resume pending fingerprint backups and restores.</p>
          <p className="mt-2">You can also choose “Review IP change” on your dashboard later.</p>
          {failure?.challenge === current.challenge && <p role="alert" className="mt-2 font-semibold text-accent">{failure.message}</p>}
        </ConfirmSheet>
      )}
    </>
  );
}
