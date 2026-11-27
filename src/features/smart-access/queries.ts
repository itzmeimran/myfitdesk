import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingFunctionError, isMissingTableError } from "@/core/db/missing-table";
import { startOfZonedDayUtcIso } from "@/core/dates/timezone";
import { addDaysIso } from "@/core/membership/status";
import { parseSmartAccessState, UNAVAILABLE_SMART_ACCESS, type SmartAccessState } from "./activation";
import type { AttendanceEvent, AttendanceTerm, TrackingPeriod } from "./attendance-calendar";
import {
  CREDENTIAL_KEYS,
  credentialInfo,
  credentialOfKind,
  pickDevice,
  type DeviceEnrollmentState,
  EMPTY_ENROLLMENT_PANEL,
  type EnrollmentPanelData,
  type OutstandingCommand,
  type PanelDevice,
} from "./enrollment-panel";
import { type UnassignedEnrollmentId } from "./unassigned-ids";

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

/** The preferred gym reference kept for legacy forms. Actual device PINs come
 * from getMemberEnrollmentPanel and may differ between devices. */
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

/** Device capabilities come from the same branch-scoped list as the device picker. */
export async function listMemberEnrollmentDevices(client: Client, memberId: string): Promise<PanelDevice[] | null> {
  const args = { p_member_id: memberId };
  const options = await client.rpc("list_member_device_enrollment_options", args);
  const toDevice = (device: Database["public"]["Functions"]["list_member_devices"]["Returns"][number]): PanelDevice => ({
    id: device.id, label: device.label, branchName: device.branch_name, sameBranch: device.same_branch, online: device.online,
  });
  if (options.error) {
    if (!isMissingFunctionError(options.error)) return null;
    const basic = await client.rpc("list_member_devices", args);
    return basic.error ? null : (basic.data ?? []).map(toDevice);
  }
  return (options.data ?? []).map((device) => ({
    ...toDevice(device),
    supportedCredentials: CREDENTIAL_KEYS.filter((credential) => (credential === "face" ? device.supports_face :
      credential === "fingerprint" ? device.supports_fingerprint : device.supports_card) !== false),
    remoteCardEnrollment: device.remote_card_enrollment,
  }));
}

/**
 * Everything the "Device enrollment" panel shows for one member: the ID, the
 * state of each credential, the devices this person may use, and the commands
 * still waiting on a device. RLS returns nothing unless Smart Access is active,
 * and a database without migration 0134 reads as an empty panel (degrades
 * closed, never throws), so the rest of Member Details always renders.
 */
export async function getMemberEnrollmentPanel(client: Client, memberId: string): Promise<EnrollmentPanelData> {
  const [identities, commands, devices, candidates, capabilities] = await Promise.all([
    client.from("biometric_device_enrollments")
      .select("id, device_id, enrollment_id, enabled, is_present, disabled_reason, face_status, face_enrolled_at, face_retry_failed_at, fingerprint_status, fingerprint_enrolled_at, fingerprint_retry_failed_at, card_status, card_enrolled_at, card_retry_failed_at, desired_validity_revision, confirmed_validity_revision, validity_confirmed_at, validity_last_error")
      .eq("member_id", memberId).or("enabled.eq.true,disabled_reason.eq.replacement_requested"),
    client.from("biometric_device_commands").select("id, kind, status, device_enrollment_id, created_at, sent_at, capture_completed_at, handback_authorized_at")
      .eq("member_id", memberId).in("status", ["queued", "sent"]).order("created_at", { ascending: true }),
    listMemberEnrollmentDevices(client, memberId),
    client.rpc("list_unassigned_device_enrollments", { p_member_id: memberId }),
    client.from("biometric_devices").select("id, firmware, push_dialect, validity_update_firmware, validity_update_verified_at, writes_quarantined_at"),
  ]);
  for (const result of [identities, commands, candidates]) {
    if (result.error && !isMissingTableError(result.error) && !isMissingFunctionError(result.error)) {
      console.error("enrollment panel read failed", result.error.message);
    }
  }
  if (identities.error || !devices) return EMPTY_ENROLLMENT_PANEL;
  const offeredDevices = devices;
  const deviceEnrollments: Record<string, DeviceEnrollmentState> = {};
  for (const device of offeredDevices) {
    const row = (identities.data ?? []).find((identity) => identity.device_id === device.id);
    const capability = (capabilities.data ?? []).find((d) => d.id === device.id);
    const removalPending = row?.disabled_reason === "replacement_requested" || (commands.data ?? []).some((command) =>
      command.device_enrollment_id === row?.id && (command.kind === "delete_user" || command.kind === "delete_authorization"));
    deviceEnrollments[device.id] = {
      removalPending,
      access: row && capability?.push_dialect === "acc" ? {
        pending: row.desired_validity_revision === 0 || row.desired_validity_revision !== row.confirmed_validity_revision || !row.validity_confirmed_at,
        canSync: !capability.writes_quarantined_at,
        confirmedAt: row.validity_confirmed_at,
        error: capability.writes_quarantined_at ? "Device updates are paused for review. Contact MyFitDesk support." : row.validity_last_error,
      } : undefined,
      enrollmentId: row?.enrollment_id ?? null,
      candidates: row ? [] : (candidates.data ?? []).filter((c) => c.device_id === device.id)
        .map((c) => ({ enrollmentId: c.enrollment_id, firstSeenAt: c.first_seen_at, faceEnrolled: false })),
      credentials: {
        face: credentialInfo(row?.face_status, row?.face_enrolled_at, row?.face_retry_failed_at),
        fingerprint: credentialInfo(row?.fingerprint_status, row?.fingerprint_enrolled_at, row?.fingerprint_retry_failed_at),
        card: credentialInfo(row?.card_status, row?.card_enrolled_at, row?.card_retry_failed_at),
      },
      commands: (commands.data ?? []).flatMap((c): OutstandingCommand[] =>
        row && c.device_enrollment_id === row.id && (c.status === "queued" || c.status === "sent")
          ? [{ id: c.id, kind: c.kind, status: c.status, credential: credentialOfKind(c.kind),
              createdAt: c.created_at, sentAt: c.sent_at, captureCompletedAt: c.capture_completed_at,
              handbackAuthorizedAt: c.handback_authorized_at }] : []),
    };
  }
  const selected = pickDevice(offeredDevices, null);
  const initial = selected ? deviceEnrollments[selected.id] : undefined;
  return { ...EMPTY_ENROLLMENT_PANEL, ...initial, devices: offeredDevices, deviceEnrollments };
}

/**
 * Unclaimed device/PIN pairs, newest first. A PIN held by another person on a
 * different device does not hide this row. The page uses this for its owner list.
 */
export async function listUnassignedEnrollmentIds(client: Client, organizationId: string, limit = 200): Promise<UnassignedEnrollmentId[]> {
  const { data, error } = await client.rpc("list_unassigned_device_enrollments", { p_org: organizationId });
  if (error) {
    if (!isMissingFunctionError(error)) console.error("unassigned device IDs read failed", error.message);
    return [];
  }
  return (data ?? []).slice(0, limit).map((row) => ({
    deviceId: row.device_id, deviceLabel: row.device_label, deviceSerial: row.device_serial,
    enrollmentId: row.enrollment_id, source: "discovered" as const, firstSeenAt: row.first_seen_at, faceEnrolled: false,
  }));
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

/**
 * Everything the staff attendance calendar needs for one team member and range. RLS decides who may read: an
 * owner reads anyone, anyone else only their own row and punches, so asking for a colleague simply finds
 * nothing. Returns null when the team member can't be read.
 */
export async function loadStaffAttendanceInputs(
  client: Client,
  input: { staffMembershipId: string; integrationId: string; fromIso: string; toIso: string; timeZone: string },
): Promise<{
  createdAt: string;
  disabled: boolean;
  lastPunchAt: string | null;
  events: AttendanceEvent[];
  trackingPeriods: TrackingPeriod[];
} | null> {
  const fromUtc = startOfZonedDayUtcIso(addDaysIso(input.fromIso, -1), input.timeZone);
  const toUtc = startOfZonedDayUtcIso(addDaysIso(input.toIso, 2), input.timeZone);
  const staff = await client
    .from("staff_memberships")
    .select("created_at, access_status")
    .eq("id", input.staffMembershipId)
    .maybeSingle();
  if (staff.error) throw new Error(staff.error.message);
  if (!staff.data) return null;
  const disabled = staff.data.access_status === "disabled";
  const [events, periods, last] = await Promise.all([
    client
      .from("staff_attendance_events")
      .select("event_timestamp, event_type")
      .eq("staff_membership_id", input.staffMembershipId)
      .gte("event_timestamp", fromUtc)
      .lt("event_timestamp", toUtc)
      .order("event_timestamp")
      .limit(MAX_EVENTS),
    client.from("biometric_tracking_periods").select("started_at, ended_at").eq("integration_id", input.integrationId),
    // Only a disabled person needs it: it is where their span of expected days ends.
    disabled
      ? client
          .from("staff_attendance_events")
          .select("event_timestamp")
          .eq("staff_membership_id", input.staffMembershipId)
          .order("event_timestamp", { ascending: false })
          .limit(1)
      : Promise.resolve({ data: null, error: null }),
  ]);
  for (const result of [events, periods, last]) {
    if (result.error) throw new Error(result.error.message);
  }
  return {
    createdAt: staff.data.created_at,
    disabled,
    lastPunchAt: last.data?.[0]?.event_timestamp ?? null,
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
