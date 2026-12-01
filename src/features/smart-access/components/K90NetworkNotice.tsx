"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { useToast } from "@/components/Toast";
import { createClient } from "@/core/db/browser-client";
import { ConfirmIcon, WarningIcon } from "@/core/ui/icons";
import { confirmK90NetworkChange, deferK90NetworkChange } from "../k90-fingerprint-actions";

type Change = { device_id: string; serial: string; challenge: string; branch_id: string | null; deferred: boolean };
const ReminderContext = createContext<{ changes: Change[]; review: (challenge: string) => void } | null>(null);

export function K90DeferredReminders({ branchId }: { branchId: string | null }) {
  const reminders = useContext(ReminderContext);
  const pending = reminders?.changes.filter(change => change.deferred && (!branchId || !change.branch_id || change.branch_id === branchId));
  if (!pending?.length || !reminders) return null;
  return (
    <section aria-label="Pending network confirmations" className="border-[1.5px] border-line bg-sand">
      {pending.map(change => (
        <button key={change.challenge} type="button" onClick={() => reminders.review(change.challenge)}
          className="flex w-full items-center gap-3 border-b border-line px-4 py-3 text-left text-sm last:border-b-0">
          <WarningIcon size={16} aria-hidden />
          <span className="flex-1">K90 {change.serial} is waiting for network confirmation.</span>
          <span className="font-bold underline">Review IP change</span>
        </button>
      ))}
    </section>
  );
}

export function K90NetworkNotice({ organizationId, children }: { organizationId: string | null; children: ReactNode }) {
  const [changes, setChanges] = useState<Change[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [review, setReview] = useState<string | null>(null);
  const [busy, setBusy] = useState<"confirm" | "defer" | null>(null);
  const [failure, setFailure] = useState<{ challenge: string; message: string } | null>(null);
  const confirmed = useRef(new Set<string>());
  const toast = useToast();
  const router = useRouter();
  const notificationsOpen = usePathname() === "/dashboard/notifications";

  useEffect(() => {
    if (!organizationId) return;
    const args = { p_organization_id: organizationId };
    const client = createClient();
    let alive = true;
    let reading = false;
    async function refresh() {
      if (reading || document.hidden) return;
      reading = true;
      try {
        const { data, error } = await client.rpc("k90_network_notices", args);
        if (error?.code === "PGRST202") {
          const legacy = await client.rpc("pending_k90_network_changes", args);
          if (alive && legacy.data) setChanges(legacy.data.filter(item => !confirmed.current.has(item.challenge))
            .map(item => ({ ...item, branch_id: null, deferred: false })));
          return;
        }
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
    ?? changes.find(item => !item.deferred && !dismissed.includes(item.challenge));

  function later() {
    if (busy || !current) return;
    setDismissed(previous => [...new Set([...previous, current.challenge])]);
    setReview(null);
    setFailure(null);
  }

  async function defer(change: Change) {
    if (busy || !organizationId) return;
    if (change.deferred) { later(); return; }
    setBusy("defer");
    setFailure(null);
    try {
      const error = await deferK90NetworkChange(change.device_id, change.challenge);
      if (error) {
        setFailure({ challenge: change.challenge, message: error });
        return;
      }
      setChanges(previous => previous.map(item => item.challenge === change.challenge ? { ...item, deferred: true } : item));
      setDismissed(previous => [...new Set([...previous, change.challenge])]);
      setReview(null);
      router.refresh();
    } catch {
      setFailure({ challenge: change.challenge, message: "Couldn’t save the reminder. Refresh the dashboard and try again." });
    } finally {
      setBusy(null);
    }
  }

  async function confirm(change: Change) {
    if (busy) return;
    setBusy("confirm");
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
      router.refresh();
      toast.success("Connection confirmed. Pending fingerprint jobs will resume when the terminal checks in.");
    } catch {
      setFailure({ challenge: change.challenge, message: "We couldn’t check the connection. Your request is still here. Please try again." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <ReminderContext.Provider value={{ changes, review: setReview }}>
      {changes.filter(change => !notificationsOpen || !change.deferred).map(change => (
        <div key={change.challenge} className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-sand px-4 py-3 text-sm">
          <span>K90 {change.serial} is waiting for you to confirm the gym’s new IP address.</span>
          <button type="button" className="font-bold underline" onClick={() => setReview(change.challenge)}>Review IP change</button>
        </div>
      ))}
      {current && (
        <ConfirmSheet open onClose={later} onCancel={() => void defer(current)} eyebrow={`K90 · ${current.serial}`} title="Your gym’s IP address has changed recently"
          confirmLabel="Yes, confirm connection" pendingLabel={busy === "defer" ? "Saving reminder…" : "Checking connection…"} cancelLabel="No, remind me later"
          tone="primary" icon={ConfirmIcon} pending={busy !== null} onConfirm={() => void confirm(current)}>
          <p>Does this terminal belong to your gym? Connect this phone or computer to the same gym Wi-Fi and confirm to resume pending fingerprint backups and restores.</p>
          <p className="mt-2">Choose “Remind me later” to keep this request at the top of Notifications.</p>
          {failure?.challenge === current.challenge && <p role="alert" className="mt-2 font-semibold text-accent">{failure.message}</p>}
        </ConfirmSheet>
      )}
      {children}
    </ReminderContext.Provider>
  );
}
