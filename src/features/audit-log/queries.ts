import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export type AuditLogEntry = {
  id: number;
  actorId: string | null;
  action: "INSERT" | "UPDATE" | "DELETE";
  tableName: string;
  recordId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  changedFields: string[];
  at: string;
};

export type AuditLogPage = {
  entries: AuditLogEntry[];
  /** The `id` to pass back as `before` to load the next, older page — null
   * once there is nothing further back. */
  nextCursor: number | null;
};

const PAGE_SIZE = 50;

/**
 * Recent activity for the H-9 audit trail (migration 0042), newest first.
 *
 * Cursors on `id` (a bigserial, so strictly increasing), not `at` — several
 * rows written by one statement (e.g. `sell_membership_write` cancelling two
 * terms and inserting a third) share the exact same `at` timestamp, since
 * Postgres's `now()` is constant for a statement's duration. Paginating on
 * `at` alone would silently drop or duplicate rows across that boundary;
 * `id` has no ties to break.
 *
 * RLS (`audit_log_select_owner`) already restricts this to an owner reading
 * their own organization's trail — this function does not re-check the
 * caller's role, matching every other RLS-scoped query in this codebase.
 */
export async function listAuditLogEntries(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  before?: number | null,
): Promise<AuditLogPage> {
  let query = supabase
    .from("audit_log")
    .select("id, actor_id, action, table_name, record_id, before, after, changed_fields, at")
    .eq("organization_id", organizationId)
    .order("id", { ascending: false })
    .limit(PAGE_SIZE + 1);

  if (before != null) {
    query = query.lt("id", before);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(`Failed to load the activity trail: ${error.message}`);
  }

  const rows = data ?? [];
  const hasMore = rows.length > PAGE_SIZE;
  const page = hasMore ? rows.slice(0, PAGE_SIZE) : rows;

  return {
    entries: page.map((row) => ({
      id: row.id,
      actorId: row.actor_id,
      action: row.action,
      tableName: row.table_name,
      recordId: row.record_id,
      before: row.before,
      after: row.after,
      changedFields: row.changed_fields ?? [],
      at: row.at,
    })),
    nextCursor: hasMore ? page[page.length - 1].id : null,
  };
}
