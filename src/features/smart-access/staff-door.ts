/**
 * What the "Door access" sheet on a team member shows for each door device: one view per device, from the
 * device's own row in the identity ledger (migration 0161's list_staff_devices). Pure, so the wording and
 * the rules are tested without a server or a component; the sheet only renders the result.
 *
 * A team member has no membership dates, so there is no expiry to describe here: door access is simply on
 * the device or it is not.
 */
import { parseCredentialStatus, type CredentialStatus } from "./enrollment-panel";

export type StaffDeviceRow = {
  deviceId: string;
  label: string;
  branchName: string;
  online: boolean;
  enrollmentId: string | null;
  enabled: boolean | null;
  isPresent: boolean | null;
  faceStatus: string;
  fingerprintStatus: string;
  removalPending: boolean;
};

export type StaffCredentialKey = "face" | "fingerprint";

export type StaffCredentialView = {
  key: StaffCredentialKey;
  name: string;
  status: CredentialStatus;
  /** Plain words for the current state. */
  text: string;
  /** Something is happening on the device or waiting for the person to scan. */
  busy: boolean;
  actionLabel: string;
  /** False while a scan is already in flight, the device is out of reach or a removal is running. */
  canStart: boolean;
  /** The three-step journey shown beside this credential, including what the owner should do next. */
  progress: StaffCredentialProgress;
};

export type StaffCredentialProgress = {
  step: 1 | 2 | 3;
  state: "ready" | "active" | "complete" | "attention" | "blocked";
  label: string;
  headline: string;
  detail: string;
  next: string;
};

export type StaffDeviceView = {
  deviceId: string;
  label: string;
  branchName: string;
  online: boolean;
  state: "none" | "adding" | "on_device" | "removing";
  headline: string;
  detail: string | null;
  credentials: StaffCredentialView[];
  canRemove: boolean;
  /** True while anything is in flight, so the sheet should look again soon. */
  active: boolean;
};

const CREDENTIAL_TEXT: Record<CredentialStatus, string> = {
  none: "Not set up",
  pending: "Waiting for the device",
  awaiting_device: "Ready: scan now at the device",
  installing: "Saving on the device…",
  unverified: "Saved, not yet confirmed",
  enrolled: "Saved on the device",
  failed: "Didn't finish. Try again",
};

const NAME: Record<StaffCredentialKey, string> = { face: "Face", fingerprint: "Fingerprint" };

function credentialProgress(
  key: StaffCredentialKey,
  status: CredentialStatus,
  reachable: boolean,
): StaffCredentialProgress {
  const method = NAME[key].toLowerCase();

  if (!reachable && status !== "enrolled" && status !== "unverified") {
    return {
      step: 1,
      state: "blocked",
      label: "Before step 1",
      headline: "Connect the door device to begin",
      detail: "Check that the device is powered on and connected to the network. MyFitDesk will refresh this screen automatically.",
      next: `Next: when it reconnects, choose Enrol to send the ${method} request.`,
    };
  }

  switch (status) {
    case "pending":
      return {
        step: 1,
        state: "active",
        label: "Step 1 of 3 · Sending",
        headline: "Sending the request to the device",
        detail: "Please wait while the device receives the request. This can take about a minute.",
        next: `Next: the device will ask the person to scan their ${method}.`,
      };
    case "awaiting_device":
      return {
        step: 2,
        state: "active",
        label: "Step 2 of 3 · Action needed",
        headline: `Scan the ${method} at the device now`,
        detail: "The device is ready and waiting for the person. Follow the prompt shown on its screen.",
        next: "Next: the device saves the scan and reports the result to MyFitDesk.",
      };
    case "installing":
      return {
        step: 3,
        state: "active",
        label: "Step 3 of 3 · Confirming",
        headline: "Saving and confirming on the device",
        detail: "The scan was received. No need to tap Enrol again while the device finishes.",
        next: "Next: this status will change automatically when door access is confirmed.",
      };
    case "enrolled":
      return {
        step: 3,
        state: "complete",
        label: "3 of 3 steps complete",
        headline: `${NAME[key]} enrolment complete`,
        detail: `The ${method} is saved on this device and ready to use for door access.`,
        next: "Next: enrol another method only if this person needs it.",
      };
    case "unverified":
      return {
        step: 3,
        state: "attention",
        label: "Step 3 of 3 · Check needed",
        headline: "Saved, but not confirmed",
        detail: "The device reported the scan, but MyFitDesk could not confirm the final save.",
        next: "Next: test it at the device. If it does not work, choose Enrol again.",
      };
    case "failed":
      return {
        step: 1,
        state: "attention",
        label: "Stopped · Action needed",
        headline: "The enrolment did not finish",
        detail: "The device ended the request before the scan could be confirmed.",
        next: "Next: keep the person beside the connected device and choose Try again.",
      };
    default:
      return {
        step: 1,
        state: "ready",
        label: "Ready · Step 1 of 3",
        headline: `Ready to enrol ${method}`,
        detail: "Make sure the person is beside the device before you start.",
        next: `Next: choose Enrol and MyFitDesk will send the ${method} request.`,
      };
  }
}

function credentialView(key: StaffCredentialKey, rawStatus: string, ctx: { reachable: boolean; removing: boolean }): StaffCredentialView {
  const status = parseCredentialStatus(rawStatus);
  const busy = status === "pending" || status === "awaiting_device" || status === "installing";
  return {
    key,
    name: NAME[key],
    status,
    text: CREDENTIAL_TEXT[status],
    busy,
    actionLabel: status === "enrolled" || status === "unverified" ? "Enrol again" : status === "failed" ? "Try again" : "Enrol",
    canStart: ctx.reachable && !ctx.removing && !busy,
    progress: credentialProgress(key, status, ctx.reachable),
  };
}

export function describeStaffDevice(row: StaffDeviceRow): StaffDeviceView {
  const removing = row.removalPending;
  const holds = Boolean(row.enrollmentId) && row.enabled === true;
  const present = holds && row.isPresent === true;
  const reachable = row.online;

  const credentials = (["face", "fingerprint"] as const).map((key) =>
    credentialView(key, key === "face" ? row.faceStatus : row.fingerprintStatus, { reachable, removing }),
  );

  let state: StaffDeviceView["state"] = "none";
  let headline = "Not on this device";
  let detail: string | null = null;
  if (removing) {
    state = "removing";
    headline = "Being removed from this device";
    detail = "The device removes them the next time it checks in. This can take a minute.";
  } else if (present) {
    state = "on_device";
    headline = "Has door access on this device";
  } else if (holds) {
    state = "adding";
    headline = "Being added to this device";
    detail = "MyFitDesk creates them on the device first, then asks for the scan.";
  }
  if (!reachable && !removing) {
    detail = "This device isn't connected right now. Check it's powered on and on the network.";
  }

  return {
    deviceId: row.deviceId,
    label: row.label,
    branchName: row.branchName,
    online: row.online,
    state,
    headline,
    detail,
    credentials,
    canRemove: !removing && (present || holds),
    active: removing || credentials.some((c) => c.busy) || state === "adding",
  };
}

/** The user-facing reason a staff enrolment request was refused, from the database's own messages. */
export function staffEnrollmentErrorMessage(error: { code?: string | null; message?: string | null }): string {
  switch (error.code) {
    case "42501":
      return error.message && /different branch/i.test(error.message)
        ? "This person works at a different branch than that device."
        : "Only an owner can set up door access for the team.";
    case "22023":
      return error.message && error.message.length < 160
        ? error.message
        : "That can't be done right now. Check the person isn't disabled and try again.";
    case "23505":
      return "That is already waiting for the device.";
    case "53400":
      return "This device has no free IDs left. Contact MyFitDesk support.";
    case "P0002":
      return "That device or team member could not be found.";
    default:
      return "Couldn't send that to the device. Try again in a moment.";
  }
}
