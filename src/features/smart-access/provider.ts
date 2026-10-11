/**
 * Biometric provider adapters. One interface so a second provider is a new
 * adapter, not a rewrite.
 *
 * The eSSL adapter deliberately supports NO live device commands yet. eSSL
 * sells several products (eTimeTrackLite, eSSL Cloud/ADMS "iclock" push, the
 * device SDK) with different, partly undocumented interfaces; nothing is
 * sent to a door until the gym's actual software and device model are
 * verified against eSSL's documentation. Attendance arrives the other way:
 * a connector at the gym POSTs normalised events to /api/webhooks/essl.
 */
import type { SyncPlanEntry } from "./sync-plan";

export type ProviderCapabilities = {
  /** Can MyFitDesk push allow/block changes to the device? */
  liveAccessSync: boolean;
  /** Can MyFitDesk pull attendance on demand (vs. the connector pushing)? */
  pullAttendance: boolean;
};

export type BiometricProviderAdapter = {
  provider: "essl";
  capabilities: ProviderCapabilities;
  /** Push access changes. Must never delete device users. */
  applyAccess(entries: SyncPlanEntry[]): Promise<{ succeeded: number; failed: { enrollmentId: string; error: string }[] }>;
};

export class ProviderCapabilityUnavailableError extends Error {
  constructor(public readonly capability: keyof ProviderCapabilities) {
    super(`The ${capability} capability isn't available for this provider yet.`);
    this.name = "ProviderCapabilityUnavailableError";
  }
}

const esslAdapter: BiometricProviderAdapter = {
  provider: "essl",
  capabilities: { liveAccessSync: false, pullAttendance: false },
  async applyAccess() {
    throw new ProviderCapabilityUnavailableError("liveAccessSync");
  },
};

export function getProviderAdapter(provider: string): BiometricProviderAdapter | null {
  return provider === "essl" ? esslAdapter : null;
}
