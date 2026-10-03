"use client";

import { AsyncButton } from "@/components/AsyncButton";
import { useToast } from "@/components/Toast";
import { signOutOtherDevices } from "../account-actions";

export function OtherDevicesButton() {
  const toast = useToast();
  return (
    <div className="flex flex-col gap-2">
      <AsyncButton pendingLabel="Signing out…" className="min-h-[44px] border-[1.5px] border-line px-3 py-2.5 text-[12px] font-bold"
        onClick={async () => {
          try {
            const result = await signOutOtherDevices();
            if (result.error) toast.error(result.error);
            else toast.success("Other devices will need to sign in again. You're still signed in here.");
          } catch { toast.error("Couldn't sign out other devices. Try again."); }
        }}>
        Sign out other devices
      </AsyncButton>
      <p className="text-[12px] leading-relaxed text-mute">Other devices will sign out when their current session expires. You stay signed in here.</p>
    </div>
  );
}
