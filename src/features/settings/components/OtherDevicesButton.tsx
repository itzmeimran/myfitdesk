"use client";

import { useState } from "react";
import { useToast } from "@/components/Toast";
import { DevicesIcon } from "@/core/ui/icons";
import { signOutOtherDevices } from "../account-actions";

/** A list row, matching "Change password" and "Sign out" beside it. */
export function OtherDevicesButton() {
  const toast = useToast();
  const [pending, setPending] = useState(false);

  async function run() {
    if (pending) return;
    setPending(true);
    try {
      const result = await signOutOtherDevices();
      if (result.error) toast.error(result.error);
      else toast.success("Other devices will need to sign in again. You're still signed in here.");
    } catch {
      toast.error("Couldn't sign out other devices. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <button
      type="button"
      onClick={run}
      disabled={pending}
      className="flex min-h-[52px] w-full flex-wrap items-center justify-between gap-x-4 text-left text-[15px] disabled:pointer-events-none disabled:opacity-60"
    >
      <span className="flex items-center gap-2.5">
        <DevicesIcon size={16} aria-hidden />
        {pending ? "Signing out…" : "Sign out other devices"}
      </span>
      <span className="text-[13px] text-mute">You stay signed in here</span>
    </button>
  );
}
