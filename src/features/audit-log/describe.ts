import type { AuditLogEntry } from "@/features/audit-log/queries";

/** Plain, no "server-only" — used from both the Server Component page (for
 * the summary line) and the Client Component list (for the expanded diff). */

const TABLE_LABELS: Record<string, string> = {
  payments: "Payment",
  member_subscriptions: "Membership",
  membership_plans: "Plan",
  staff_memberships: "Staff member",
};

export function tableLabel(tableName: string): string {
  return TABLE_LABELS[tableName] ?? tableName;
}

const ACTION_LABELS: Record<AuditLogEntry["action"], string> = {
  INSERT: "Created",
  UPDATE: "Updated",
  DELETE: "Deleted",
};

export function actionLabel(action: AuditLogEntry["action"]): string {
  return ACTION_LABELS[action];
}

/** Columns every audited table carries that say nothing about *what*
 * changed — noise in a human-facing trail, not a real business change. */
const NOISE_FIELDS = new Set(["updated_at", "created_at"]);

/** `changed_fields` with the noise columns stripped, for both the row's
 * one-line summary and the expanded diff — the two must agree on what
 * counts as "changed" or the summary count and the diff list would drift. */
export function meaningfulChangedFields(entry: AuditLogEntry): string[] {
  return entry.changedFields.filter((field) => !NOISE_FIELDS.has(field));
}

export function fieldLabel(field: string): string {
  return field.replace(/_/g, " ");
}

/** A jsonb/scalar value from `before`/`after` as one readable line. Objects
 * and arrays (e.g. `payments.provider_metadata`) fall back to compact JSON
 * rather than "[object Object]"; everything else is just String()'d. */
export function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

export function formatTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}
