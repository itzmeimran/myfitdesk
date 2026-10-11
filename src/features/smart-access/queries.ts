import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingFunctionError, isMissingTableError } from "@/core/db/missing-table";
import { startOfZonedDayUtcIso } from "@/core/dates/timezone";
import { addDaysIso } from "@/core/membership/status";
import { parseSmartAccessState, UNAVAILABLE_SMART_ACCESS, type SmartAccessState } from "./activation";
import type { AttendanceEvent, AttendanceTerm, TrackingPeriod } from "./attendance-calendar";

type Client = SupabaseClient<Database>;

/** Smart Access state for one gym. Degrades CLOSED: a database without 0113,
 * or a failed read, reports Smart Access as unavailable rather than guessing
 * it on. The database enforces the same gates in RLS regardless. */
export async function getSmartAccessState(client: Client, organizationId: string): Promise<SmartAccessState> {
  const { data, error } = await client.rpc("smart_access_state", { p_org: organizationId });
  if (error) {
    if (!isMissingFunctionError(error)) console.error("smart_access_state failed", error.message);
    return UNAVAILABLE_SMART_ACCESS;
  }
  return parseSmartAccessState(data as Record<string, unknown>);
}

/** The member's current eSSL enrollment ID, or null. RLS returns nothing
 * unless Smart Access is active for the gym. */
export async function getMemberEnrollmentId(client: Client, memberId: string): Promise<string | null> {
  const { data, error } = await client
    .from("member_biometric_enrollments")
    .select("essl_enrollment_id")
    .eq("member_id", memberId)
    .maybeSingle();
  if (error) {
    if (!isMissingTableError(error)) console.error("member enrollment read failed", error.message);
    return null;
  }
  return data?.essl_enrollment_id ?? null;
}

const MAX_EVENTS = 5000;

/** Everything the attendance calendar needs for one member and range. The
 * event window is padded a day either side because a gym-day boundary is
 * not a UTC-day boundary; the calendar re-buckets by the gym's timezone. */
export async function loadMemberAttendanceInputs(
  client: Client,
  input: { memberId: string; integrationId: string; fromIso: string; toIso: string; timeZone: string },
): Promise<{ terms: AttendanceTerm[]; events: AttendanceEvent[]; trackingPeriods: TrackingPeriod[] }> {
  const fromUtc = startOfZonedDayUtcIso(addDaysIso(input.fromIso, -1), input.timeZone);
  const toUtc = startOfZonedDayUtcIso(addDaysIso(input.toIso, 2), input.timeZone);
  const [terms, events, periods] = await Promise.all([
    client
      .from("member_subscriptions")
      .select("status, start_date, end_date, frozen_at, deleted_at")
      .eq("member_id", input.memberId),
    client
      .from("member_attendance_events")
      .select("event_timestamp, event_type")
      .eq("member_id", input.memberId)
      .gte("event_timestamp", fromUtc)
      .lt("event_timestamp", toUtc)
      .order("event_timestamp")
      .limit(MAX_EVENTS),
    client
      .from("biometric_tracking_periods")
      .select("started_at, ended_at")
      .eq("integration_id", input.integrationId),
  ]);
  for (const result of [terms, events, periods]) {
    if (result.error) throw new Error(result.error.message);
  }
  return {
    terms: (terms.data ?? []) as AttendanceTerm[],
    events: (events.data ?? []).map((e) => ({ timestamp: e.event_timestamp, type: e.event_type })),
    trackingPeriods: (periods.data ?? []).map((p) => ({ startedAt: p.started_at, endedAt: p.ended_at })),
  };
}

export type SyncJobSummary = Database["public"]["Tables"]["biometric_sync_jobs"]["Row"];

/** Recent sync jobs (owner-only under RLS). */
export async function listRecentSyncJobs(client: Client, organizationId: string, limit = 10): Promise<SyncJobSummary[]> {
  const { data, error } = await client
    .from("biometric_sync_jobs")
    .select("*")
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) {
    if (!isMissingTableError(error)) console.error("sync jobs read failed", error.message);
    return [];
  }
  return data ?? [];
}
