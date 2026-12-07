"use client";

import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { APP_TIME_ZONE, startOfZonedDayUtcIso } from "@/core/dates/timezone";
import { addDaysIso, todayIsoDate } from "@/core/membership/status";
import { ArchiveIcon, RestoreIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

export function FreezeMenuItem({ status, endsOn, className }: {
  status: string | null;
  endsOn: string | null;
  className: string;
}) {
  const { pending } = useFormStatus();
  const [today, setToday] = useState(() => todayIsoDate());
  useEffect(() => {
    // The menu may stay open while the expiry date rolls over in India.
    const midnight = startOfZonedDayUtcIso(addDaysIso(today, 1), APP_TIME_ZONE);
    const syncDay = () => setToday(todayIsoDate());
    const timer = window.setTimeout(syncDay, Date.parse(midnight) - Date.now());
    window.addEventListener("focus", syncDay);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", syncDay);
    };
  }, [today]);

  const frozen = status === "frozen";
  const unavailable = !frozen && (status !== "active" || !endsOn || endsOn < today);
  return (
    <button
      type="submit"
      role="menuitem"
      disabled={pending || unavailable}
      title={unavailable ? "Only active memberships can be frozen through their expiry date." : undefined}
      className={className}
    >
      {frozen ? <RestoreIcon size={ICON_SIZE.button} aria-hidden /> : <ArchiveIcon size={ICON_SIZE.button} aria-hidden />}
      {pending ? (frozen ? "Unfreezing…" : "Freezing…") : frozen ? "Unfreeze membership" : "Freeze membership"}
    </button>
  );
}
