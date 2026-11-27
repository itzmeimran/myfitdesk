"use server";

import { after } from "next/server";
import { z } from "zod";
import { createClient } from "@/core/db/server-client";
import { signalRelayDesk } from "./signal-relay-desk";

const targetSchema = z.object({ memberId: z.string().uuid(), deviceId: z.string().uuid() });
type Panel = {
  enabled: boolean;
  ready: boolean;
  present: boolean;
  status: "queued" | "sent" | "done" | "failed" | null;
  operation: "backup" | "restore" | null;
};

export async function readK90FingerprintPanel(memberId: string, deviceId: string): Promise<Panel | null> {
  if (!targetSchema.safeParse({ memberId, deviceId }).success) return null;
  const client = await createClient();
  const { data } = await client.rpc("k90_fingerprint_panel", { p_member_id: memberId, p_device_id: deviceId });
  return data && typeof data === "object" && !Array.isArray(data) && typeof data.ready === "boolean" ?
    data as Panel : null;
}

export async function changeK90FingerprintBackup(memberId: string, deviceId: string, action: "enable" | "backup" | "restore" | "refresh") {
  if (!targetSchema.safeParse({ memberId, deviceId }).success || !["enable", "backup", "restore", "refresh"].includes(action)) {
    return { error: "Choose an eligible member and device." };
  }
  const client = await createClient();
  const target = { p_member_id: memberId, p_device_id: deviceId };
  const result = action === "enable" ? await client.rpc("enable_k90_fingerprint_backup", target) :
    action === "refresh" ? await client.rpc("refresh_k90_fingerprint_inventory", target) :
    await client.rpc("queue_k90_fingerprint_operation", { ...target, p_restore: action === "restore" });
  if (result.error) {
    return { error: result.error.code === "55000" ? result.error.message : "Could not update this device’s fingerprint backup." };
  }
  if (action !== "enable") {
    const serial = await client.from("biometric_devices").select("serial").eq("id", deviceId).maybeSingle();
    if (serial.data?.serial) {
      const targetSerial = serial.data.serial;
      after(() => signalRelayDesk(targetSerial));
    }
  }
  return { error: null };
}
