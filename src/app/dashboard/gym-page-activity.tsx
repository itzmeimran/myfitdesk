"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { flushGymViews, queueGymView } from "@/core/auth/gym-views";

export function GymPageActivity({ organizationId, actor }: { organizationId: string; actor: string }) {
  const path = usePathname();
  const query = useSearchParams();
  const previous = useRef("");
  const segments = path.split("/").filter(Boolean);
  const id = segments.find(part => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(part));
  const report = query.get("report");
  const screen = segments.slice(1).filter(part => part !== id && /^[a-z][a-z0-9-]*$/.test(part)).join("/") || "overview";
  const section = screen === "reports" && report && /^[a-z-]{1,48}$/.test(report) ? screen + "/" + report : screen;
  useEffect(() => {
    const retry = () => { void flushGymViews(organizationId, actor); };
    window.addEventListener("online", retry);
    window.addEventListener("focus", retry);
    return () => {
      window.removeEventListener("online", retry);
      window.removeEventListener("focus", retry);
    };
  }, [organizationId, actor]);
  useEffect(() => {
    const key = JSON.stringify([organizationId, actor, section, id]);
    if (previous.current === key) return;
    previous.current = key;
    void queueGymView(organizationId, actor, section, id).catch(() => console.warn("Gym view could not be recorded"));
  }, [organizationId, actor, section, id]);
  return null;
}
