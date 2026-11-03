"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/Button";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { Sheet } from "@/components/Sheet";
import { createClient } from "@/core/db/browser-client";
import { BiometricIcon, FaceScanIcon, RejectIcon, SingleCheckIcon, SpinnerIcon } from "@/core/ui/icons";
import {
  getStaffDoorAccess,
  removeStaffDoorAccess,
  requestStaffEnrollment,
  type StaffDoorResult,
} from "../staff-door-actions";
import { describeStaffDevice, type StaffCredentialKey, type StaffDeviceRow } from "../staff-door";

const POLL_ACTIVE_MS = 4_000;
const POLL_IDLE_MS = 15_000;

/**
 * "Door access" for one team member: every active device of their branch, what each one holds, and the
 * buttons to enrol a face or fingerprint or to take them off the device. Door access is its own action,
 * separate from the app invite, so a person who has not accepted their invite can still be enrolled.
 * Owner only; the actions and the database check that too.
 */
export function StaffDoorAccessSheet({ membershipId, name }: { membershipId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<StaffDeviceRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [removing, setRemoving] = useState<StaffDeviceRow | null>(null);
  const [removePending, startRemove] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const apply = useCallback((result: StaffDoorResult) => {
    if (result.devices) setRows(result.devices);
    setError(result.error);
    if (result.notice !== undefined) setNotice(result.notice);
  }, []);

  const refresh = useCallback(async () => {
    try {
      apply(await getStaffDoorAccess(membershipId));
    } catch {
      setError("Couldn't read the devices. Try again in a moment.");
    }
  }, [apply, membershipId]);

  const views = (rows ?? []).map(describeStaffDevice);
  const anyActive = views.some((v) => v.active);

  // Look again while the sheet is open: quickly while something is in flight, slowly otherwise.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const tick = async () => {
      await refresh();
      if (!cancelled) timer.current = setTimeout(tick, anyActive ? POLL_ACTIVE_MS : POLL_IDLE_MS);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [open, refresh, anyActive]);

  // Device acknowledgements update this row. Realtime removes the visible polling delay after a
  // scan; the timer above remains as a fallback if the socket is unavailable.
  useEffect(() => {
    if (!open) return;
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const onChange = () => {
      if (cancelled || document.visibilityState !== "visible") return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => void refresh(), 150);
    };

    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel = supabase.channel(`rt:staff-door:${membershipId}`)
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "biometric_device_enrollments",
          filter: `staff_membership_id=eq.${membershipId}`,
        }, onChange)
        .subscribe((status) => {
          if (status === "SUBSCRIBED") void refresh();
        });
    }).catch(() => {});

    return () => {
      cancelled = true;
      if (debounce) clearTimeout(debounce);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [open, membershipId, refresh]);

  async function start(deviceId: string, credential: StaffCredentialKey) {
    const key = `${deviceId}:${credential}`;
    setBusyKey(key);
    setNotice(null);
    try {
      apply(await requestStaffEnrollment(membershipId, credential, deviceId));
    } catch {
      setError("Couldn't reach the device enrollment. Try again in a moment.");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <>
      <Button variant="secondary" size="sm" icon={BiometricIcon} onClick={() => setOpen(true)}>
        Door access
      </Button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow={name} title="Door access" variant="dialog">
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-4 md:px-6 md:py-5">
          <p className="text-[12.5px] leading-relaxed text-mute">
            Set up this person&rsquo;s face or fingerprint on the door device. They don&rsquo;t need to have accepted their
            invite, and their access has no expiry.
          </p>

          <div className="border-[1.5px] border-line bg-ink/[0.025] p-3.5">
            <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-mute">How enrolment works</p>
            <ol className="mt-3 grid grid-cols-3 gap-2" aria-label="Door access enrolment steps">
              {["Send request", "Scan at device", "Confirm access"].map((step, index) => (
                <li key={step} className="flex min-w-0 flex-col gap-1.5">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full border border-line bg-paper text-[10.5px] font-bold">
                    {index + 1}
                  </span>
                  <span className="text-[10.5px] font-semibold leading-tight text-ink">{step}</span>
                </li>
              ))}
            </ol>
            <p className="mt-3 text-[11px] leading-relaxed text-mute">
              Keep the person beside the device. The screen updates automatically while the device is working.
            </p>
          </div>

          {error ? (
            <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              {error}
            </p>
          ) : null}
          {notice ? (
            <div role="status" aria-live="polite" className="flex items-start gap-3 border-[1.5px] border-line p-3.5">
              <SpinnerIcon aria-hidden className="mt-0.5 animate-spin text-accent" size={18} />
              <span className="flex flex-col gap-1">
                <span className="text-[12.5px] font-bold text-ink">Preparing the device first…</span>
                <span className="text-[11.5px] leading-relaxed text-mute">{notice}</span>
              </span>
            </div>
          ) : null}

          {rows === null && !error ? (
            <div role="status" aria-live="polite" className="flex items-start gap-3 border-[1.5px] border-line p-3.5">
              <SpinnerIcon aria-hidden className="mt-0.5 animate-spin text-accent" size={18} />
              <span className="flex flex-col gap-1">
                <span className="text-[12.5px] font-bold text-ink">Checking door access…</span>
                <span className="text-[11.5px] leading-relaxed text-mute">
                  Loading the device connection and existing face or fingerprint status.
                </span>
              </span>
            </div>
          ) : null}
          {rows !== null && rows.length === 0 ? (
            <p className="text-[12.5px] text-mute">
              No door device is linked to this person&rsquo;s branch yet. Contact MyFitDesk support to link one.
            </p>
          ) : null}

          {views.map((view) => (
            <section key={view.deviceId} className="flex flex-col gap-4 border-[1.5px] border-line p-3.5 md:p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="wrap-anywhere text-[14px] font-bold">{view.label}</span>
                  <span className="text-[11.5px] text-mute">{view.branchName}</span>
                </div>
                <span className="flex items-center gap-1.5 text-[11.5px] text-mute">
                  <span aria-hidden className={`h-[7px] w-[7px] rounded-full ${view.online ? "bg-positive" : "bg-mute3"}`} />
                  {view.online ? "Connected" : "Not connected"}
                </span>
              </div>

              <div className="flex flex-col gap-0.5">
                <span className="text-[13px] font-medium">{view.headline}</span>
                {view.detail ? <span className="text-[11.5px] leading-relaxed text-mute">{view.detail}</span> : null}
              </div>

              {view.state !== "removing" ? (
                <ul className="flex flex-col gap-3">
                  {view.credentials.map((c) => {
                    const key = `${view.deviceId}:${c.key}`;
                    const Icon = c.key === "face" ? FaceScanIcon : BiometricIcon;
                    const progress = busyKey === key
                      ? {
                          step: 1 as const,
                          state: "active" as const,
                          label: "Step 1 of 3 · Sending",
                          headline: "Sending the request to the device",
                          detail: "MyFitDesk is starting the request. Please wait and do not tap Enrol again.",
                          next: `Next: the device will ask the person to scan their ${c.name.toLowerCase()}.`,
                        }
                      : c.progress;
                    return (
                      <li key={c.key} className="border border-line bg-ink/[0.02] p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2.5">
                          <span className="flex min-w-0 items-center gap-2">
                            <Icon aria-hidden size={18} className="flex-shrink-0 text-mute" />
                            <span className="flex min-w-0 flex-col">
                              <span className="text-[12.5px] font-bold">{c.name}</span>
                              <span className={`text-[11.5px] ${c.busy ? "text-ink" : "text-mute"}`}>{c.text}</span>
                            </span>
                          </span>
                          <Button
                            variant={c.status === "enrolled" ? "secondary" : "primary"}
                            size="sm"
                            icon={Icon}
                            pending={busyKey === key}
                            pendingLabel="Sending…"
                            disabled={!c.canStart || busyKey !== null}
                            onClick={() => void start(view.deviceId, c.key)}
                          >
                            {c.actionLabel}
                          </Button>
                        </div>

                        <CredentialProgress
                          step={progress.step}
                          state={progress.state}
                          label={progress.label}
                          headline={progress.headline}
                          detail={progress.detail}
                          next={progress.next}
                        />
                      </li>
                    );
                  })}
                </ul>
              ) : null}

              {view.canRemove ? (
                <Button
                  variant="danger"
                  size="sm"
                  icon={RejectIcon}
                  className="w-fit"
                  onClick={() => setRemoving(rows?.find((r) => r.deviceId === view.deviceId) ?? null)}
                >
                  Remove from this device
                </Button>
              ) : null}
            </section>
          ))}
        </div>
      </Sheet>

      <ConfirmSheet
        open={removing !== null}
        onClose={() => setRemoving(null)}
        eyebrow={name}
        title="Remove from this device?"
        confirmLabel="Remove"
        pendingLabel="Removing…"
        tone="danger"
        icon={RejectIcon}
        pending={removePending}
        onConfirm={() =>
          startRemove(async () => {
            if (!removing) return;
            apply(await removeStaffDoorAccess(membershipId, removing.deviceId));
            setRemoving(null);
          })
        }
      >
        <p className="text-[12.5px] leading-relaxed text-ink">
          {name} will no longer be able to open the door with their face or fingerprint on {removing?.label ?? "this device"}. The
          device removes only their entry, which also deletes the face and fingerprint saved there. They stay a team member, and you
          can set them up again later.
        </p>
      </ConfirmSheet>
    </>
  );
}

function CredentialProgress({
  step,
  state,
  label,
  headline,
  detail,
  next,
}: {
  step: 1 | 2 | 3;
  state: "ready" | "active" | "complete" | "attention" | "blocked";
  label: string;
  headline: string;
  detail: string;
  next: string;
}) {
  return (
    <div className="mt-3 border-t border-line pt-3" role={state === "active" ? "status" : undefined} aria-live={state === "active" ? "polite" : undefined}>
      <div className="flex items-center gap-1.5" aria-label={label}>
        {[1, 2, 3].map((position) => {
          const complete = state === "complete" || position < step;
          const current = position === step && state !== "complete";
          return (
            <div key={position} className="flex flex-1 items-center gap-1.5 last:flex-none">
              <span
                className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full border text-[9.5px] font-bold ${
                  complete
                    ? "border-positive bg-positive text-paper"
                    : current
                      ? state === "attention"
                        ? "border-accent bg-accent text-paper"
                        : state === "blocked"
                          ? "border-mute3 bg-mute3 text-paper"
                          : "border-ink bg-ink text-paper"
                      : "border-line bg-paper text-mute"
                }`}
              >
                {complete ? <SingleCheckIcon aria-hidden size={12} /> : position}
              </span>
              {position < 3 ? <span className={`h-px flex-1 ${position < step || state === "complete" ? "bg-positive" : "bg-line"}`} /> : null}
            </div>
          );
        })}
      </div>
      <p className="mt-2.5 text-[9.5px] font-bold uppercase tracking-[0.11em] text-mute">{label}</p>
      <p className="mt-1 text-[12px] font-bold text-ink">{headline}</p>
      <p className="mt-0.5 text-[11px] leading-relaxed text-mute">{detail}</p>
      <p className="mt-2 text-[11px] font-medium leading-relaxed text-ink">{next}</p>
    </div>
  );
}
