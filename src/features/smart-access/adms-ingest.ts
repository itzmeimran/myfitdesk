import { zonedDateTimeToUtc } from "@/core/dates/timezone";
import type { AdmsPunch } from "./adms-protocol";

/** One event in the shape ingest_biometric_attendance expects. */
export type IngestEvent = {
  enrollment_id: string;
  timestamp: string;
  type: "check_in" | "check_out" | "unknown";
  device_id: string;
};

/** ingest_biometric_attendance accepts at most this many events per call. */
export const INGEST_BATCH_SIZE = 1000;

/**
 * The device's own check-in/out key: 0 = check in, 1 = check out. 255 means no
 * key was chosen (a plain face or finger punch), and the other codes (breaks,
 * overtime) are not tracked, so both are `unknown`, which the attendance
 * calendar already counts as present.
 */
export function punchType(state: string): IngestEvent["type"] {
  if (state === "0") return "check_in";
  if (state === "1") return "check_out";
  return "unknown";
}

/**
 * A device stamps punches in its own wall-clock time with no zone. That clock
 * is set at the gym, so it is read in the timezone of the branch the device is
 * linked to. A punch whose time is not a real calendar time is skipped.
 */
export function punchesToEvents(punches: AdmsPunch[], serial: string, timeZone: string): IngestEvent[] {
  const events: IngestEvent[] = [];
  for (const punch of punches) {
    const [date, clock] = punch.localTime.split(" ");
    const [hh, mm, ss] = clock.split(":");
    const instant = zonedDateTimeToUtc(date, `${hh}:${mm}`, timeZone);
    const ms = instant.getTime() + Number(ss) * 1000;
    if (!Number.isFinite(ms)) continue;
    events.push({
      enrollment_id: punch.pin,
      timestamp: new Date(ms).toISOString(),
      type: punchType(punch.state),
      device_id: serial,
    });
  }
  return events;
}

export function inBatches<T>(items: T[], size = INGEST_BATCH_SIZE): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
}
