"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/core/db/browser-client";
import { addDaysIso, todayIsoInTimeZone } from "@/core/membership/status";
import { startOfZonedDayUtcIso } from "@/core/dates/timezone";
import { checkListRevision } from "./check-list-revision";

const Revision = createContext<number | undefined>(undefined);
export const useListRevision = () => useContext(Revision);
const TWO_HOURS = 2 * 60 * 60 * 1000;

export function ListRevision({ branch, scope, view, initial, timezone, children }: {
  branch: string; scope: string; view: "members" | "expiry"; initial: Promise<number>; timezone: string; children: ReactNode;
}) {
  const router = useRouter();
  const [latest, setLatest] = useState<number>();
  const [checkFailed, setCheckFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [allowed, setAllowed] = useState(true);
  // Resolve the revision independently so previously seen rows can paint first.
  useEffect(() => {
    let active = true;
    void Promise.resolve(initial).then(value => {
      if (active) setLatest(previous => Math.max(previous ?? 0, value));
    }, () => { if (active) setCheckFailed(true); });
    return () => { active = false; };
  }, [initial]);
  useEffect(() => {
    const client = createClient();
    let stopped = false;
    let checking = false;
    let pendingRevision = 0;
    let publishTimer: ReturnType<typeof setTimeout> | undefined;
    let queued = false;
    let retry: ReturnType<typeof setTimeout>;
    let channel: ReturnType<typeof client.channel> | undefined;
    const check = async () => {
      if (stopped || document.hidden) return;
      if (checking) { queued = true; return; }
      checking = true;
      try {
        const value = await checkListRevision(branch, view, scope);
        if (stopped) return;
        setCheckFailed(false);
        if (value === null) {
          setAllowed(false);
          router.refresh();
        } else setLatest(previous => Math.max(previous ?? 0, value));
      } catch {
        if (!stopped) setCheckFailed(true);
        clearTimeout(retry);
        if (!stopped) retry = setTimeout(check, 30_000);
      } finally {
        checking = false;
        if (queued && !stopped) { queued = false; void check(); }
      }
    };
    if (attempt > 0) void check();
    const timer = setInterval(check, TWO_HOURS);
    const tomorrow = addDaysIso(todayIsoInTimeZone(timezone), 1);
    const midnight = setTimeout(check, Math.max(1, Date.parse(startOfZonedDayUtcIso(tomorrow, timezone)) - Date.now() + 50));
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    void client.realtime.setAuth().then(() => {
      if (stopped) return;
      channel = client.channel("list-revision:" + branch + ":" + view)
        .on("postgres_changes", { event: "*", schema: "public", table: "dashboard_list_revisions",
          filter: "branch_id=eq." + branch }, event => {
          const value = (event.new as Record<string, unknown>)[view];
          if (stopped || typeof value !== "number" || document.hidden) return;
          pendingRevision = Math.max(pendingRevision, value);
          if (!publishTimer) publishTimer = setTimeout(() => {
            publishTimer = undefined;
            if (!stopped) setLatest(previous => Math.max(previous ?? 0, pendingRevision));
          }, 400);
        }).subscribe(status => { if (status === "SUBSCRIBED") void check(); });
    }).catch(() => { void check(); });
    return () => {
      stopped = true;
      clearInterval(timer);
      clearTimeout(publishTimer);
      clearTimeout(midnight);
      clearTimeout(retry);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
      if (channel) void client.removeChannel(channel);
    };
  }, [attempt, branch, scope, timezone, view, router]);
  if (!allowed) return null;
  return <Revision.Provider value={latest}>
    {checkFailed && <p role="alert" className="p-3 text-xs">Couldn’t check for updates. <button onClick={() => setAttempt(n => n + 1)}>Try again</button></p>}
    {children}
  </Revision.Provider>;
}
