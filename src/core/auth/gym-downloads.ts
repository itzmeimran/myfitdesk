import "server-only";
import { currentBearerToken } from "./bearer-session";
import { createClient } from "@/core/db/server-client";

export async function recordGymDownload(organizationId: string, screen: string, recordId?: string) {
  const client = await createClient();
  const { error } = await client.rpc("record_gym_access", { p_org: organizationId, p_action: "export",
    p_screen: screen, p_record: recordId, p_client: currentBearerToken() ? "Android" : "Web" });
  if (error) throw new Error("The download could not be recorded.");
}
