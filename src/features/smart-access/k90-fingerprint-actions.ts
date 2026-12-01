"use server";

import { after } from "next/server";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { signalRelayDesk } from "./signal-relay-desk";

const targetSchema = z.object({ memberId: z.string().uuid(), deviceId: z.string().uuid() });

export async function deferK90NetworkChange(deviceId: string, challenge: string) {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return "Only the gym owner can save this reminder.";
  const billingError = billingWriteError(ctx);
  if (billingError) return billingError;
  if (![deviceId, challenge].every(value => z.string().uuid().safeParse(value).success)) {
    return "Please review the current network change and try again.";
  }
  const client = await createClient();
  const { data } = await client.rpc("defer_k90_network_change", {
    p_organization_id: ctx.organization.id, p_device_id: deviceId, p_challenge: challenge,
  });
  return data === true ? null : "Couldn’t save the reminder. Refresh the dashboard and try again.";
}

export async function confirmK90NetworkChange(deviceId: string, challenge: string, proof: string) {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return "Only the gym owner can confirm this change.";
  const billingError = billingWriteError(ctx);
  if (billingError) return billingError;
  if (![deviceId, challenge, proof].every(value => z.string().uuid().safeParse(value).success)) {
    return "Please review the current IP change and try again.";
  }
  const client = await createClient();
  const { data } = await client.rpc("confirm_k90_network_change", {
    p_organization_id: ctx.organization.id, p_device_id: deviceId, p_challenge: challenge, p_proof: proof,
  });
  return data === true ? null : "The connection could not be confirmed. Check that the terminal is online and try again.";
}
type Panel = {
  enabled: boolean;
  ready: boolean;
  present: boolean;
  status: "queued" | "sent" | "done" | "failed" | null;
  operation: "backup" | "restore" | "remove" | null;
  lifecycle?: string | null;
};

export async function readK90FingerprintPanel(memberId: string, deviceId: string): Promise<Panel | null> {
  if (!targetSchema.safeParse({ memberId, deviceId }).success) return null;
  const client = await createClient();
  const { data } = await client.rpc("k90_fingerprint_panel", { p_member_id: memberId, p_device_id: deviceId });
  return data && typeof data === "object" && !Array.isArray(data) && typeof data.ready === "boolean" ?
    data as Panel : null;
}

export async function changeK90FingerprintBackup(memberId: string, deviceId: string, action: "backup" | "restore" | "refresh") {
  if (!targetSchema.safeParse({ memberId, deviceId }).success || !["backup", "restore", "refresh"].includes(action)) {
    return { error: "Choose an eligible member and device." };
  }
  const client = await createClient();
  const target = { p_member_id: memberId, p_device_id: deviceId };
  const result = action === "refresh" ? await client.rpc("refresh_k90_fingerprint_inventory", target) :
    await client.rpc("queue_k90_fingerprint_operation", { ...target, p_restore: action === "restore" });
  if (result.error) {
    return { error: result.error.code === "55000" ? result.error.message : "Could not update this device’s fingerprint backup." };
  }
  const serial = await client.from("biometric_devices").select("serial").eq("id", deviceId).maybeSingle();
  if (serial.data?.serial) {
    const targetSerial = serial.data.serial;
    after(() => signalRelayDesk(targetSerial));
  }
  return { error: null };
}
