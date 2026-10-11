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
export type ActivationStep = { key: string; label: string; status: StepStatus; note?: string };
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

function steps(statuses: StepStatus[], notes: Partial<Record<number, string>> = {}): ActivationStep[] {
  return ACTIVATION_STEP_LABELS.map(([key, label], index) => ({
    key,
    label,
    status: statuses[index] ?? "upcoming",
    ...(notes[index] ? { note: notes[index] } : {}),
  }));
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
      steps: steps(["complete", "current"], state.entitled ? {} : { 1: "Approval needs a package that includes Smart Access." }),
    };
  }
  if (request.status === "rejected") {
    return { outcome: "rejected", steps: steps(["complete", "failed"], { 1: request.rejectionReason ?? "Not approved" }) };
  }

  // Approved from here on.
  const approved: StepStatus[] = ["complete", "complete", "complete"];
  const integration = state.integration;
  const config = integration?.configurationStatus ?? "pending_setup";
  if (config === "suspended") {
    return { outcome: "suspended", steps: steps([...approved, "complete", "complete", "failed"], { 5: "Suspended by MyFitDesk" }) };
  }
  if (config === "failed") {
    return {
      outcome: "configuration_failed",
      steps: steps([...approved, "failed"], { 3: "The device connection couldn't be completed. Support will be in touch." }),
    };
  }
  if (config === "pending_setup" || config === "configuring") {
    return { outcome: "in_progress", steps: steps([...approved, "current"]) };
  }
  if (config === "connected") {
    return { outcome: "in_progress", steps: steps([...approved, "complete", "current"]) };
  }
  // verified
  if (!integration?.isEnabled) {
    return { outcome: "in_progress", steps: steps([...approved, "complete", "complete", "current"]) };
  }
  if (!state.entitled) {
    return {
      outcome: "needs_plan",
      steps: steps([...approved, "complete", "complete", "failed"], { 5: "Your current package doesn't include Smart Access." }),
    };
  }
  return { outcome: "active", steps: steps(["complete", "complete", "complete", "complete", "complete", "complete"]) };
}
