import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { signalRelayDesk } from "./signal-relay-desk";

/** Wake linked devices after a committed membership sale or renewal.
 * The command queue's database signal still delivers the command if this read or wake fails. */
export async function signalMemberDoorDevices(
  client: SupabaseClient<Database>,
  organizationId: string,
  memberId: string,
): Promise<void> {
  try {
    const { data, error } = await client.from("biometric_device_enrollments")
      .select("device_serial")
      .eq("organization_id", organizationId)
      .eq("member_id", memberId)
      .eq("enabled", true)
      .eq("is_present", true);
    if (error || !data?.length) return;
    await Promise.all([...new Set(data.map((row) => row.device_serial))].map(signalRelayDesk));
  } catch {
    // This is a latency improvement, never a reason to fail a completed sale.
  }
}
