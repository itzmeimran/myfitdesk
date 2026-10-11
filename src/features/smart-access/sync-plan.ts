/**
 * What a sync WOULD do — pure planning, no device contact. Used by the
 * /api/integrations/essl/sync endpoints to answer "who should be allowed or
 * blocked" from membership records, while live device commands stay off
 * until the gym's eSSL software and device capabilities are verified (see
 * provider.ts and SMART-ACCESS.md).
 */
import { pickCurrentTerm, type TermLike } from "@/core/membership/status";

export type DeviceAccess = "allow" | "block";

/** Allowed through the door only with a term that covers today and is
 * active. Frozen, expired, cancelled, future-booked or no term → blocked. */
export function resolveDeviceAccess(terms: (TermLike & { deleted_at?: string | null })[], todayIso: string): DeviceAccess {
  const live = terms.filter((term) => !term.deleted_at);
  const current = pickCurrentTerm(live, todayIso);
  if (!current || current.status !== "active") return "block";
  if (current.start_date && current.start_date > todayIso) return "block";
  return current.end_date >= todayIso ? "allow" : "block";
}

export type SyncPlanMember = {
  memberId: string;
  enrollmentId: string | null;
  terms: (TermLike & { deleted_at?: string | null })[];
};

export type SyncPlanEntry = { memberId: string; enrollmentId: string; access: DeviceAccess };

export type SyncPlan = {
  members: number;
  unmapped: number;
  allow: number;
  block: number;
  entries: SyncPlanEntry[];
};

/** Only mapped members produce a device instruction. Nothing here ever
 * removes a device user: "block" means deny access, never delete. */
export function buildSyncPlan(members: SyncPlanMember[], todayIso: string): SyncPlan {
  const entries: SyncPlanEntry[] = [];
  let unmapped = 0;
  for (const member of members) {
    if (!member.enrollmentId) {
      unmapped++;
      continue;
    }
    entries.push({ memberId: member.memberId, enrollmentId: member.enrollmentId, access: resolveDeviceAccess(member.terms, todayIso) });
  }
  return {
    members: members.length,
    unmapped,
    allow: entries.filter((entry) => entry.access === "allow").length,
    block: entries.filter((entry) => entry.access === "block").length,
    entries,
  };
}
