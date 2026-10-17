"use server";

import { createHash } from "node:crypto";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { canSeeNotification } from "./visibility";

const secret = z.string().regex(/^[a-f0-9]{64}$/);
const token = z.string().max(256).regex(/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/);
const installationHash = (value: string) => createHash("sha256").update(value).digest("hex");
type PushRpc = { rpc: (name: string, args: Record<string,string>) => Promise<{error: unknown}> };

export async function registerMobilePush(input: unknown) {
  const parsed = z.object({ installationSecret: secret, expoToken: token }).safeParse(input);
  if (!parsed.success) return { error: "Couldn't connect notifications on this device. Try again." };
  const ctx = await getSessionContext();
  const client = await createClient();
  // Generated types predate 0116; keep the untyped boundary at this RPC only.
  const { error } = await (client as unknown as PushRpc).rpc("register_mobile_push_device", {
    p_installation_hash: installationHash(parsed.data.installationSecret),
    p_organization_id: ctx.organization.id,
    p_expo_token: parsed.data.expoToken,
  });
  return { error: error ? "Couldn't connect notifications. Try again when you're online." : null };
}

export async function unregisterMobilePush(installationSecret: unknown) {
  const parsed = secret.safeParse(installationSecret);
  if (!parsed.success) return { error: "Couldn't disconnect notifications. Try again." };
  const client = await createClient();
  // No workspace gate: logout must work after membership access changes.
  // The RPC authenticates and deletes only this user's install.
  const { error } = await (client as unknown as PushRpc).rpc("unregister_mobile_push_device", {
    p_installation_hash: installationHash(parsed.data),
  });
  return { error: error ? "Couldn't disconnect notifications. Try again when you're online." : null };
}

export async function resolveMobilePushNotification(input: unknown) {
  const parsed = z.object({ userId: z.uuid(), organizationId: z.uuid(), notificationIds: z.array(z.uuid()).min(1).max(10) }).safeParse(input);
  if (!parsed.success) return { rows: [], error: "That notification couldn't be opened." };
  const ctx = await getSessionContext();
  if (ctx.userId !== parsed.data.userId || ctx.organization.id !== parsed.data.organizationId) return { rows: [], error: null };
  const client = await createClient();
  const { data, error } = await client.from("notifications").select("*").eq("organization_id",ctx.organization.id)
    .in("id",parsed.data.notificationIds).order("created_at", { ascending: false });
  if (error) return { rows: [], error: "Couldn't open this notification. Try again when you're online." };
  return { rows: (data ?? []).filter(row => canSeeNotification(row,ctx) && (!row.branch_id || ctx.branches.some(b => b.id === row.branch_id)))
    .map(row => ({ ...row, readAt: null })), error: null };
}
