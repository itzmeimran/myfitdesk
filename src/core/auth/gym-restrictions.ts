import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export async function gymOperationLocked(client: SupabaseClient<Database>, org: string,
  operation: "read_only" | "block_payments" | "block_whatsapp" | "block_member_edits" | "block_financial_edits") {
  const { data, error } = await client.rpc("organization_operation_locked", { p_organization_id: org, p_lock_type: operation });
  return Boolean(error) || data !== false;
}
