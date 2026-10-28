import { Button } from "@/components/Button";
import { SectionHeading } from "@/components/SectionHeading";
import { BiometricIcon } from "@/core/ui/icons";

/**
 * Member Details' entry to the door device: one button to the Enroll screen, where face,
 * fingerprint and RFID card are chosen and followed live. Nothing else about the device is shown
 * here; what the device already holds is marked on the Enroll screen itself.
 */
export function EnrollBiometricCard({ href }: { href: string }) {
  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-line bg-paper px-4 py-5 sm:px-5">
      <SectionHeading label="Device enrollment" />
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
        <p className="min-w-0 flex-1 basis-[240px] text-[12px] leading-relaxed text-mute">
          Set up face, fingerprint or RFID card on the door device.
        </p>
        <Button variant="primary" icon={BiometricIcon} href={href}>
          Enroll biometric
        </Button>
      </div>
    </div>
  );
}
