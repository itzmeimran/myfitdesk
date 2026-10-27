"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/Button";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { SectionHeading } from "@/components/SectionHeading";
import { Select } from "@/components/Select";
import { createClient } from "@/core/db/browser-client";
import { AddIcon, BiometricIcon, CancelIcon, CardIcon, FaceScanIcon, LinkIcon, RefreshIcon, SingleCheckIcon, SpinnerIcon, WarningIcon } from "@/core/ui/icons";
import type { IconType } from "@/core/ui/icons";
import {
  cancelMemberEnrollment,
  getMemberEnrollmentPanelAction,
  linkDeviceIdToMember,
  prepareDeviceForEnrollment,
  requestMemberEnrollment,
  syncMemberDoorAccess,
  type EnrollmentPanelResult,
} from "../actions";
import {
  AUTO_RETRY_MAX,
  AUTO_RETRY_MS,
  CREDENTIAL_NAME,
  credentialView,
  needsPolling,
  panelForDevice,
  pickDevice,
  type CredentialAction,
  type CredentialKey,
  type CredentialView,
  type EnrollmentPanelData,
} from "../enrollment-panel";

/** The calls the panel makes. Real ones by default; a preview or test can supply its own. */
export type EnrollmentApi = {
  poll(memberId: string): Promise<EnrollmentPanelResult>;
  request(memberId: string, credential: CredentialKey, deviceId: string): Promise<EnrollmentPanelResult>;
  cancel(memberId: string, commandId: string): Promise<EnrollmentPanelResult>;
  link(memberId: string, enrollmentId: string, deviceId?: string): Promise<EnrollmentPanelResult>;
  /** Optional: ask for the device's users to be read ahead of time. */
  prepare?(deviceId: string): Promise<void>;
  syncAccess?(memberId: string, deviceId: string): Promise<EnrollmentPanelResult>;
};

const realApi: EnrollmentApi = {
  poll: getMemberEnrollmentPanelAction,
  request: requestMemberEnrollment,
  cancel: cancelMemberEnrollment,
  link: linkDeviceIdToMember,
  prepare: prepareDeviceForEnrollment,
  syncAccess: syncMemberDoorAccess,
};

// Realtime handles normal device replies; this covers a missed socket event.
const POLL_MS = 15_000;

const REPLACES: Record<CredentialKey, string> = {
  face: "The device will replace the face it holds for this member.",
  fingerprint: "The device will replace the first fingerprint it holds for this member.",
  card: "The device will replace the RFID card it holds for this member.",
};
const CREDENTIAL_ICON: Record<CredentialKey, IconType> = { face: FaceScanIcon, fingerprint: BiometricIcon, card: CardIcon };

/** A credential whose request is waiting for MyFitDesk to finish reading the device's users. */
const READING_VIEW: CredentialView = {
  headline: "Reading device",
  detail: "Checking the device first",
  tone: "busy",
  busy: true,
  action: null,
  cancelCommandId: null,
};

const QUEUED_VIEW: CredentialView = {
  headline: "Sending to device",
  detail: "The request is saved. The device will ask for the scan as soon as it collects the command.",
  tone: "busy", busy: true, action: null, cancelCommandId: null,
};

/**
 * Device enrollment on Member Details, Edit member and the Add member success screen.
 * Each credential has a compact row with its icon, detail and live status. The panel keeps asking the server while
 * the device owes an answer, so "Go to the device" turns into "Enrolled" without a
 * refresh.
 *
 * The first enrollment on a device whose users MyFitDesk has not read yet is not
 * refused: the server starts reading them, and this panel tries again every few
 * seconds until the device has answered (\`autoRequest\` starts that for credentials
 * the Add member form already asked for). A member with no ID who is already on the
 * device, with a number the device reported on its own, can be linked in one click.
 */
export function DeviceEnrollmentSection({
  memberId,
  memberName,
  initial,
  canAct,
  timeZone,
  autoRequest = [],
  api = realApi,
}: {
  memberId: string;
  /** First name, for "This is Asha". */
  memberName: string;
  initial: EnrollmentPanelData;
  /** False for a trainer: they can see where enrollment stands, not change it. */
  canAct: boolean;
  timeZone: string;
  /** Credentials already asked for, waiting on the device's users being read. */
  autoRequest?: CredentialKey[];
  api?: EnrollmentApi;
}) {
  const [panel, setPanel] = useState(initial);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(autoRequest.length > 0 ? "Reading the users on the device first. This starts by itself." : null);
  const [waiting, setWaiting] = useState<CredentialKey[]>(autoRequest);
  const [attempt, setAttempt] = useState(0);
  const [confirming, setConfirming] = useState<CredentialKey | null>(null);
  const [candidateId, setCandidateId] = useState("");
  const [working, startWork] = useTransition();
  const [localQueued, setLocalQueued] = useState<Array<{ deviceId: string; credential: CredentialKey; commandId: string; startedAt: number }>>([]);
  const [clock, setClock] = useState(() => Date.now());
  const inFlight = useRef(false);
  const refreshAgain = useRef(false);

  const device = pickDevice(panel.devices, deviceId);
  const selectedPanel = panelForDevice(panel, device?.id ?? null);
  const hasId = Boolean(selectedPanel.enrollmentId);
  const polling = needsPolling(panel) || localQueued.length > 0;

  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => setClock(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, [polling]);

  useEffect(() => {
    if (localQueued.length === 0) return;
    const timer = setTimeout(() => {
      setError("Couldn't confirm the device status. Refresh the page before trying again.");
      setLocalQueued((prev) => prev.filter((item) => Date.now() - item.startedAt < 20_000));
    }, Math.max(0, Math.min(...localQueued.map((item) => item.startedAt + 20_000)) - Date.now()));
    return () => clearTimeout(timer);
  }, [localQueued]);

  // A member with no number yet will need the device's users read before the first enrollment.
  // Ask for that now, once, so it is done by the time someone presses enroll.
  const preparedFor = useRef<string | null>(null);
  // A confirmed member/device ID can be retried directly. The full user read is
  // only needed before assigning an ID to a new member.
  const deviceToPrepare = canAct && !hasId ? (device?.id ?? null) : null;
  useEffect(() => {
    if (!deviceToPrepare || preparedFor.current === deviceToPrepare) return;
    preparedFor.current = deviceToPrepare;
    void api.prepare?.(deviceToPrepare)?.catch(() => {});
  }, [deviceToPrepare, api]);

  const refresh = useCallback(async () => {
    if (inFlight.current) {
      refreshAgain.current = true;
      return;
    }
    inFlight.current = true;
    try {
      do {
        refreshAgain.current = false;
        const result = await api.poll(memberId);
        if (result.panel) {
          setPanel(result.panel);
          setLocalQueued((prev) => {
            const remaining = prev.filter((item) => {
              const state = panelForDevice(result.panel!, item.deviceId);
              const credential = state.credentials[item.credential];
              return !state.commands.some((command) => command.id === item.commandId)
                && credential.status !== "failed"
                && !credential.lastAttemptFailed
                && credential.status !== "enrolled";
            });
            return remaining.length === prev.length ? prev : remaining;
          });
        }
      } while (refreshAgain.current);
    } catch {
      // The next tick tries again.
    } finally {
      inFlight.current = false;
    }
  }, [api, memberId]);

  // Another copy of this panel (the page's, or Edit member's) may have moved on since this one's
  // data was read, so ask once as it opens.
  useEffect(() => {
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  // The device writes credential results to biometric_device_enrollments. Listen
  // for this member only, then fetch the complete RLS-scoped panel so command
  // and credential state arrive together. A quiet poll remains as a fallback.
  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const onChange = () => {
      if (cancelled || document.visibilityState !== "visible") return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => void refresh(), 250);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel = supabase.channel(`rt:member-enrollment:${memberId}`)
        .on("postgres_changes", {
          event: "INSERT", schema: "public", table: "biometric_device_enrollments",
          filter: `member_id=eq.${memberId}`,
        }, onChange)
        .on("postgres_changes", {
          event: "UPDATE", schema: "public", table: "biometric_device_enrollments",
          filter: `member_id=eq.${memberId}`,
        }, onChange)
        .subscribe((status) => {
          // Close the gap between the first panel read and the socket joining.
          if (status === "SUBSCRIBED") void refresh();
        });
    }).catch(() => {});
    return () => {
      cancelled = true;
      if (debounce) clearTimeout(debounce);
      document.removeEventListener("visibilitychange", onVisible);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [memberId, refresh]);

  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [polling, refresh]);

  const apply = useCallback((result: EnrollmentPanelResult) => {
    setError(result.error);
    if (result.panel) setPanel(result.panel);
  }, []);

  // Take what a request answered: a notice means "reading the device, ask again", anything else ends the wait.
  const settle = useCallback(
    (credential: CredentialKey, result: EnrollmentPanelResult, targetDeviceId: string) => {
      apply(result);
      if (result.queuedCommandId) {
        setLocalQueued((prev) => [...prev.filter((item) => item.deviceId !== targetDeviceId || item.credential !== credential),
          { deviceId: targetDeviceId, credential, commandId: result.queuedCommandId!, startedAt: Date.now() }]);
      }
      if (result.notice) {
        setNotice(result.notice);
        setWaiting((prev) => (prev.includes(credential) ? prev : [...prev, credential]));
      } else {
        setNotice(null);
        setWaiting((prev) => prev.filter((c) => c !== credential));
      }
    },
    [apply],
  );

  // While something is waiting on the device's users being read, try the first one again every few
  // seconds, a limited number of times.
  const deviceIdForRetry = device?.id ?? null;
  useEffect(() => {
    if (waiting.length === 0 || !deviceIdForRetry) return;
    const credential = waiting[0];
    const timer = setTimeout(async () => {
      let stillReading = false;
      try {
        const result = await api.request(memberId, credential, deviceIdForRetry);
        settle(credential, result, deviceIdForRetry);
        stillReading = Boolean(result.notice);
      } catch {
        stillReading = true; // a network blip: try again on the next round
      }
      const next = attempt + 1;
      if (stillReading && next >= AUTO_RETRY_MAX) {
        setError("The device did not finish its ID check within a minute. Try the enrollment again.");
        setNotice(null);
        setWaiting([]);
        setAttempt(0);
      } else {
        setAttempt(stillReading ? next : 0);
      }
    }, AUTO_RETRY_MS);
    return () => clearTimeout(timer);
  }, [waiting, attempt, deviceIdForRetry, api, memberId, settle]);

  const enroll = (credential: CredentialKey) => {
    if (!device) return;
    setError(null);
    setAttempt(0);
    startWork(async () => {
      try {
        settle(credential, await api.request(memberId, credential, device.id), device.id);
        void refresh();
      } catch {
        setError("Couldn't reach MyFitDesk. Check your connection and try again.");
      }
      setConfirming(null);
    });
  };

  const cancel = (commandId: string) => {
    setError(null);
    startWork(async () => {
      try {
        apply(await api.cancel(memberId, commandId));
      } catch {
        setError("Couldn't reach MyFitDesk. Check your connection and try again.");
      }
    });
  };

  const onAction = (credential: CredentialKey, action: CredentialAction) => {
    if (action.kind === "reenroll") setConfirming(credential);
    else enroll(credential);
  };

  const linkExisting = () => {
    if (!device || !selectedPanel.candidates.some((c) => c.enrollmentId === candidateId)) return;
    startWork(async () => {
      try { apply(await api.link(memberId, candidateId, device.id)); }
      catch { setError("Couldn't link the device ID. Try again."); }
    });
  };

  const readingView = hasId ? { ...READING_VIEW, detail: "Checking device users" } : READING_VIEW;
  const credentialViews = (["face", "fingerprint", "card"] as const).map((key) => ({
    key,
    view: waiting.includes(key)
      ? readingView
      : localQueued.some((item) => item.deviceId === device?.id && item.credential === key)
        ? QUEUED_VIEW
      : credentialView(key, selectedPanel.credentials[key], {
          canAct: canAct && Boolean(device),
          timeZone,
          commands: selectedPanel.commands,
          now: new Date(clock),
        }),
  }));
  const noDevice = panel.devices.length === 0;
  const deviceOptions = panel.devices.map((d) => ({ value: d.id, label: `${d.label} (${d.branchName})` }));

  return (
    <div className="flex flex-col border-[1.5px] border-line bg-paper px-4 py-5 sm:px-5">
      <SectionHeading label="Device enrollment" note={device?.label ?? undefined} />

      <div className="mt-3 flex flex-col">
        {canAct && panel.devices.length > 1 ? (
          <div className="flex flex-col gap-1.5 border-b border-line px-3.5 py-3">
            <span className="text-[11px] font-bold text-mute" id={`enroll-device-${memberId}`}>
              Enroll on
            </span>
            <Select options={deviceOptions} value={device?.id ?? ""} onChange={(id) => {
              setDeviceId(id); setCandidateId(""); setWaiting([]); setNotice(null); setConfirming(null); setError(null);
            }} aria-label="Device to enroll on" />
          </div>
        ) : null}

        <div className="px-1">
          <ul className="divide-y divide-line">
            {credentialViews.map(({ key, view }) => (
              <CredentialStatus key={key} credential={key} view={view} disabled={working} onAction={(action) => onAction(key, action)} onCancel={cancel} />
            ))}
          </ul>
        </div>

        {device && !device.online && canAct ? (
          <p className="flex gap-2 px-1 py-3 text-[11.5px] leading-relaxed text-accent">
            <WarningIcon size={15} aria-hidden className="mt-0.5 flex-shrink-0" />
            {device.label} hasn&rsquo;t been in touch for a few minutes. Enrollment starts when it reconnects.
          </p>
        ) : null}

        {!hasId && canAct && device ? (
          <p className="px-1 pt-3 text-[11.5px] leading-relaxed text-mute">
            {memberName} is added to the device with their member ID.
          </p>
        ) : selectedPanel.enrollmentId ? (
          <p className="px-1 pt-3 text-[11.5px] text-mute">Device ID {selectedPanel.enrollmentId}</p>
        ) : null}

        {selectedPanel.access ? (
          <div className="flex flex-col gap-1.5 border-t border-line px-3.5 py-3 text-[11.5px] text-mute">
            <p>{selectedPanel.access.pending ? "Door access update pending" : "Membership dates confirmed on this device"}</p>
            {selectedPanel.access.pending && !selectedPanel.access.canSync ? <p>Waiting for this device&apos;s access-update checks to be completed.</p> : null}
            {selectedPanel.access.error ? <p>{selectedPanel.access.error}</p> : null}
            {canAct && device && selectedPanel.access.canSync && api.syncAccess ? (
              <Button variant="text" size="sm" icon={RefreshIcon} disabled={working} onClick={() => startWork(async () => {
                try { apply(await api.syncAccess!(memberId, device.id)); }
                catch { setError("Could not request the access update. Try again."); }
              })}>Sync door access</Button>
            ) : null}
          </div>
        ) : null}

        {!hasId && canAct && device && selectedPanel.candidates.length > 0 ? (
          <div className="flex flex-col gap-2 border-t border-line px-3.5 py-3">
            <p className="text-[11.5px] text-mute">Already on {device.label}? Confirm which device ID belongs to {memberName} before linking it.</p>
            <Select aria-label="Existing ID on this device" value={candidateId} onChange={setCandidateId}
              options={[{ value: "", label: "Choose an existing device ID" }, ...selectedPanel.candidates.map((c) => ({ value: c.enrollmentId, label: `ID ${c.enrollmentId}` }))]} />
            <Button variant="text" size="sm" icon={LinkIcon} disabled={!candidateId || working} onClick={linkExisting}>Link ID to {memberName}</Button>
          </div>
        ) : null}

        {noDevice ? (
          <p className="flex gap-2 border-t border-line px-3.5 py-2.5 text-[11.5px] text-mute">
            <WarningIcon size={14} aria-hidden className="mt-0.5 flex-shrink-0" />
            No device is linked to this branch yet. Contact MyFitDesk support to link one.
          </p>
        ) : null}
        {notice && waiting.length === 0 ? (
          <p role="status" className="flex items-center gap-2 border-t border-line px-3.5 py-2.5 text-[11.5px] text-mute">
            <SpinnerIcon size={13} aria-hidden className="flex-shrink-0 animate-spin" />
            {notice}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="border-t-[1.5px] border-accent bg-accent/8 px-3.5 py-2.5 text-[12px] font-medium text-accent">
            {error}
          </p>
        ) : null}
      </div>

      <ConfirmSheet
        open={confirming !== null}
        onClose={() => setConfirming(null)}
        eyebrow="Smart Access"
        title={confirming ? `Re-enroll ${CREDENTIAL_NAME[confirming].toLowerCase()}?` : "Re-enroll?"}
        confirmLabel="Re-enroll"
        pendingLabel="Sending…"
        tone="primary"
        icon={RefreshIcon}
        pending={working}
        onConfirm={() => {
          if (confirming) enroll(confirming);
        }}
      >
        <p className="text-[12.5px] leading-relaxed text-ink">
          {confirming ? REPLACES[confirming] : null} The member will need to be at the device to do it again.
        </p>
      </ConfirmSheet>
    </div>
  );
}

function CredentialStatus({
  credential,
  view,
  disabled,
  onAction,
  onCancel,
}: {
  credential: CredentialKey;
  view: CredentialView;
  disabled: boolean;
  onAction: (action: CredentialAction) => void;
  onCancel: (commandId: string) => void;
}) {
  const Icon = CREDENTIAL_ICON[credential];
  const toneClass =
    view.tone === "ok" ? "text-positive" : view.tone === "bad" || view.tone === "busy" ? "text-accent" : "text-mute";
  // Keep Enroll, Retry and Re-enroll visible as words; the icon is a second tap target.
  const wordedAction = view.action;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3.5" aria-live="polite">
      <button
        type="button"
        title={view.action?.label ?? `${CREDENTIAL_NAME[credential]}: ${view.headline}`}
        aria-label={view.action?.label ?? `${CREDENTIAL_NAME[credential]}: ${view.headline}`}
        aria-busy={view.busy || undefined}
        tabIndex={wordedAction ? -1 : undefined}
        disabled={disabled || !view.action}
        onClick={() => view.action && onAction(view.action)}
        className={`flex size-[46px] flex-shrink-0 items-center justify-center border-[1.5px] bg-paper transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink enabled:hover:bg-accent/8 ${view.tone === "busy" || view.tone === "bad" ? "border-accent text-ink" : "border-line text-ink"} ${view.action ? "cursor-pointer" : "cursor-default"}`}
      >
        <Icon size={23} strokeWidth={1.5} aria-hidden />
      </button>
      <div className="min-w-[9rem] flex-1">
        <p className="text-[13px] font-bold leading-snug text-ink">{CREDENTIAL_NAME[credential]}</p>
        {view.detail ? <p className="mt-0.5 text-[11.5px] leading-snug text-mute">{view.detail}</p> : null}
      </div>
      <div className="flex min-w-[7.5rem] flex-col items-start gap-1.5 sm:items-end">
        {wordedAction?.kind === "enroll" ? null : (
          <span className={`flex items-center gap-1.5 text-[11.5px] font-bold leading-snug sm:justify-end ${toneClass}`}>
            {view.busy ? <SpinnerIcon size={14} aria-hidden className="flex-shrink-0 animate-spin" /> : null}
            {view.tone === "ok" ? <SingleCheckIcon size={14} aria-hidden className="flex-shrink-0" /> : null}
            {view.headline}
          </span>
        )}
        {wordedAction ? (
          <Button
            variant="primary"
            size="sm"
            icon={wordedAction.kind === "enroll" ? AddIcon : RefreshIcon}
            disabled={disabled}
            onClick={() => onAction(wordedAction)}
          >
            {wordedAction.label}
          </Button>
        ) : null}
      </div>
      {view.cancelCommandId ? (
        <Button
          variant="text"
          size="sm"
          icon={CancelIcon}
          disabled={disabled}
          onClick={() => onCancel(view.cancelCommandId as string)}
          className="flex-shrink-0"
        >
          Cancel
        </Button>
      ) : null}
    </li>
  );
}
