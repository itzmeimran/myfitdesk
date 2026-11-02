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
