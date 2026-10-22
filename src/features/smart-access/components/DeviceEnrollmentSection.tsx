"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { IconButton } from "@/components/IconButton";
import { SectionHeading } from "@/components/SectionHeading";
import { Select } from "@/components/Select";
import { AddIcon, BiometricIcon, CancelIcon, FaceScanIcon, RefreshIcon, SingleCheckIcon, SpinnerIcon, WarningIcon } from "@/core/ui/icons";
import type { IconType } from "@/core/ui/icons";
import { cancelMemberEnrollment, getMemberEnrollmentPanelAction, requestMemberEnrollment, type EnrollmentPanelResult } from "../actions";
import {
  CREDENTIAL_NAME,
  credentialView,
  needsPolling,
  pickDevice,
  type CredentialAction,
  type CredentialKey,
  type CredentialView,
  type EnrollmentPanelData,
} from "../enrollment-panel";

/** The three calls the panel makes. Real ones by default; a preview or test can supply its own. */
export type EnrollmentApi = {
  poll(memberId: string): Promise<EnrollmentPanelResult>;
  request(memberId: string, credential: CredentialKey, deviceId: string): Promise<EnrollmentPanelResult>;
  cancel(memberId: string, commandId: string): Promise<EnrollmentPanelResult>;
};

const realApi: EnrollmentApi = {
  poll: getMemberEnrollmentPanelAction,
  request: requestMemberEnrollment,
  cancel: cancelMemberEnrollment,
};

const POLL_MS = 4000;

const ICON: Record<CredentialKey, IconType> = { face: FaceScanIcon, fingerprint: BiometricIcon };

const ACTION_ICON: Record<CredentialAction["kind"], IconType> = { enroll: AddIcon, reenroll: RefreshIcon, retry: RefreshIcon };

const REPLACES: Record<CredentialKey, string> = {
  face: "The device will replace the face it holds for this member.",
  fingerprint: "The device will replace the first fingerprint it holds for this member.",
};

/**
 * Face and fingerprint enrollment from Member Details. Buttons are icon-only
 * (each carries its action as its accessible name and tooltip); the words
 * live in the status line beside them. The panel keeps asking the server
 * while the device owes an answer, so "Go to the device" turns into
 * "Enrolled" without a refresh.
 */
export function DeviceEnrollmentSection({
  memberId,
  initial,
  canAct,
  timeZone,
  api = realApi,
}: {
  memberId: string;
  initial: EnrollmentPanelData;
  /** False for a trainer: they can see where enrollment stands, not change it. */
  canAct: boolean;
  timeZone: string;
  api?: EnrollmentApi;
}) {
  const [panel, setPanel] = useState(initial);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<CredentialKey | null>(null);
  const [working, startWork] = useTransition();
  const inFlight = useRef(false);

  const device = pickDevice(panel.devices, deviceId);
  const polling = needsPolling(panel);

  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(async () => {
      if (inFlight.current || document.visibilityState !== "visible") return;
      inFlight.current = true;
      try {
        const result = await api.poll(memberId);
        if (result.panel) setPanel(result.panel);
      } catch {
        // The next tick tries again.
      } finally {
        inFlight.current = false;
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [polling, api, memberId]);

  const apply = useCallback((result: EnrollmentPanelResult) => {
    setError(result.error);
    if (result.panel) setPanel(result.panel);
  }, []);

  const enroll = (credential: CredentialKey) => {
    if (!device) return;
    setError(null);
    startWork(async () => {
      try {
        apply(await api.request(memberId, credential, device.id));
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
            <Select
              options={deviceOptions}
              value={device?.id ?? ""}
              onChange={setDeviceId}
              aria-label="Device to enroll on"
            />
          </div>
        ) : null}

        <ul className="flex flex-col">
          {(["face", "fingerprint"] as const).map((key) => {
            const view = credentialView(key, panel.credentials[key], {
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

        {!panel.enrollmentId && canAct && device ? (
          <p className="border-t border-line px-3.5 py-2.5 text-[11.5px] text-mute">
            The first enrollment gives this member an ID and adds them to the device.
          </p>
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
