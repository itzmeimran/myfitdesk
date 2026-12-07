"use client";

import { useState } from "react";
import { Button } from "@/components/Button";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { SectionHeading } from "@/components/SectionHeading";
import { Select } from "@/components/Select";
import { AddIcon, BiometricIcon, CancelIcon, CardIcon, FaceScanIcon, LinkIcon, RefreshIcon, RejectIcon, SingleCheckIcon, SpinnerIcon, WarningIcon } from "@/core/ui/icons";
import type { IconType } from "@/core/ui/icons";
import {
  CREDENTIAL_NAME,
  type CredentialAction,
  type CredentialKey,
  type CredentialView,
  type EnrollmentPanelData,
} from "../enrollment-panel";
import { useMemberEnrollment, type EnrollmentApi } from "../use-member-enrollment";

import { K90FingerprintBackup } from "./K90FingerprintBackup";

export type { EnrollmentApi };

const REPLACES: Record<CredentialKey, string> = {
  face: "The device will replace the face it holds for this member.",
  fingerprint: "The device will replace the first fingerprint it holds for this member.",
  card: "The device will replace the RFID card it holds for this member.",
};
const CREDENTIAL_ICON: Record<CredentialKey, IconType> = { face: FaceScanIcon, fingerprint: BiometricIcon, card: CardIcon };

/**
 * Device enrollment on Member Details. (Add member and Edit member link to the Enroll screen instead.)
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
  api,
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
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const {
    panel, device, selectedPanel, hasId, removalPending, credentialViews, noDevice, deviceOptions,
    error, notice, waiting, working, confirming, setConfirming, candidateId, setCandidateId,
    enroll, cancel, onAction, linkExisting, syncAccess, removeFromDevice, selectDevice,
  } = useMemberEnrollment({ memberId, initial, canAct, timeZone, autoRequest, api });

  return (
    <div className="flex flex-col border-[1.5px] border-line bg-paper px-4 py-5 sm:px-5">
      <SectionHeading label="Device enrollment" note={device?.label ?? undefined} />

      <div className="mt-3 flex flex-col">
        {canAct && panel.devices.length > 1 ? (
          <div className="flex flex-col gap-1.5 border-b border-line px-3.5 py-3">
            <span className="text-[11px] font-bold text-mute" id={`enroll-device-${memberId}`}>
              Enroll on
            </span>
            <Select options={deviceOptions} value={device?.id ?? ""} onChange={selectDevice} aria-label="Device to enroll on" />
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
            {device.label} isn&rsquo;t connected right now. Check that it&rsquo;s powered on and on the network. This updates by itself when it&rsquo;s back.
          </p>
        ) : null}

        {!hasId && canAct && device ? (
          <p className="px-1 pt-3 text-[11.5px] leading-relaxed text-mute">
            {memberName} is added to the device with their member ID.
          </p>
        ) : selectedPanel.enrollmentId ? (
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-3 text-[11.5px] text-mute">
            <p>Device ID {selectedPanel.enrollmentId}</p>
            {removalPending ? (
              <span className="flex items-center gap-1.5 font-bold text-accent"><SpinnerIcon size={13} aria-hidden className="animate-spin" />Removing old ID and verifying device</span>
            ) : canAct && removeFromDevice ? (
              <Button variant="text" size="sm" icon={RejectIcon} disabled={working} onClick={() => setConfirmRemoval(true)}>Change device ID</Button>
            ) : null}
          </div>
        ) : null}

        {canAct && device ? (
          <K90FingerprintBackup key={device.id} memberId={memberId} deviceId={device.id}
            online={device.online} enrolledAt={selectedPanel.credentials.fingerprint.enrolledAt} />
        ) : null}

        {selectedPanel.access ? (
          <div className="flex flex-col gap-1.5 border-t border-line px-3.5 py-3 text-[11.5px] text-mute">
            <p>{selectedPanel.access.pending ? "Door access update pending" : "Membership dates confirmed on this device"}</p>
            {selectedPanel.access.pending && !selectedPanel.access.canSync ? <p>Waiting for this device&apos;s access-update checks to be completed.</p> : null}
            {selectedPanel.access.error ? <p>{selectedPanel.access.error}</p> : null}
            {canAct && device && selectedPanel.access.canSync && syncAccess ? (
              <Button variant="text" size="sm" icon={RefreshIcon} disabled={working} onClick={syncAccess}>Sync door access</Button>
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

      <ConfirmSheet
        open={confirmRemoval}
        onClose={() => setConfirmRemoval(false)}
        eyebrow={device?.label ?? "Smart Access"}
        title="Change this device ID?"
        confirmLabel="Remove old ID"
        pendingLabel="Removing…"
        tone="danger"
        icon={RejectIcon}
        pending={working}
        onConfirm={() => {
          removeFromDevice?.();
          setConfirmRemoval(false);
        }}
      >
        <p className="text-[12.5px] leading-relaxed text-ink">
          MyFitDesk will remove only device ID {selectedPanel.enrollmentId ?? "—"} from this device, including its saved credentials and dates. A complete user-list check must confirm the removal before you can link or enroll a replacement ID. Other devices are unchanged.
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
