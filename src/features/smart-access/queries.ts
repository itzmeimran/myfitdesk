import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingColumnError, isMissingFunctionError, isMissingTableError } from "@/core/db/missing-table";
import { startOfZonedDayUtcIso } from "@/core/dates/timezone";
import { addDaysIso } from "@/core/membership/status";
import { parseSmartAccessState, UNAVAILABLE_SMART_ACCESS, type SmartAccessState } from "./activation";
import type { AttendanceEvent, AttendanceTerm, TrackingPeriod } from "./attendance-calendar";
import {
  credentialInfo,
  credentialOfKind,
  EMPTY_ENROLLMENT_PANEL,
  type EnrollmentPanelData,
  type OutstandingCommand,
} from "./enrollment-panel";
import { parseUnassignedRows, type UnassignedEnrollmentId } from "./unassigned-ids";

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

/**
 * Everything the "Device enrollment" panel shows for one member: the ID, the
 * state of each credential, the devices this person may use, and the commands
 * still waiting on a device. RLS returns nothing unless Smart Access is active,
 * and a database without migration 0122 reads as an empty panel (degrades
 * closed, never throws), so the rest of Member Details always renders.
 */
export async function getMemberEnrollmentPanel(client: Client, memberId: string): Promise<EnrollmentPanelData> {
  const readLedger = async () => {
    // 0129 added the "last re-enroll failed" columns. Before it lands they do not exist, and a missing
    // column must not blank the whole panel, so ask again without them.
    const withRetry = await client
      .from("biometric_enrollment_ids")
      .select("enrollment_id, face_status, face_enrolled_at, fingerprint_status, fingerprint_enrolled_at, face_retry_failed_at, fingerprint_retry_failed_at")
      .eq("member_id", memberId)
      .maybeSingle();
    if (!withRetry.error || !isMissingColumnError(withRetry.error)) return withRetry;
    const plain = await client
      .from("biometric_enrollment_ids")
      .select("enrollment_id, face_status, face_enrolled_at, fingerprint_status, fingerprint_enrolled_at")
      .eq("member_id", memberId)
      .maybeSingle();
    return { ...plain, data: plain.data ? { ...plain.data, face_retry_failed_at: null, fingerprint_retry_failed_at: null } : null };
  };
  const [ledger, commands, devices] = await Promise.all([
    readLedger(),
    client
      .from("biometric_device_commands")
      .select("id, kind, status")
      .eq("member_id", memberId)
      .in("status", ["queued", "sent"])
      .order("created_at", { ascending: true }),
    client.rpc("list_member_devices", { p_member_id: memberId }),
  ]);

  for (const result of [ledger, commands, devices]) {
    if (result.error && !isMissingTableError(result.error) && !isMissingFunctionError(result.error)) {
      console.error("enrollment panel read failed", result.error.message);
    }
  }
  if (ledger.error) return EMPTY_ENROLLMENT_PANEL;

  const row = ledger.data;
  // Numbers the device has reported that nobody holds: only worth asking for while this
  // member has no ID of their own. Never fatal: without them the panel just shows none.
  let candidates: EnrollmentPanelData["candidates"] = [];
  if (!row?.enrollment_id) {
    const found = await client.rpc("list_device_id_candidates", { p_member_id: memberId });
    if (found.error) {
      if (!isMissingFunctionError(found.error)) console.error("device ID candidates read failed", found.error.message);
    } else {
      candidates = (found.data ?? []).map((c) => ({ enrollmentId: c.enrollment_id, firstSeenAt: c.first_seen_at, faceEnrolled: c.face_enrolled }));
    }
  }
  return {
    enrollmentId: row?.enrollment_id ?? null,
    candidates,
    credentials: {
      face: credentialInfo(row?.face_status, row?.face_enrolled_at, row?.face_retry_failed_at),
      fingerprint: credentialInfo(row?.fingerprint_status, row?.fingerprint_enrolled_at, row?.fingerprint_retry_failed_at),
    },
    devices: (devices.data ?? []).map((d) => ({
      id: d.id,
      label: d.label,
      branchName: d.branch_name,
      sameBranch: d.same_branch,
      online: d.online,
    })),
    commands: (commands.data ?? []).flatMap((c): OutstandingCommand[] =>
      c.status === "queued" || c.status === "sent"
        ? [{ id: c.id, kind: c.kind, status: c.status, credential: credentialOfKind(c.kind) }]
        : [],
    ),
  };
}

/**
 * IDs the device holds that no member or staff member owns, newest first. The
 * ledger's select policy gives these rows to the gym owner only, and only
 * while Smart Access is active, so anyone else simply gets an empty list.
 */
export async function listUnassignedEnrollmentIds(client: Client, limit = 200): Promise<UnassignedEnrollmentId[]> {
  const { data, error } = await client
    .from("biometric_enrollment_ids")
    .select("enrollment_id, source, origin_device_serial, created_at, face_status")
    .eq("holder", "unassigned")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) {
    if (!isMissingTableError(error)) console.error("unassigned enrollment IDs read failed", error.message);
    return [];
  }
  return parseUnassignedRows(data);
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

/** Enrollment IDs by staff membership id, for the Team screen. Owner-only at
 * the database; anyone else simply gets an empty map. */
export async function listStaffEnrollmentIds(client: Client, organizationId: string): Promise<Map<string, string>> {
  const { data, error } = await client
    .from("staff_biometric_enrollments")
    .select("staff_membership_id, essl_enrollment_id")
    .eq("organization_id", organizationId);
  if (error) {
    if (!isMissingTableError(error)) console.error("staff enrollment read failed", error.message);
    return new Map();
  }
  return new Map((data ?? []).map((row) => [row.staff_membership_id, row.essl_enrollment_id]));
}

export type StaffDayPunches = { staffMembershipId: string; punches: { at: string; type: "check_in" | "check_out" | "unknown" }[] };

/** Every staff punch on one gym-local day, oldest first, grouped by person.
 * RLS decides whose rows come back: the owner gets everyone, anyone else
 * only themselves. */
export async function listStaffPunchesForDay(
  client: Client,
  organizationId: string,
  dayIso: string,
  timeZone: string,
): Promise<StaffDayPunches[]> {
  const { data, error } = await client
    .from("staff_attendance_events")
    .select("staff_membership_id, event_type, event_timestamp")
    .eq("organization_id", organizationId)
    .gte("event_timestamp", startOfZonedDayUtcIso(dayIso, timeZone))
    .lt("event_timestamp", startOfZonedDayUtcIso(addDaysIso(dayIso, 1), timeZone))
    .order("event_timestamp", { ascending: true })
    .limit(5000);
  if (error) {
    if (!isMissingTableError(error)) console.error("staff attendance read failed", error.message);
    return [];
  }
  const byStaff = new Map<string, StaffDayPunches>();
  for (const row of data ?? []) {
    const entry = byStaff.get(row.staff_membership_id) ?? { staffMembershipId: row.staff_membership_id, punches: [] };
    entry.punches.push({ at: row.event_timestamp, type: row.event_type });
    byStaff.set(row.staff_membership_id, entry);
  }
  return [...byStaff.values()];
}
