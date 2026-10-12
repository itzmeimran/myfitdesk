/**
 * Smart Access state as the gym sees it, and the activation stepper derived
 * from it. Pure — every step comes from real database state returned by
 * `smart_access_state()`, never a hardcoded percentage.
 */

export type SmartAccessRequestStatus = "pending" | "approved" | "rejected" | "cancelled";
export type BiometricConfigurationStatus =
  | "pending_setup"
  | "configuring"
  | "connected"
  | "verified"
  | "failed"
  | "suspended";

export type SmartAccessState = {
  /** False when the database doesn't have Smart Access yet (migration not
   * applied) or the read failed. Everything degrades closed. */
  available: boolean;
  entitled: boolean;
  active: boolean;
  isOwner: boolean;
  request: {
    id: string;
    status: SmartAccessRequestStatus;
    requestedAt: string;
    reviewedAt: string | null;
    rejectionReason: string | null;
    ownerNote: string | null;
  } | null;
  integration: {
    id: string;
    name: string;
    configurationStatus: BiometricConfigurationStatus;
    isEnabled: boolean;
    lastSuccessfulSyncAt: string | null;
    lastEventReceivedAt: string | null;
    activatedAt: string | null;
    lastSyncError: string | null;
  } | null;
};

export const UNAVAILABLE_SMART_ACCESS: SmartAccessState = {
  available: false,
  entitled: false,
  active: false,
  isOwner: false,
  request: null,
  integration: null,
};

type Raw = Record<string, unknown> | null | undefined;
const str = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** Parses the jsonb returned by `smart_access_state()`. */
export function parseSmartAccessState(raw: Raw): SmartAccessState {
  if (!raw || typeof raw !== "object") return UNAVAILABLE_SMART_ACCESS;
  const request = raw.request as Raw;
  const integration = raw.integration as Raw;
  return {
    available: true,
    entitled: raw.entitled === true,
    active: raw.active === true,
    isOwner: raw.is_owner === true,
    request:
      request && typeof request === "object" && str(request.id)
        ? {
            id: str(request.id)!,
            status: (str(request.status) ?? "pending") as SmartAccessRequestStatus,
            requestedAt: str(request.requested_at) ?? "",
            reviewedAt: str(request.reviewed_at),
            rejectionReason: str(request.rejection_reason),
            ownerNote: str(request.owner_note),
          }
        : null,
    integration:
      integration && typeof integration === "object" && str(integration.id)
        ? {
            id: str(integration.id)!,
            name: str(integration.name) ?? "eSSL",
            configurationStatus: (str(integration.configuration_status) ?? "pending_setup") as BiometricConfigurationStatus,
            isEnabled: integration.is_enabled === true,
            lastSuccessfulSyncAt: str(integration.last_successful_sync_at),
            lastEventReceivedAt: str(integration.last_event_received_at),
            activatedAt: str(integration.activated_at),
            lastSyncError: str(integration.last_sync_error),
          }
        : null,
  };
}

export type StepStatus = "complete" | "current" | "upcoming" | "failed";
export type ActivationStep = {
  key: string;
  label: string;
  status: StepStatus;
  /** What this step means for the gym right now, in plain words. */
  description: string;
  /** Typical wait, only for a step that is in progress. */
  eta?: string;
  /** When the step finished, when the database recorded it. */
  at?: string | null;
  /** A specific problem or condition, shown in addition to the description. */
  note?: string;
};
export type ActivationOutcome =
  | "not_requested"
  | "in_progress"
  | "rejected"
  | "cancelled"
  | "configuration_failed"
  | "needs_plan"
  | "suspended"
  | "active";

export const ACTIVATION_STEP_LABELS = [
  ["submitted", "Request submitted"],
  ["review", "Admin review"],
  ["approved", "Request approved"],
  ["configuration", "Device configuration"],
  ["verified", "Device connected & verified"],
  ["activated", "Smart Access activated"],
] as const;

/** Plain-language copy per step. `done` once finished, `now` while it is the
 * current step, `next` before it starts, `failed` when it needs attention. */
const STEP_COPY: Record<string, { done: string; now: string; next: string; failed: string; eta?: string }> = {
  submitted: {
    done: "Your request reached MyFitDesk with your gym's details.",
    now: "We're recording your request.",
    next: "Send a request to start Smart Access.",
    failed: "We couldn't record your request. Please send it again.",
  },
  review: {
    done: "Our team checked your gym and your package.",
    now: "Our team is checking your gym details and that your package includes Smart Access.",
    next: "Our team will check your gym details and package.",
    failed: "Our team couldn't approve this request. The reason is below.",
    eta: "Usually within 1 working day",
  },
  approved: {
    done: "Approved. Setup of your device can begin.",
    now: "Waiting for the review to finish.",
    next: "Once approved, we start setting up your device.",
    failed: "The request wasn't approved.",
  },
  configuration: {
    done: "Your eSSL device is set up and member enrolments are synced.",
    now: "Our technician is setting up your eSSL device and syncing member enrolments. You don't need to do anything yet.",
    next: "A technician will set up your eSSL device and sync member enrolments.",
    failed: "We couldn't finish setting up your device.",
    eta: "Usually 1–2 days",
  },
  verified: {
    done: "Check-ins from your device reach MyFitDesk and match your members.",
    now: "We're testing a check-in from your device end to end before turning anything on.",
    next: "We'll test a check-in from your device before turning anything on.",
    failed: "The device connection needs attention.",
    eta: "Usually within 1 day",
  },
  activated: {
    done: "Attendance is recorded from your device and shown on each member's profile.",
    now: "Turning on attendance tracking for your gym.",
    next: "Attendance will appear on each member's profile.",
    failed: "Smart Access is switched off for now.",
    eta: "Usually the same day",
  },
};

function steps(
  statuses: StepStatus[],
  notes: Partial<Record<number, string>> = {},
  times: Partial<Record<number, string | null>> = {},
): ActivationStep[] {
  return ACTIVATION_STEP_LABELS.map(([key, label], index) => {
    const status = statuses[index] ?? "upcoming";
    const copy = STEP_COPY[key];
    const description = status === "complete" ? copy.done : status === "current" ? copy.now : status === "failed" ? copy.failed : copy.next;
    return {
      key,
      label,
      status,
      description,
      ...(status === "current" && copy.eta ? { eta: copy.eta } : {}),
      ...(status === "complete" && times[index] ? { at: times[index] } : {}),
      ...(notes[index] ? { note: notes[index] } : {}),
    };
  });
}

/** Where the gym's activation stands. "active" is only ever returned when the
 * request was approved, the device is verified and enabled, AND the current
 * package includes Smart Access. */
export function deriveActivation(state: SmartAccessState): { outcome: ActivationOutcome; steps: ActivationStep[] } {
  const request = state.request;
  if (!request) return { outcome: "not_requested", steps: steps([]) };
  if (request.status === "cancelled") return { outcome: "cancelled", steps: steps([]) };
  if (request.status === "pending") {
    return {
      outcome: "in_progress",
      steps: steps(["complete", "current"], state.entitled ? {} : { 1: "Approval needs a package that includes Smart Access." }, { 0: request.requestedAt }),
    };
  }
  if (request.status === "rejected") {
    return { outcome: "rejected", steps: steps(["complete", "failed"], { 1: request.rejectionReason ?? "Not approved" }, { 0: request.requestedAt }) };
  }

  // Approved from here on.
  const approved: StepStatus[] = ["complete", "complete", "complete"];
  const times = { 0: request.requestedAt, 1: request.reviewedAt, 2: request.reviewedAt };
  const integration = state.integration;
  const config = integration?.configurationStatus ?? "pending_setup";
  if (config === "suspended") {
    return { outcome: "suspended", steps: steps([...approved, "complete", "complete", "failed"], { 5: "Suspended by MyFitDesk" }, times) };
  }
  if (config === "failed") {
    return {
      outcome: "configuration_failed",
      steps: steps([...approved, "failed"], { 3: "The device connection couldn't be completed. Support will be in touch." }, times),
    };
  }
  if (config === "pending_setup" || config === "configuring") {
    return { outcome: "in_progress", steps: steps([...approved, "current"], {}, times) };
  }
  if (config === "connected") {
    return { outcome: "in_progress", steps: steps([...approved, "complete", "current"], {}, times) };
  }
  // verified
  if (!integration?.isEnabled) {
    return { outcome: "in_progress", steps: steps([...approved, "complete", "complete", "current"], {}, times) };
  }
  if (!state.entitled) {
    return {
      outcome: "needs_plan",
      steps: steps([...approved, "complete", "complete", "failed"], { 5: "Your current package doesn't include Smart Access." }, times),
    };
  }
  return { outcome: "active", steps: steps(["complete", "complete", "complete", "complete", "complete", "complete"], {}, { ...times, 5: integration?.activatedAt ?? null }) };
}
