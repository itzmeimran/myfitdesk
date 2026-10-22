/**
 * What happens right after "Add member" when face or fingerprint enrollment was
 * switched on: look up the new member's devices, pick the default one and ask it
 * to enroll each credential. Pure over an injected API, so the rules are tested
 * without a server. It never throws and never blocks adding the member: whatever
 * goes wrong comes back as a sentence for the success screen, and the same
 * buttons are on the member's profile.
 */
import { CREDENTIAL_NAME, pickDevice, type CredentialKey, type EnrollmentPanelData } from "./enrollment-panel";

type PanelResult = { error: string | null; panel?: EnrollmentPanelData };

export type StartEnrollmentApi = {
  panel(memberId: string): Promise<PanelResult>;
  request(memberId: string, credential: CredentialKey, deviceId: string): Promise<PanelResult>;
};

export type StartEnrollmentResult = { panel: EnrollmentPanelData | null; note: string | null };

export async function startEnrollment(
  api: StartEnrollmentApi,
  memberId: string,
  wanted: readonly CredentialKey[],
): Promise<StartEnrollmentResult> {
  try {
    let panel = (await api.panel(memberId)).panel ?? null;
    const problems: string[] = [];
    if (wanted.length > 0) {
      const device = panel ? pickDevice(panel.devices, null) : null;
      if (!device) {
        problems.push("No device is linked to this branch yet, so enrollment wasn't started. Contact MyFitDesk support to link one.");
      } else {
        for (const credential of wanted) {
          const result = await api.request(memberId, credential, device.id);
          if (result.panel) panel = result.panel;
          if (result.error) problems.push(`${CREDENTIAL_NAME[credential]}: ${result.error}`);
        }
      }
    }
    return { panel, note: problems.length > 0 ? problems.join(" ") : null };
  } catch {
    return { panel: null, note: "Couldn't reach the device enrollment. You can start it from the member's profile." };
  }
}
