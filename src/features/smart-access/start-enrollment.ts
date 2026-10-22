/**
 * What happens right after "Add member" when face or fingerprint enrollment was
 * switched on: look up the new member's devices, pick the default one and ask it
 * to enroll each credential. Pure over an injected API, so the rules are tested
 * without a server. It never throws and never blocks adding the member: whatever
 * goes wrong comes back as a sentence for the success screen, and the same
 * buttons are on the member's profile.
 *
 * On a device whose users MyFitDesk has not read yet, the first request is not
 * refused; the server starts reading them and says so (a notice). Those
 * credentials come back in `waiting`, and the panel keeps trying them until the
 * device has answered.
 */
import { CREDENTIAL_NAME, pickDevice, type CredentialKey, type EnrollmentPanelData } from "./enrollment-panel";

type PanelResult = { error: string | null; panel?: EnrollmentPanelData; notice?: string };

export type StartEnrollmentApi = {
  panel(memberId: string): Promise<PanelResult>;
  request(memberId: string, credential: CredentialKey, deviceId: string): Promise<PanelResult>;
};

export type StartEnrollmentResult = {
  panel: EnrollmentPanelData | null;
  /** Something that went wrong, for the success screen. */
  note: string | null;
  /** Credentials waiting on the device's users being read; the panel retries them. */
  waiting: CredentialKey[];
};

export async function startEnrollment(
  api: StartEnrollmentApi,
  memberId: string,
  wanted: readonly CredentialKey[],
): Promise<StartEnrollmentResult> {
  try {
    let panel = (await api.panel(memberId)).panel ?? null;
    const problems: string[] = [];
    const waiting: CredentialKey[] = [];
    if (wanted.length > 0) {
      const device = panel ? pickDevice(panel.devices, null) : null;
      if (!device) {
        problems.push("No device is linked to this branch yet, so enrollment wasn't started. Contact MyFitDesk support to link one.");
      } else {
        for (const credential of wanted) {
          const result = await api.request(memberId, credential, device.id);
          if (result.panel) panel = result.panel;
          if (result.notice) waiting.push(credential);
          else if (result.error) problems.push(`${CREDENTIAL_NAME[credential]}: ${result.error}`);
        }
      }
    }
    return { panel, note: problems.length > 0 ? problems.join(" ") : null, waiting };
  } catch {
    return { panel: null, note: "Couldn't reach the device enrollment. You can start it from the member's profile.", waiting: [] };
  }
}
