"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/Button";
import { Select } from "@/components/Select";
import { useToast } from "@/components/Toast";
import {
  AddIcon,
  AddMemberIcon,
  BiometricIcon,
  CancelIcon,
  CardIcon,
  FaceScanIcon,
  InfoIcon,
  MembersIcon,
  NextIcon,
  RefreshIcon,
  SingleCheckIcon,
  SpinnerIcon,
  WarningIcon,
} from "@/core/ui/icons";
import type { IconType } from "@/core/ui/icons";
import { CREDENTIAL_NAME, canEnrollCredential, panelForDevice, pickDevice, type CredentialKey, type EnrollmentPanelData } from "../enrollment-panel";
import {
  defaultSelection,
  initialTracked,
  outcomeText,
  stepChipLabel,
  stepInstruction,
  stepStatus,
  summarize,
  type StepStatus,
} from "../enrollment-flow";
import { useMemberEnrollment, type EnrollmentApi } from "../use-member-enrollment";

const ICON: Record<CredentialKey, IconType> = { face: FaceScanIcon, fingerprint: BiometricIcon, card: CardIcon };

const FINGER_PATHS = [
  "M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4",
  "M14 13.12c0 2.38 0 6.38-1 8.88",
  "M17.29 21.02c.12-.6.43-2.3.5-3.02",
  "M2 12a10 10 0 0 1 18-6",
  "M2 16h.01",
  "M21.8 16c.2-2 .131-5.354 0-6",
  "M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2",
  "M8.65 22c.21-.66.45-1.32.57-2",
  "M9 6.8a6 6 0 0 1 9 5.2v2",
];

/** The picture on the dark panel while the device waits for the scan. Decorative. */
function ScanArt({ credential }: { credential: CredentialKey }) {
  if (credential === "face") {
    return (
      <div className="relative h-[160px] w-[140px] text-paper" aria-hidden>
        <svg viewBox="0 0 24 24" className="absolute inset-0 h-full w-full" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 7V4a1 1 0 0 1 1-1h3M17 3h3a1 1 0 0 1 1 1v3M21 17v3a1 1 0 0 1-1 1h-3M7 21H4a1 1 0 0 1-1-1v-3" />
        </svg>
        <svg viewBox="0 0 24 24" className="absolute inset-[22%_26%] h-[56%] w-[48%] text-[#6b5c52]" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round">
          <ellipse cx="12" cy="11" rx="8" ry="10" />
          <path d="M9 9.5h.01M15 9.5h.01M9 15s1.2 1.4 3 1.4 3-1.4 3-1.4" />
        </svg>
        <div className="enroll-scan-line absolute left-[8%] right-[8%] top-[48%] h-0.5 bg-[#ff6a3a] shadow-[0_0_14px_3px_rgba(255,106,58,0.55)]" />
      </div>
    );
  }
  if (credential === "fingerprint") {
    return (
      <svg viewBox="0 0 24 24" width="130" height="130" fill="none" strokeWidth="1.1" strokeLinecap="round" aria-hidden>
        {FINGER_PATHS.map((d, i) => (
          <path key={d} d={d} stroke="#4a3d35" className="enroll-ridge" style={{ animationDelay: `${i * 0.2}s` }} />
        ))}
      </svg>
    );
  }
  return (
    <div className="relative h-[150px] w-[220px]" aria-hidden>
      <div className="absolute right-[18px] top-[15px] flex h-[120px] w-[64px] items-end justify-center border-2 border-[#6b5c52] pb-2.5">
        <span className="h-2 w-2 rounded-full bg-[#ff6a3a]" />
      </div>
      {[0, 1, 2].map((i) => (
        <svg key={i} viewBox="0 0 24 24" className="enroll-wave absolute top-[35px] h-20 text-[#ff6a3a]" style={{ right: 84, width: 40 + i * 18, transformOrigin: "right center", animationDelay: `${i * 0.35}s` }} fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
          <path d="M20 3a14 14 0 0 1 0 18" />
        </svg>
      ))}
      <div className="enroll-card absolute left-4 top-[42px] flex h-[58px] w-[92px] flex-col justify-between bg-accent p-2">
        <span className="h-3 w-4 bg-hi" />
        <span className="text-[9px] font-bold tracking-[0.14em] text-white">MYFITDESK</span>
      </div>
    </div>
  );
}

function statusTone(status: StepStatus): { text: string; border: string } {
  switch (status) {
    case "completed": return { text: "text-positive", border: "border-positive/40" };
    case "failed": case "stopped": return { text: "text-accent", border: "border-accent" };
    case "skipped": return { text: "text-mute2", border: "border-line" };
    default: return { text: "text-accent", border: "border-accent/30" };
  }
}

/**
 * The Enroll screen for one member. Pick the check-in methods (what the device already holds is
 * shown, and can be enrolled again), then follow each one on the device. All the real work is the
 * shared enrollment hook's; this decides what to show.
 */
export function EnrollmentFlow({
  memberId,
  memberName,
  memberCode,
  initial,
  initialDeviceId,
  initialCredential,
  canAct,
  timeZone,
  branchSuffix,
  hasMembership,
  api,
}: {
  memberId: string;
  memberName: string;
  memberCode: string;
  initial: EnrollmentPanelData;
  initialDeviceId?: string;
  initialCredential?: CredentialKey;
  /** False for a trainer: they can see where enrollment stands, not change it. */
  canAct: boolean;
  timeZone: string;
  branchSuffix: string;
  /** A live or booked membership exists; the device is given the member's access dates. */
  hasMembership: boolean;
  api?: EnrollmentApi;
}) {
  const router = useRouter();
  const toast = useToast();
  const notify = useMemo(
    () => ({
      offline: (message: string) => toast.error(message),
      backOnline: (label: string) => toast.success(`${label} is connected again.`),
    }),
    [toast],
  );
  const firstName = memberName.split(/\s+/)[0] || "them";
  const enrollment = useMemberEnrollment({ memberId, initial, initialDeviceId, canAct, timeZone, api, notify });
  const { device, selectedPanel, credentialViews, waiting, working, error, notice, noDevice, deviceOptions } = enrollment;

  // Direct re-enrollment links open the method chooser, including its device picker.
  const [tracked, setTracked] = useState<CredentialKey[]>(() =>
    initialCredential ? [] : initialTracked(firstCredentials(initial, initialDeviceId)));
  const [selected, setSelected] = useState<CredentialKey[]>(() => initialCredential ? [initialCredential] : defaultSelection());
  const [skipped, setSkipped] = useState<CredentialKey[]>([]);
  const [starting, setStarting] = useState<CredentialKey[]>([]);

  const selectedKeys = credentialViews.filter(({ key, view, canEnroll }) =>
    canEnroll && selected.includes(key) && view.action).map(({ key }) => key);
  const connected = Boolean(device?.online);
  const startDisabled = !canAct || !device || !hasMembership || selectedKeys.length === 0 || working;

  const memberHref = `/dashboard/members/${memberId}${branchSuffix}`;
  const addHref = `/dashboard/members/new${branchSuffix}`;

  const start = () => {
    const keys = selectedKeys;
    if (!device || keys.length === 0 || !enrollment.requireOnline()) return;
    enrollment.selectDevice(device.id);
    setTracked(keys);
    setSkipped([]);
    setStarting(keys);
    enrollment.enrollMany(keys, () => setStarting([]));
  };

  const steps = credentialViews.filter(({ key }) => tracked.includes(key)).map(({ key, view }) => {
    const status = stepStatus({
      view,
      credentialStatus: selectedPanel.credentials[key].status,
      reading: waiting.includes(key),
      starting: starting.includes(key),
      skipped: skipped.includes(key),
    });
    return { key, view, status };
  });
  const summary = summarize(steps.map((s) => s.status));
  const outcome = outcomeText(firstName, steps);
  const errorStep = steps.length === 1 && steps[0].status === "stopped" ? steps[0].key : null;

  const skip = (key: CredentialKey, commandId: string | null) => {
    if (commandId) enrollment.cancelMany([commandId], () => setSkipped((prev) => [...prev, key]));
    else setSkipped((prev) => [...prev, key]);
  };

  // Requests still waiting for the device. A scan already under way has no id here: it can't be withdrawn.
  const waitingIds = steps.map((s) => s.view.cancelCommandId).filter((id): id is string => Boolean(id));
  const leave = () => {
    if (waitingIds.length === 0) {
      router.push(memberHref);
      return;
    }
    enrollment.cancelMany(waitingIds, () => router.push(memberHref));
  };

  const devicePicker = canAct && deviceOptions.length > 1 ? (
    <div className="flex flex-col gap-1.5 border-[1.5px] border-line bg-paper px-4 py-3 sm:px-6">
      <span className="text-[11px] font-bold text-mute">Enroll on</span>
      <Select
        options={deviceOptions}
        value={device?.id ?? ""}
        disabled={working || summary.running}
        onChange={(id) => {
          if (id === device?.id) return;
          enrollment.selectDevice(id);
          const credentials = panelForDevice(enrollment.panel, id).credentials;
          setTracked(initialTracked(credentials));
          setSkipped([]);
          setSelected(initialCredential ? [initialCredential] : defaultSelection());
        }}
        aria-label="Device to enroll on"
      />
    </div>
  ) : null;

  const deviceStrip = (
    <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 bg-ink px-4 py-3 text-paper">
      <div className="flex min-w-0 items-center gap-2.5 text-[13px]">
        <span className="flex size-6 flex-shrink-0 items-center justify-center bg-hi text-ink">
          <BiometricIcon size={15} aria-hidden />
        </span>
        <span className="min-w-0 truncate">
          <b>{memberName}</b> <span className="text-faint">· ID {memberCode}</span>
        </span>
      </div>
      {device ? (
        <span className="flex items-center gap-2 text-[12px] font-medium">
          <span aria-hidden className={`size-2 rounded-full ${connected ? "bg-positive-on-ink" : "bg-accent"}`} />
          {device.label} · {connected ? "Connected" : "Not responding"}
        </span>
      ) : null}
    </div>
  );

  const notes = (
    <>
      {canAct && device && !connected ? (
        <p className="flex gap-2 text-[12px] leading-relaxed text-accent">
          <WarningIcon size={15} aria-hidden className="mt-0.5 flex-shrink-0" />
          {device.label} isn&rsquo;t connected right now. Check that it&rsquo;s powered on and on the network. This updates by itself when it&rsquo;s back.
        </p>
      ) : null}
      {noDevice ? (
        <p className="flex gap-2 text-[12px] leading-relaxed text-mute">
          <WarningIcon size={15} aria-hidden className="mt-0.5 flex-shrink-0" />
          No device is linked to this branch yet. Contact MyFitDesk support to link one.
        </p>
      ) : null}
      {notice && waiting.length === 0 ? (
        <p role="status" className="flex items-center gap-2 text-[12px] text-mute">
          <SpinnerIcon size={13} aria-hidden className="flex-shrink-0 animate-spin" />
          {notice}
        </p>
      ) : null}
      {error && !errorStep ? (
        <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {error}
        </p>
      ) : null}
    </>
  );

  // ------------------------------------------------------------------ pick
  if (steps.length === 0) {
    return (
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-3.5">
        {deviceStrip}
        {devicePicker}
        <section className="flex flex-col gap-4 border-[1.5px] border-line bg-paper px-4 py-5 sm:px-6">
          <div className="flex flex-col gap-1.5">
            <h2 className="font-display text-[18px] tracking-[-0.02em] text-ink">Device enrollment</h2>
            <p className="max-w-[56ch] text-[12.5px] leading-relaxed text-mute">
              Choose what to capture on the device. What {firstName} already has is marked, and can be enrolled again.
            </p>
          </div>

          {!hasMembership ? (
            <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              {firstName} has no membership yet. Add one first, so the device is given the right access dates.
            </p>
          ) : null}

          {initialCredential && device && !canEnrollCredential(device, initialCredential) ? (
            <p className="text-[12px] text-mute">
              {CREDENTIAL_NAME[initialCredential]} enrollment from MyFitDesk is unavailable on {device.label}.
            </p>
          ) : null}

          {/* Edge to edge inside the card, so a selected row's tint has no gaps and the content keeps the card's own side padding. */}
          <ul className="-mx-4 flex flex-col divide-y divide-line border-y border-line sm:-mx-6">
            {credentialViews.map(({ key, view, canEnroll }) => {
              const Icon = ICON[key];
              const on = selectedKeys.includes(key);
              const enrolled = view.tone === "ok";
              const selectable = canAct && canEnroll && Boolean(view.action) && view.tone !== "busy";
              return (
                <li key={key}>
                  <button
                    type="button"
                    aria-pressed={on}
                    disabled={!selectable}
                    onClick={() => setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))}
                    className={`flex w-full items-center gap-3.5 px-4 py-4 text-left sm:px-6 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink enabled:hover:bg-accent/5 disabled:cursor-not-allowed disabled:opacity-60 ${on ? "bg-accent/8" : ""}`}
                  >
                    <span className={`flex size-[46px] flex-shrink-0 items-center justify-center border-[1.5px] bg-paper ${on ? "border-accent text-accent" : "border-line text-ink"}`}>
                      <Icon size={23} strokeWidth={1.5} aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13.5px] font-bold text-ink">{CREDENTIAL_NAME[key]}</span>
                      <span className="mt-0.5 block text-[11.5px] leading-snug text-mute">
                        {enrolled ? (view.detail ?? "Saved on the device") : (view.detail ?? "Not enrolled yet")}
                      </span>
                    </span>
                    <span className={`flex flex-shrink-0 flex-col items-end gap-1 text-[11.5px] font-bold ${enrolled ? "text-positive" : view.tone === "bad" ? "text-accent" : "text-mute"}`}>
                      <span className="flex items-center gap-1.5">
                        {enrolled ? <SingleCheckIcon size={14} aria-hidden /> : null}
                        {view.headline}
                      </span>
                      {canEnroll ? <span className={`flex items-center gap-1.5 border-[1.5px] px-2 py-0.5 text-[11px] ${on ? "border-accent bg-accent text-white" : "border-line text-ink"}`}>
                        {on ? <SingleCheckIcon size={12} aria-hidden /> : null}
                        {on ? (enrolled ? "Re-enroll" : "Selected") : enrolled ? "Re-enroll?" : "Select"}
                      </span> : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {canAct && device && hasMembership && selectedKeys.length === 0 ? (
            <p className="text-[12px] text-mute">Select at least one method to start.</p>
          ) : null}

          {credentialViews.some(({ key, view }) => selectedKeys.includes(key) && view.tone === "ok") ? (
            <p className="flex gap-2 text-[12px] leading-relaxed text-mute">
              <InfoIcon size={15} aria-hidden className="mt-0.5 flex-shrink-0" />
              Enrolling again replaces what the device holds for {firstName}, who will need to be at the device.
            </p>
          ) : null}

          {notes}

          <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
            <Button variant="text" icon={MembersIcon} href={memberHref}>View member</Button>
            <Button variant="primary" icon={AddIcon} disabled={startDisabled} pending={working} pendingLabel="Sending…" onClick={start}>
              {selectedKeys.length > 0
                ? `Start enrollment · ${selectedKeys.map((k) => CREDENTIAL_NAME[k].toLowerCase()).join(" + ")}`
                : "Start enrollment"}
            </Button>
          </div>
        </section>
      </div>
    );
  }

  // -------------------------------------------------------------- progress
  const segmentClass = (s: StepStatus) =>
    s === "completed" ? "bg-positive" : s === "failed" || s === "stopped" ? "bg-accent/40" : s === "skipped" ? "bg-line" : "bg-accent";

  return (
    <div className="mx-auto flex w-full max-w-[860px] flex-col gap-3.5">
      {deviceStrip}
      {devicePicker}

      <section className="flex flex-col border-[1.5px] border-line bg-paper">
        {summary.finished ? (
          <div className="enroll-in flex items-center gap-4 border-b border-line px-4 py-5 sm:px-6">
            <span className={`flex size-12 flex-shrink-0 items-center justify-center text-white ${summary.completed > 0 ? "bg-positive" : "bg-ink"}`}>
              {summary.completed > 0 ? <SingleCheckIcon size={26} aria-hidden /> : <InfoIcon size={24} aria-hidden />}
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <h2 className="font-display text-[19px] leading-tight tracking-[-0.02em] text-ink">{outcome.title}</h2>
              <p className="text-[12.5px] leading-relaxed text-mute">{outcome.detail}</p>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-b border-line px-4 py-4 sm:px-6">
            <div className="flex flex-col gap-0.5">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-mute2">Device access</span>
              <h2 className="font-display text-[18px] leading-tight tracking-[-0.02em] text-ink">Setting up {firstName} on the device</h2>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex gap-1" aria-hidden>
                {steps.map((s) => (
                  <span key={s.key} className={`h-1.5 w-7 ${segmentClass(s.status)}`} />
                ))}
              </div>
              <span className="text-[12.5px] font-bold text-ink">{summary.completed} of {summary.total} completed</span>
            </div>
          </div>
        )}

        <ol className="flex flex-col px-4 sm:px-6" aria-live="polite">
          {steps.map((step, index) => {
            const { key, view, status } = step;
            const Icon = ICON[key];
            const last = index === steps.length - 1;
            const tone = statusTone(status);
            const running = status === "active";
            const instruction = stepInstruction(key, firstName);
            const box =
              status === "completed" ? "border-positive bg-positive text-white"
                : running ? "border-accent bg-ink text-white"
                  : status === "failed" || status === "stopped" ? "border-accent text-accent"
                    : "border-line text-mute2";
            return (
              <li key={key} className="grid grid-cols-[42px_minmax(0,1fr)] gap-x-3.5">
                <div className="flex flex-col items-center">
                  <span className={`mt-3 flex size-[42px] flex-shrink-0 items-center justify-center border-[1.5px] transition-colors ${box}`}>
                    {status === "completed" ? <SingleCheckIcon size={20} aria-hidden /> : <Icon size={20} strokeWidth={1.5} aria-hidden />}
                  </span>
                  {!last ? <span aria-hidden className={`min-h-3 w-[1.5px] flex-1 ${status === "completed" ? "bg-positive" : "bg-line"}`} /> : null}
                </div>
                <div className="flex min-w-0 flex-col py-3">
                  <div className="flex min-h-[42px] flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-[14.5px] font-bold text-ink">{CREDENTIAL_NAME[key]}</span>
                      <span className="text-[11.5px] text-mute2">
                        {status === "completed" ? "Saved to the device"
                          : status === "skipped" ? "Skipped · add it later from the profile"
                            : status === "queued" ? "Waiting for its turn on the device"
                              : status === "failed" || status === "stopped" ? "Completed steps are kept"
                                : "In progress on the device"}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {status === "queued" && view.cancelCommandId ? (
                        <Button variant="text" size="sm" icon={NextIcon} disabled={working} onClick={() => skip(key, view.cancelCommandId)}>Skip</Button>
                      ) : null}
                      <span className={`flex items-center gap-1.5 whitespace-nowrap border px-2 py-1 text-[11.5px] font-bold ${tone.text} ${tone.border}`}>
                        {status === "starting" || status === "reading" || status === "queued" || status === "active" ? <SpinnerIcon size={12} aria-hidden className="animate-spin" /> : null}
                        {status === "completed" ? <SingleCheckIcon size={12} aria-hidden /> : null}
                        {stepChipLabel(status, view)}
                      </span>
                    </div>
                  </div>

                  {running ? (
                    <div className="enroll-in mt-3 flex flex-wrap gap-5">
                      <div className="relative flex h-[200px] w-full max-w-[250px] flex-shrink-0 items-center justify-center overflow-hidden bg-ink sm:w-[250px]">
                        <ScanArt credential={key} />
                      </div>
                      <div className="flex min-w-0 flex-1 basis-[220px] flex-col gap-3">
                        <div className="flex flex-col gap-1.5">
                          <p className="font-display text-[19px] leading-tight tracking-[-0.02em] text-ink">{instruction.instruction}</p>
                          <p className="text-[12.5px] leading-relaxed text-mute">{instruction.tip}</p>
                        </div>
                        <ul className="flex flex-col gap-2 border-t border-line pt-3 text-[12.5px]">
                          <li className="flex items-center gap-2.5 text-mute">
                            <SingleCheckIcon size={14} aria-hidden className="text-positive" />
                            Request sent
                          </li>
                          <li className="flex items-center gap-2.5 font-bold text-ink">
                            <SpinnerIcon size={14} aria-hidden className="animate-spin text-accent" />
                            {view.detail ?? view.headline}
                          </li>
                        </ul>
                      </div>
                    </div>
                  ) : null}

                  {status === "failed" || status === "stopped" ? (
                    <div className="enroll-in mt-2.5 flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-[1.5px] border-accent bg-accent/8 px-4 py-3.5">
                      <p className="flex min-w-0 flex-1 basis-[240px] gap-2.5 text-[12.5px] leading-relaxed text-ink">
                        <WarningIcon size={17} aria-hidden className="mt-0.5 flex-shrink-0 text-accent" />
                        {status === "stopped"
                          ? (errorStep === key && error ? <span role="alert">{error}</span> : "No enrollment request is waiting for this method.")
                          : (view.detail ?? "The device did not finish this.")}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" size="sm" icon={NextIcon} disabled={working} onClick={() => skip(key, view.cancelCommandId)}>
                          {view.cancelCommandId ? "Cancel request" : "Skip method"}
                        </Button>
                        {canAct && device && (view.action || status === "stopped") ? (
                          <Button variant="primary" size="sm" icon={status === "stopped" ? AddIcon : RefreshIcon} disabled={working} onClick={() => (view.action ? enrollment.onAction(key, view.action) : enrollment.enroll(key))}>
                            {status === "stopped" ? "Enroll" : "Retry"}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>

        <div className="flex flex-col gap-3 border-t border-line bg-sand/50 px-4 py-3.5 sm:px-6">
          {notes}
          <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
            {summary.finished ? (
              <>
                <Button variant="text" icon={AddIcon} onClick={() => { setTracked([]); setSkipped([]); setSelected(defaultSelection()); }}>
                  Enroll another method
                </Button>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" icon={AddMemberIcon} href={addHref}>Add another member</Button>
                  <Button variant="primary" icon={MembersIcon} href={memberHref}>View member</Button>
                </div>
              </>
            ) : (
              <>
                <p className="flex min-w-0 flex-1 basis-[260px] gap-2 text-[12px] leading-relaxed text-mute">
                  <InfoIcon size={15} aria-hidden className="mt-0.5 flex-shrink-0" />
                  {summary.needsAttention
                    ? `Retry, or skip a method. ${firstName} stays a member either way.`
                    : `Stay with ${firstName} at the device. A scan already under way can't be cancelled from here, and carries on if you leave this page.`}
                </p>
                {/* "Skip for now" only means something while a request is still waiting to be collected. */}
                {waitingIds.length > 0 ? (
                  <Button variant="secondary" icon={CancelIcon} disabled={working} onClick={leave}>
                    Skip for now
                  </Button>
                ) : (
                  <Button variant="secondary" icon={MembersIcon} href={memberHref}>
                    View member
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

/** The credential state on the device the screen opens with. */
function firstCredentials(panel: EnrollmentPanelData, initialDeviceId?: string) {
  return panelForDevice(panel, pickDevice(panel.devices, initialDeviceId ?? null)?.id ?? null).credentials;
}
