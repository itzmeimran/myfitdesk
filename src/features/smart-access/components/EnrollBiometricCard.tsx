import { Button } from "@/components/Button";
import { SectionHeading } from "@/components/SectionHeading";
import { BiometricIcon, NextIcon, RefreshIcon } from "@/core/ui/icons";
import {
  CREDENTIAL_NAME,
  canEnrollCredential,
  credentialView,
  deviceCredentials,
  panelForDevice,
  pickDevice,
  type EnrollmentPanelData,
} from "../enrollment-panel";
import { STEP_ORDER } from "../enrollment-flow";

export function EnrollBiometricCard({ href, panel, timeZone }: {
  href: string;
  panel: EnrollmentPanelData;
  timeZone: string;
}) {
  const states = panel.devices.map((device) => ({ device, state: panelForDevice(panel, device.id) }));
  const rows = STEP_ORDER.map((key) => {
    const supported = states.filter(({ device }) => deviceCredentials(device).includes(key));
    const options = supported.map(({ device, state }) => ({
      device,
      info: state.credentials[key],
      view: credentialView(key, state.credentials[key], {
        canAct: canEnrollCredential(device, key) && !state.removalPending,
        timeZone,
        commands: state.commands,
      }),
    }));
    const enrolled = options.filter(({ info }) => info.status === "enrolled");
    const actionable = options.filter(({ view }) => view.action);
    const preferred = actionable.filter(({ info }) => info.status === "enrolled");
    const reEnrollDevice = enrolled.length
      ? pickDevice((preferred.length ? preferred : actionable).map(({ device }) => device), null)
      : null;
    const inProgress = options.find(({ view }) => view.busy || view.cancelCommandId);
    const status = enrolled[0]?.view ?? inProgress?.view
      ?? options.find(({ info }) => info.status === "unverified" || info.status === "failed")?.view
      ?? options[0]?.view;
    return {
      key, enrolled, reEnrollDevice, inProgress, status,
      terminalOnly: supported.length > 0 && supported.every(({ device }) => !canEnrollCredential(device, key)),
      missingDevices: enrolled.length ? [] : actionable.map(({ device }) => device),
    };
  });
  const enrollDevice = pickDevice(rows.flatMap(({ missingDevices }) => missingDevices), null);
  const deviceHref = (id: string) => `${href}&device=${encodeURIComponent(id)}`;

  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-line bg-paper px-4 py-5 sm:px-5">
      <SectionHeading label="Device enrollment" />
      {panel.devices.length === 0 ? (
        <p className="text-[12px] text-mute">No enrollment device is available for this member.</p>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {rows.map(({ key, enrolled, reEnrollDevice, inProgress, status, terminalOnly }) => {
            const name = CREDENTIAL_NAME[key];
            const method = name.toLowerCase();
            return (
              <li key={key} className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-2.5 sm:grid-cols-[minmax(10rem,1fr)_minmax(0,1fr)_auto]">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-[13px] font-bold text-ink">{name}</span>
                  <span className={`text-[12px] ${enrolled.length ? "font-bold text-positive" : "text-mute"}`}>
                    {enrolled.length ? "Enrolled" : status?.headline ?? "Unsupported"}
                  </span>
                </div>
                <span className="col-start-1 row-start-2 break-words text-[12px] text-mute sm:col-start-2 sm:row-start-1">
                  {enrolled.map(({ device }) => device.label).join(", ")}
                </span>
                <div className="col-start-2 row-span-2 row-start-1 sm:col-start-3 sm:row-span-1">
                  {reEnrollDevice ? (
                    <Button variant="secondary" size="sm" icon={RefreshIcon} href={`${deviceHref(reEnrollDevice.id)}&credential=${key}`}>
                      Re-enroll {method}
                    </Button>
                  ) : inProgress ? (
                    <Button variant="text" size="sm" icon={NextIcon} href={deviceHref(inProgress.device.id)}>
                      View {method} enrollment
                    </Button>
                  ) : terminalOnly ? (
                    <span className="text-[12px] text-mute">
                      {enrolled.length ? "Re-enroll at the device" : "Enroll at the device"}
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {panel.devices.length > 1 || enrollDevice ? (
        <Button variant="primary" size="sm" icon={BiometricIcon} href={enrollDevice ? deviceHref(enrollDevice.id) : href} className="self-end">
          {panel.devices.length > 1 ? "Choose enrollment device" : "Enroll biometrics"}
        </Button>
      ) : null}
    </div>
  );
}
