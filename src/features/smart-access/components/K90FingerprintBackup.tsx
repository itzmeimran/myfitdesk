"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/Button";
import { RefreshIcon } from "@/core/ui/icons";
import { changeK90FingerprintBackup, readK90FingerprintPanel } from "../k90-fingerprint-actions";

export function K90FingerprintBackup({ memberId, deviceId, online, enrolledAt }: {
  memberId: string;
  deviceId: string;
  online: boolean;
  enrolledAt: string | null;
}) {
  const [panel, setPanel] = useState<Awaited<ReturnType<typeof readK90FingerprintPanel>>>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      const next = await readK90FingerprintPanel(memberId, deviceId).catch(() => null);
      if (cancelled) return;
      setPanel(next);
      if (next?.status === "queued" || next?.status === "sent") timer = setTimeout(refresh, 3000);
    }
    void refresh();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [memberId, deviceId, enrolledAt, working]);
  if (!panel) return null;

  const pending = panel.status === "queued" || panel.status === "sent";
  const action = panel.enabled ? panel.present ? "backup" : "restore" : "enable";
  const label = action === "enable" ? "Enable fingerprint backup" :
    action === "backup" ? "Back up fingerprint" : "Restore fingerprint";

  async function update(operation: typeof action | "refresh" = action) {
    setError(null);
    setWorking(true);
    try {
      const result = await changeK90FingerprintBackup(memberId, deviceId, operation);
      if (result.error) setError(result.error);
      else setPanel(await readK90FingerprintPanel(memberId, deviceId));
    } catch {
      setError("Could not update this device’s fingerprint backup.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 border-t border-line px-3.5 py-3 text-[11.5px] text-mute">
      <p aria-live="polite">
        {!panel.enabled ? "K90 Pro fingerprint backup is off."
          : pending ? panel.operation === "restore" ? "Fingerprint restore pending" : "Fingerprint backup pending"
          : panel.status === "failed" ? "The last fingerprint operation could not be confirmed."
          : panel.ready ? "Encrypted fingerprint backup available" : "No current fingerprint backup"}
      </p>
      {!panel.enabled ? <p>New fingerprints are backed up after enrollment. The terminal sends templates over HTTP, then the relay encrypts them for storage.</p> : null}
      {(action === "enable" || (action === "backup" ? Boolean(enrolledAt) : panel.ready)) ? (
        <Button variant="text" size="sm" icon={RefreshIcon} disabled={working || pending || (action !== "enable" && !online)} onClick={() => void update()}>
          {label}
        </Button>
      ) : null}
      {panel.enabled && online ? (
        <Button variant="text" size="sm" icon={RefreshIcon} disabled={working || pending} onClick={() => void update("refresh")}>
          Refresh device status
        </Button>
      ) : null}
      {error ? <p role="alert" className="text-accent">{error}</p> : null}
    </div>
  );
}
