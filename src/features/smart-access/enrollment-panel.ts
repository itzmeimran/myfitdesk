/**
 * What the "Device enrollment" panel on Member Details shows and allows.
 * Pure (no imports of icons, React or the database), so the wording and the
 * rules are tested directly and the component only renders the result.
 *
 * The statuses come from the enrollment-ID ledger (migration 0122), which the
 * device's own results keep up to date:
 *   none -> pending (queued, the device has not picked it up)
 *        -> awaiting_device (sent: the person must now use the device)
 *        -> enrolled | failed
 */

export type CredentialKey = "face" | "fingerprint" | "card";
export type CredentialStatus = "none" | "pending" | "awaiting_device" | "installing" | "unverified" | "enrolled" | "failed";

export type CredentialInfo = {
  status: CredentialStatus;
  enrolledAt: string | null;
  /** A later attempt to enroll it again did not finish. What was enrolled before is still on the device. */
  lastAttemptFailed?: boolean;
};

export type PanelDevice = {
  id: string;
  label: string;
  branchName: string;
  sameBranch: boolean;
  online: boolean;
  supportedCredentials?: readonly CredentialKey[];
  remoteCardEnrollment?: boolean;
};

export const CREDENTIAL_KEYS = ["face", "fingerprint", "card"] as const;

export function deviceCredentials(device?: PanelDevice | null): readonly CredentialKey[] {
  return device?.supportedCredentials ?? CREDENTIAL_KEYS;
}

export function canEnrollCredential(device: PanelDevice | null, credential: CredentialKey): boolean {
  return Boolean(device && deviceCredentials(device).includes(credential) &&
    (credential !== "card" || device.remoteCardEnrollment !== false));
}

export type OutstandingCommand = {
  id: string;
  kind: string;
  status: "queued" | "sent";
  credential: CredentialKey | null;
  createdAt?: string;
  sentAt?: string | null;
  captureCompletedAt?: string | null;
  handbackAuthorizedAt?: string | null;
};

/** What a person is told when they try to enroll while the door device is not connected. Shared by the screen and the server. */
export const DEVICE_OFFLINE_MESSAGE =
  "Can't reach the door device. Check that it's powered on and connected to the network, then try again.";

/** Give a person time to complete the scan, then offer a fresh attempt. */
export const ENROLLMENT_RESPONSE_MS = 2 * 60 * 1000;

/** A number the device reported that nobody holds yet: possibly the person who was just added on it. */
export type DeviceIdCandidate = { enrollmentId: string; firstSeenAt: string; faceEnrolled: boolean };

export type EnrollmentPanelData = {
  enrollmentId: string | null;
  /** The old ID is disabled while its scoped delete and complete after-read finish. */
  removalPending?: boolean;
  access?: { pending: boolean; canSync: boolean; confirmedAt: string | null; error: string | null };
  /** Only filled while the member has no ID: the numbers the device has reported that no one holds. */
  candidates: DeviceIdCandidate[];
  credentials: Record<CredentialKey, CredentialInfo>;
  devices: PanelDevice[];
  commands: OutstandingCommand[];
  /** 0134: the selected device's PIN and credential state; no cross-device fallback. */
  deviceEnrollments?: Record<string, DeviceEnrollmentState>;
};

export type DeviceEnrollmentState = Pick<EnrollmentPanelData, "enrollmentId" | "removalPending" | "candidates" | "credentials" | "commands" | "access">;

export function panelForDevice(panel: EnrollmentPanelData, deviceId: string | null): EnrollmentPanelData {
  if (!panel.deviceEnrollments || !deviceId) return panel;
  const state = panel.deviceEnrollments[deviceId];
  return { ...panel, ...(state ?? { access: undefined, enrollmentId: null, candidates: [], credentials: EMPTY_ENROLLMENT_PANEL.credentials, commands: [] }) };
}

/**
 * One credential as the panel shows it, from the ledger's columns.
 *
 * A failed attempt never removes what is already stored: `enrolledAt` is only ever stamped by a
 * success, so a credential that failed AFTER having been enrolled is still enrolled, with a note
 * that the latest attempt did not finish. (Migration 0129 stops the database writing 'failed'
 * over an enrolled credential; this also reads rows written before it.)
 */
export function credentialInfo(status: unknown, enrolledAt: string | null | undefined, retryFailedAt?: string | null): CredentialInfo {
  const parsed = parseCredentialStatus(status);
  const stamped = enrolledAt ?? null;
  if (parsed === "failed" && stamped) return { status: "enrolled", enrolledAt: stamped, lastAttemptFailed: true };
  if (parsed === "enrolled" && retryFailedAt) return { status: "enrolled", enrolledAt: stamped, lastAttemptFailed: true };
  return { status: parsed, enrolledAt: stamped };
}

export const EMPTY_ENROLLMENT_PANEL: EnrollmentPanelData = {
  enrollmentId: null,
  candidates: [],
  credentials: {
    face: { status: "none", enrolledAt: null },
    fingerprint: { status: "none", enrolledAt: null },
    card: { status: "none", enrolledAt: null },
  },
  devices: [],
  commands: [],
};

export const CREDENTIAL_NAME: Record<CredentialKey, string> = { face: "Face", fingerprint: "Fingerprint", card: "RFID card" };

const STATUSES: readonly CredentialStatus[] = ["none", "pending", "awaiting_device", "installing", "unverified", "enrolled", "failed"];

export function parseCredentialStatus(value: unknown): CredentialStatus {
  return typeof value === "string" && (STATUSES as readonly string[]).includes(value) ? (value as CredentialStatus) : "none";
}

export function credentialOfKind(kind: string): CredentialKey | null {
  if (kind === "enroll_face") return "face";
  if (kind === "enroll_fingerprint") return "fingerprint";
  if (kind === "enroll_card") return "card";
  return null;
}

export type CredentialAction = { kind: "enroll" | "reenroll" | "retry"; label: string };

export type CredentialView = {
  headline: string;
  detail: string | null;
  tone: "idle" | "busy" | "ok" | "bad";
  /** The device is, or is about to be, waiting on someone. */
  busy: boolean;
  action: CredentialAction | null;
  /** A queued command the device has not picked up can still be withdrawn. */
  cancelCommandId: string | null;
};

/** "21 Oct 2026" in the gym's timezone, with a three-letter month (ICU spells September "Sept"). */
export function formatEnrolledDate(iso: string, timeZone: string): string | null {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric" }).formatToParts(instant);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    return `${get("day")} ${get("month").slice(0, 3)} ${get("year")}`;
  } catch {
    return null;
  }
}

/**
 * One credential's line: what it says, what the person can do about it.
 * `canAct` is false for a trainer (read only) and when no device can be used.
 */
export function credentialView(
  key: CredentialKey,
  info: CredentialInfo,
  options: { canAct: boolean; timeZone: string; commands?: OutstandingCommand[]; now?: Date },
): CredentialView {
  const name = key === "card" ? "RFID card" : CREDENTIAL_NAME[key].toLowerCase();
  const act = (kind: CredentialAction["kind"], label: string): CredentialAction | null =>
    options.canAct ? { kind, label } : null;
  const queued = (options.commands ?? []).find((c) => c.credential === key && c.status === "queued");
  const sent = (options.commands ?? []).find((c) => c.credential === key && c.status === "sent");
  const now = options.now?.getTime() ?? Date.now();
  const timedOut = (stamp: string | null | undefined) => {
    const at = stamp ? new Date(stamp).getTime() : NaN;
    return Number.isFinite(at) && now - at >= ENROLLMENT_RESPONSE_MS;
  };

  switch (info.status) {
    case "pending":
      if (!queued) return {
        headline: "Status needs checking",
        detail: "MyFitDesk cannot find the waiting request. Refresh the page, then try again.",
        tone: "bad", busy: false, action: act("retry", `Retry ${name} enrollment`), cancelCommandId: null,
      };
      if (queued && timedOut(queued.createdAt)) return {
        headline: "Device has not responded",
        detail: "This request is still waiting for the device. Cancel it here and try again when the device is ready.",
        tone: "bad", busy: false, action: null,
        cancelCommandId: options.canAct ? queued.id : null,
      };
      return {
        headline: "Waiting for the device",
        detail: "The device collects this within about a minute.",
        tone: "busy",
        busy: true,
        action: null,
        cancelCommandId: options.canAct && queued ? queued.id : null,
      };
    case "awaiting_device":
      if (!sent) return {
        headline: "Scan not confirmed",
        detail: "MyFitDesk cannot find an active scan request. Try again while standing at the device.",
        tone: "bad", busy: false, action: act("retry", `Retry ${name} enrollment`), cancelCommandId: null,
      };
      if (sent.captureCompletedAt) {
        if (timedOut(sent.captureCompletedAt)) return {
          headline: "Save timed out",
          detail: `The device captured the ${name}, but did not confirm saving it. Try again.`,
          tone: "bad", busy: false, action: act("retry", `Retry ${name} enrollment`), cancelCommandId: null,
        };
        return {
          headline: "Saving on the device",
          detail: `The ${name} was captured. Waiting for the device to confirm it is saved.`,
          tone: "busy", busy: true, action: null, cancelCommandId: null,
        };
      }
      if (sent && timedOut(sent.sentAt)) return {
        headline: "Scan timed out",
        detail: "The device did not finish this scan within two minutes. Try again while standing at the device.",
        tone: "bad", busy: false, action: act("retry", `Retry ${name} enrollment`), cancelCommandId: null,
      };
      return {
        headline: "Go to the device",
        detail:
          key === "face"
            ? "Look at the device screen and keep still until it confirms."
            : key === "fingerprint" ? "Place the finger on the sensor when the device asks for it."
              : "Tap the RFID card on the device when it asks for it.",
        tone: "busy",
        busy: true,
        action: null,
        cancelCommandId: null,
      };
    case "installing":
      if (!sent) return {
        headline: "Save not confirmed",
        detail: `MyFitDesk cannot find an active ${name} save request. Try again.`,
        tone: "bad", busy: false, action: act("retry", `Retry ${name} enrollment`), cancelCommandId: null,
      };
      if (sent && timedOut(sent.handbackAuthorizedAt ?? sent.captureCompletedAt ?? sent.sentAt)) return {
        headline: "Save not confirmed",
        detail: `The device did not confirm saving the ${name} within two minutes. Try again.`,
        tone: "bad", busy: false, action: act("retry", `Retry ${name} enrollment`), cancelCommandId: null,
      };
      return { headline: "Saving on the device", detail: `The ${name} was captured. Waiting for the device to confirm it is saved.`, tone: "busy", busy: true, action: null, cancelCommandId: null };
    case "unverified":
      return { headline: "Enrollment not confirmed", detail: "An earlier capture was reported, but saving it on the device was not confirmed. Check it at the device before enrolling again.", tone: "idle", busy: false, action: act("reenroll", `Re-enroll ${name}`), cancelCommandId: null };
    case "enrolled": {
      const date = info.enrolledAt ? formatEnrolledDate(info.enrolledAt, options.timeZone) : null;
      return {
        headline: key === "card" ? "Registered on device" : "Enrolled",
        detail: info.lastAttemptFailed
          ? `The last re-enroll didn't finish. ${date ? `The one from ${date}` : `The existing ${name}`} was previously confirmed saved. Check it at the device before relying on it.`
          : key === "card" ? "The device reported registration. Test the card at the door before relying on it."
          : date
            ? `Since ${date}`
            : null,
        tone: "ok",
        busy: false,
        action: act("reenroll", `Re-enroll ${name}`),
        cancelCommandId: null,
      };
    }
    case "failed":
      return {
        headline: "Didn't work",
        detail: "The device did not finish this. Try again.",
        tone: "bad",
        busy: false,
        action: act("retry", `Retry ${name} enrollment`),
        cancelCommandId: null,
      };
    default:
      return {
        headline: "Not enrolled",
        detail: null,
        tone: "idle",
        busy: false,
        action: act("enroll", `Enroll ${name}`),
        cancelCommandId: null,
      };
  }
}

/**
 * When a candidate number first reached MyFitDesk, in the gym's timezone: the time
 * alone for today ("10:24 am"), the date and time otherwise ("21 Oct, 6:05 pm").
 */
export function formatSeenAt(iso: string, timeZone: string, now: Date = new Date()): string | null {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;
  try {
    const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
    const clock = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit", hour12: true }).format(instant).toLowerCase();
    if (day(instant) === day(now)) return clock;
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short" }).formatToParts(instant);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    return `${get("day")} ${get("month").slice(0, 3)}, ${clock}`;
  } catch {
    return null;
  }
}

/** The line under a candidate number. */
export function candidateNote(candidate: DeviceIdCandidate, timeZone: string, now: Date = new Date()): string {
  const seen = formatSeenAt(candidate.firstSeenAt, timeZone, now);
  const parts = [seen ? `Reported by the device at ${seen}` : "Reported by the device"];
  if (candidate.faceEnrolled) parts.push("face on file");
  return parts.join(" · ");
}

/** Inventory preflight is bounded to about one minute before the action becomes retryable.
 * The device read itself takes about 3 to 6 seconds, so the screen asks again every 2 seconds:
 * with the old 10-second gap, a read that finished after 4 seconds still left the member waiting
 * another 6. 30 tries at 2 seconds keeps the same one-minute limit. */
export const AUTO_RETRY_MS = 2_000;
export const AUTO_RETRY_MAX = 30;

/** Keep asking the server while the device still owes an answer. */
export function needsPolling(panel: EnrollmentPanelData): boolean {
  const states = panel.deviceEnrollments ? Object.values(panel.deviceEnrollments) : [panel];
  return states.some((state) => state.removalPending || (state.access?.pending && state.access.canSync && panel.devices.some((d) => d.online)) || (["face", "fingerprint", "card"] as const).some((key) =>
    state.credentials[key]?.status === "pending" || state.credentials[key]?.status === "awaiting_device" || state.credentials[key]?.status === "installing"));
}

/** The panel with each device's connected flag brought up to date; the same object back when nothing changed. */
export function withDeviceStatus(panel: EnrollmentPanelData, status: ReadonlyArray<{ id: string; online: boolean }>): EnrollmentPanelData {
  let changed = false;
  const devices = panel.devices.map((device) => {
    const latest = status.find((s) => s.id === device.id);
    if (!latest || latest.online === device.online) return device;
    changed = true;
    return { ...device, online: latest.online };
  });
  return changed ? { ...panel, devices } : panel;
}

/** The device to use: the person's pick if still offered, else the member's own branch (online first), else the first. */
export function pickDevice(devices: PanelDevice[], chosenId: string | null): PanelDevice | null {
  if (devices.length === 0) return null;
  const chosen = chosenId ? devices.find((d) => d.id === chosenId) : undefined;
  if (chosen) return chosen;
  const sameBranch = devices.filter((d) => d.sameBranch);
  const pool = sameBranch.length > 0 ? sameBranch : devices;
  return pool.find((d) => d.online) ?? pool[0];
}

const SAFE_CODES = new Set(["42501", "P0002", "22023", "23505", "53400"]);

/** The database's own message for the cases it words for people; anything else is generic. */
export function enrollmentErrorMessage(error: { code?: string | null; message?: string | null } | null | undefined): string {
  const fallback = "Couldn't send that to the device. Please try again.";
  if (!error?.code || !SAFE_CODES.has(error.code) || !error.message) return fallback;
  return error.message.length <= 200 ? error.message : fallback;
}
