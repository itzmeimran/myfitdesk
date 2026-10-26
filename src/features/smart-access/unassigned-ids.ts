/**
 * Device IDs that exist on an eSSL device but belong to nobody in MyFitDesk:
 * a person enrolled straight on the device, or an ID whose member was
 * unlinked. Pure (no React, no database) so the wording is tested directly.
 *
 * They come from the enrollment-ID ledger (0122): a punch that names an ID
 * the ledger has not met is recorded as "discovered", and unlinking a member
 * leaves their ID behind as "unassigned" because it is still on the device.
 */
import { formatEnrolledDate } from "./enrollment-panel";

export type UnassignedSource = "allocated" | "manual" | "discovered";

export type UnassignedEnrollmentId = {
  deviceId?: string;
  deviceLabel?: string;
  enrollmentId: string;
  source: UnassignedSource;
  /** The device that reported it, when one did. */
  deviceSerial: string | null;
  firstSeenAt: string;
  faceEnrolled: boolean;
};

export function unassignedRowKey(row: UnassignedEnrollmentId): string {
  return `${row.deviceId ?? row.deviceSerial ?? "legacy"}:${row.enrollmentId}`;
}

type LedgerRow = {
  enrollment_id: string;
  source: string;
  origin_device_serial: string | null;
  created_at: string;
  face_status: string;
};

const SOURCES: readonly string[] = ["allocated", "manual", "discovered"];

export function parseUnassignedRows(rows: readonly LedgerRow[] | null | undefined): UnassignedEnrollmentId[] {
  return (rows ?? []).map((row) => ({
    enrollmentId: row.enrollment_id,
    source: (SOURCES.includes(row.source) ? row.source : "discovered") as UnassignedSource,
    deviceSerial: row.origin_device_serial,
    firstSeenAt: row.created_at,
    faceEnrolled: row.face_status === "enrolled",
  }));
}

/** "Device 1091": the last four characters, the same label the member panel uses. */
export function deviceShortName(serial: string | null): string | null {
  if (!serial) return null;
  return `Device ${serial.slice(-4)}`;
}

/** The one line under an ID that says where it came from. */
export function unassignedNote(row: UnassignedEnrollmentId, timeZone: string): string {
  const date = formatEnrolledDate(row.firstSeenAt, timeZone);
  const device = deviceShortName(row.deviceSerial);
  const when = date ? ` on ${date}` : "";
  switch (row.source) {
    case "discovered":
      return `${device ? `${device} reported` : "A device reported"} this ID${when}. It isn't linked to a member.`;
    case "allocated":
      return `MyFitDesk created this ID${when}. Its member has been unlinked.`;
    case "manual":
      return `This ID was linked to a member${when ? ` (first recorded${when})` : ""} who has since been unlinked.`;
  }
}

export function linkedMessage(enrollmentId: string, memberName: string): string {
  return `Linked ID ${enrollmentId} to ${memberName}. Their check-ins from now on will appear on their profile.`;
}
