/**
 * The rules behind the Enroll screen (/dashboard/members/[id]/enroll). Pure, so they are tested
 * directly and the component only renders the result.
 *
 * The device works through one credential at a time. The screen shows each method the owner
 * chose as a step, and a step's status is read from the same credential view the member
 * profile's Device enrollment panel shows, so the two can never disagree.
 */
import { CREDENTIAL_NAME, type CredentialKey, type CredentialStatus, type CredentialView } from "./enrollment-panel";

export type StepStatus =
  /** The request is being sent to MyFitDesk. */
  | "starting"
  /** Waiting for MyFitDesk to finish reading the device's users. */
  | "reading"
  /** Saved and waiting for its turn on the device. */
  | "queued"
  /** The device is asking for the scan, or saving it. */
  | "active"
  | "completed"
  | "failed"
  /** Nothing is waiting any more (for example the request was withdrawn). */
  | "stopped"
  | "skipped";

export const STEP_ORDER: readonly CredentialKey[] = ["face", "fingerprint", "card"];

export function stepStatus(input: {
  view: CredentialView;
  credentialStatus: CredentialStatus;
  reading: boolean;
  starting: boolean;
  skipped: boolean;
}): StepStatus {
  if (input.skipped) return "skipped";
  if (input.starting) return "starting";
  if (input.reading) return "reading";
  switch (input.view.tone) {
    case "ok":
      return "completed";
    case "bad":
      return "failed";
    case "busy":
      return input.credentialStatus === "awaiting_device" || input.credentialStatus === "installing" ? "active" : "queued";
    default:
      return "stopped";
  }
}

/** The label on a step's status chip. */
export function stepChipLabel(status: StepStatus, view: CredentialView): string {
  switch (status) {
    case "starting": return "Sending";
    case "reading": return "Reading device";
    case "queued": return "Queued";
    case "active": return view.headline;
    case "completed": return "Completed";
    case "failed": return "Failed";
    case "stopped": return "Not started";
    case "skipped": return "Skipped";
  }
}

export type FlowSummary = {
  total: number;
  completed: number;
  /** Something is still being sent, read, queued or scanned. */
  running: boolean;
  /** A step failed or stopped and the owner has not decided what to do with it. */
  needsAttention: boolean;
  /** Nothing is running and nothing needs attention. */
  finished: boolean;
  allCompleted: boolean;
};

export function summarize(statuses: readonly StepStatus[]): FlowSummary {
  const total = statuses.length;
  const completed = statuses.filter((s) => s === "completed").length;
  const running = statuses.some((s) => s === "starting" || s === "reading" || s === "queued" || s === "active");
  const needsAttention = statuses.some((s) => s === "failed" || s === "stopped");
  const finished = total > 0 && !running && !needsAttention;
  return { total, completed, running, needsAttention, finished, allCompleted: finished && completed === total };
}

const lower = (key: CredentialKey) => (key === "card" ? "RFID card" : CREDENTIAL_NAME[key].toLowerCase());

function joinNames(names: string[], word: string): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} ${word} ${names[names.length - 1]}`;
}

/** The headline and sentence shown once every step has settled. */
export function outcomeText(
  firstName: string,
  steps: ReadonlyArray<{ key: CredentialKey; status: StepStatus }>,
): { title: string; detail: string } {
  const done = steps.filter((s) => s.status === "completed").map((s) => lower(s.key));
  const left = steps.filter((s) => s.status !== "completed").map((s) => lower(s.key));
  if (done.length === 0) {
    return {
      title: "Nothing enrolled yet",
      detail: `${firstName} can still be enrolled any time from their profile.`,
    };
  }
  if (left.length === 0) {
    return {
      title: "Device access set up",
      detail: `${firstName} can now check in with ${joinNames(done, "and")}.`,
    };
  }
  return {
    title: "Device access partly set up",
    detail: `${firstName} can check in with ${joinNames(done, "or")}. The ${joinNames(left, "and")} can be added any time from their profile.`,
  };
}

/** Credentials worth offering by default: the ones the device does not hold yet. */
export function defaultSelection(credentials: Record<CredentialKey, { status: CredentialStatus }>): CredentialKey[] {
  return STEP_ORDER.filter((key) => {
    const status = credentials[key].status;
    return status === "none" || status === "failed" || status === "unverified";
  });
}

/** Credentials already being worked on, so reloading the screen picks the flow back up. */
export function initialTracked(credentials: Record<CredentialKey, { status: CredentialStatus }>): CredentialKey[] {
  return STEP_ORDER.filter((key) => {
    const status = credentials[key].status;
    return status === "pending" || status === "awaiting_device" || status === "installing";
  });
}

/** What the person at the device has to do for a step. */
export function stepInstruction(key: CredentialKey, firstName: string): { instruction: string; tip: string } {
  if (key === "face") {
    return {
      instruction: `Ask ${firstName} to look at the device`,
      tip: "About an arm’s length away, facing the camera straight on. Remove cap or sunglasses.",
    };
  }
  if (key === "fingerprint") {
    return {
      instruction: `Ask ${firstName} to place a finger on the device`,
      tip: "Press flat on the sensor. The device asks for the same finger more than once.",
    };
  }
  return {
    instruction: "Tap the RFID card on the device",
    tip: "Hold the card flat against the reader until the device beeps.",
  };
}
