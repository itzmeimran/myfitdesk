"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/Button";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { IconButton } from "@/components/IconButton";
import { SectionHeading } from "@/components/SectionHeading";
import { Select } from "@/components/Select";
import { AddIcon, BiometricIcon, CancelIcon, FaceScanIcon, LinkIcon, RefreshIcon, SingleCheckIcon, SpinnerIcon, WarningIcon } from "@/core/ui/icons";
import type { IconType } from "@/core/ui/icons";
import {
  cancelMemberEnrollment,
  getMemberEnrollmentPanelAction,
  linkDeviceIdToMember,
  prepareDeviceForEnrollment,
  requestMemberEnrollment,
  type EnrollmentPanelResult,
} from "../actions";
import {
  AUTO_RETRY_MAX,
  AUTO_RETRY_MS,
  CREDENTIAL_NAME,
  candidateNote,
  credentialView,
  needsPolling,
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
  link(memberId: string, enrollmentId: string): Promise<EnrollmentPanelResult>;
  /** Optional: ask for the device's users to be read ahead of time. */
  prepare?(deviceId: string): Promise<void>;
};

const realApi: EnrollmentApi = {
  poll: getMemberEnrollmentPanelAction,
  request: requestMemberEnrollment,
  cancel: cancelMemberEnrollment,
  link: linkDeviceIdToMember,
  prepare: prepareDeviceForEnrollment,
};

const POLL_MS = 4000;

const ICON: Record<CredentialKey, IconType> = { face: FaceScanIcon, fingerprint: BiometricIcon };

const ACTION_ICON: Record<CredentialAction["kind"], IconType> = { enroll: AddIcon, reenroll: RefreshIcon, retry: RefreshIcon };

const REPLACES: Record<CredentialKey, string> = {
  face: "The device will replace the face it holds for this member.",
  fingerprint: "The device will replace the first fingerprint it holds for this member.",
};

/** A credential whose request is waiting for MyFitDesk to finish reading the device's users. */
const READING_VIEW: CredentialView = {
  headline: "Reading the device",
  detail: "MyFitDesk is reading the users on the device so it can pick a number nobody has. This starts by itself.",
  tone: "busy",
  busy: true,
  action: null,
  cancelCommandId: null,
};

/**
 * Device enrollment on Member Details and on the Add member success screen. Buttons
 * are icon-only (each carries its action as its accessible name and tooltip); the
 * words live in the status line beside them. The panel keeps asking the server while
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
  const [working, startWork] = useTransition();
  const inFlight = useRef(false);

  const device = pickDevice(panel.devices, deviceId);
  const hasId = Boolean(panel.enrollmentId);
  const polling = needsPolling(panel);

  // A member with no number yet will need the device's users read before the first enrollment.
  // Ask for that now, once, so it is done by the time someone presses enroll.
  const preparedFor = useRef<string | null>(null);
  const deviceToPrepare = canAct && !hasId ? (device?.id ?? null) : null;
  useEffect(() => {
    if (!deviceToPrepare || preparedFor.current === deviceToPrepare) return;
    preparedFor.current = deviceToPrepare;
    void api.prepare?.(deviceToPrepare)?.catch(() => {});
  }, [deviceToPrepare, api]);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const result = await api.poll(memberId);
      if (result.panel) setPanel(result.panel);
    } catch {
      // The next tick tries again.
    } finally {
      inFlight.current = false;
    }
  }, [api, memberId]);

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
    (credential: CredentialKey, result: EnrollmentPanelResult) => {
      apply(result);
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
        settle(credential, result);
        stillReading = Boolean(result.notice);
      } catch {
        stillReading = true; // a network blip: try again on the next round
      }
      const next = attempt + 1;
      if (stillReading && next >= AUTO_RETRY_MAX) {
        setError("Reading the device is taking longer than expected. Press the button again in a minute.");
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
        settle(credential, await api.request(memberId, credential, device.id));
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

  const link = (enrollmentId: string) => {
    setError(null);
    startWork(async () => {
      try {
        apply(await api.link(memberId, enrollmentId));
      } catch {
        setError("Couldn't reach MyFitDesk. Check your connection and try again.");
      }
    });
  };

  const onAction = (credential: CredentialKey, action: CredentialAction) => {
    if (action.kind === "reenroll") setConfirming(credential);
    else enroll(credential);
  };

  const noDevice = panel.devices.length === 0;
  const deviceOptions = panel.devices.map((d) => ({ value: d.id, label: `${d.label} (${d.branchName})` }));

  return (
    <div className="flex flex-col gap-2.5">
      <SectionHeading label="Device enrollment" note={panel.enrollmentId ? `ID ${panel.enrollmentId}` : undefined} />

      <div className="flex flex-col border-[1.5px] border-line bg-paper">
        {canAct && panel.devices.length > 1 ? (
          <div className="flex flex-col gap-1.5 border-b border-line px-3.5 py-3">
            <span className="text-[11px] font-bold text-mute" id={`enroll-device-${memberId}`}>
              Enroll on
            </span>
            <Select options={deviceOptions} value={device?.id ?? ""} onChange={setDeviceId} aria-label="Device to enroll on" />
          </div>
        ) : null}

        <ul className="flex flex-col">
          {(["face", "fingerprint"] as const).map((key) => {
            const view = waiting.includes(key)
              ? READING_VIEW
              : credentialView(key, panel.credentials[key], {
                  canAct: canAct && Boolean(device),
                  timeZone,
                  commands: panel.commands,
                });
            return (
              <CredentialRow
                key={key}
                credential={key}
                view={view}
                disabled={working}
                onAction={(action) => onAction(key, action)}
                onCancel={cancel}
              />
            );
          })}
        </ul>

        {!hasId && canAct && device ? (
          <p className="border-t border-line px-3.5 py-2.5 text-[11.5px] text-mute">
            The first enrollment adds {memberName} to the device with the next free number.
          </p>
        ) : null}

        {!hasId && panel.candidates.length > 0 ? (
          <div className="flex flex-col border-t border-line">
            <p className="px-3.5 pt-3 text-[11.5px] font-bold text-ink">Already added on the device?</p>
            <p className="px-3.5 pb-2 text-[11.5px] text-mute">
              If {memberName} was added on the device itself, pick the number it gave them instead of enrolling again.
            </p>
            <ul className="flex flex-col" aria-label="Numbers the device has reported">
              {panel.candidates.map((candidate) => (
                <li
                  key={candidate.enrollmentId}
                  className="flex flex-col gap-2 border-t border-line px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="text-[13px] font-bold text-ink">ID {candidate.enrollmentId}</p>
                    <p className="text-[11.5px] text-mute">{candidateNote(candidate, timeZone)}</p>
                  </div>
                  {canAct ? (
                    <Button variant="secondary" size="sm" icon={LinkIcon} disabled={working} onClick={() => link(candidate.enrollmentId)}>
                      This is {memberName}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {noDevice ? (
          <p className="flex gap-2 border-t border-line px-3.5 py-2.5 text-[11.5px] text-mute">
            <WarningIcon size={14} aria-hidden className="mt-0.5 flex-shrink-0" />
            No device is linked to this branch yet. Contact MyFitDesk support to link one.
          </p>
        ) : null}
        {device && !device.online && canAct ? (
          <p className="flex gap-2 border-t border-line px-3.5 py-2.5 text-[11.5px] text-mute">
            <WarningIcon size={14} aria-hidden className="mt-0.5 flex-shrink-0" />
            {device.label} hasn&rsquo;t been in touch for a few minutes. Enrollment starts when it reconnects.
          </p>
        ) : null}
        {notice ? (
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

function CredentialRow({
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
  const Icon = ICON[credential];
  const toneClass =
    view.tone === "ok" ? "text-positive" : view.tone === "bad" || view.tone === "busy" ? "text-accent" : "text-mute";
  return (
    <li className="flex items-center gap-3 border-t border-line px-3.5 py-3 first:border-t-0">
      <span
        className={`flex h-9 w-9 flex-shrink-0 items-center justify-center border-[1.5px] ${
          view.tone === "ok" ? "border-positive/45 text-positive" : "border-line text-mute"
        }`}
        aria-hidden
      >
        <Icon size={18} />
      </span>

      <div className="min-w-0 flex-1" aria-live="polite">
        <p className="flex items-center gap-1.5 text-[13px] font-bold text-ink">
          {CREDENTIAL_NAME[credential]}
          <span className={`flex items-center gap-1 text-[12px] font-bold ${toneClass}`}>
            {view.busy ? <SpinnerIcon size={13} aria-hidden className="animate-spin" /> : null}
            {view.tone === "ok" ? <SingleCheckIcon size={13} aria-hidden /> : null}
            {view.headline}
          </span>
        </p>
        {view.detail ? <p className="text-[11.5px] leading-snug text-mute">{view.detail}</p> : null}
      </div>

      <div className="flex flex-shrink-0 items-center gap-2">
        {view.cancelCommandId ? (
          <IconButton
            icon={CancelIcon}
            label={`Cancel ${CREDENTIAL_NAME[credential].toLowerCase()} enrollment`}
            disabled={disabled}
            onClick={() => onCancel(view.cancelCommandId as string)}
          />
        ) : null}
        {view.action ? (
          <IconButton
            icon={ACTION_ICON[view.action.kind]}
            label={view.action.label}
            disabled={disabled}
            onClick={() => onAction(view.action as CredentialAction)}
          />
        ) : null}
      </div>
    </li>
  );
}
