/**
 * The staff attendance calendar's rules: the member calendar's own rules (attendance-calendar.ts), fed a
 * different notion of "which days count". A member is only expected on days their membership covers; a team
 * member has no membership, so every day from the day they were added counts, up to the last day they used the
 * door once they are disabled.
 *
 * What this deliberately does NOT claim: MyFitDesk has no roster, weekly off or leave data for team members, so a
 * finished day with no punch is "no punch recorded", not "absent". The calendar shows the number of days present
 * and the number with no punch, and never a percentage, because a person who works six days a week would otherwise
 * read as 86% forever. When a roster exists, those days belong in `not_applicable` exactly as gym closures do for
 * members.
 *
 * Pure, so it is tested without a server (`npm run test:smart-access`).
 */
import { zonedDayIso } from "@/core/dates/timezone";
import { addDaysIso } from "@/core/membership/status";
import {
  buildAttendance,
  type AttendanceEvent,
  type AttendanceResult,
  type AttendanceTerm,
  type TrackingPeriod,
} from "./attendance-calendar";

/** Far enough ahead that an active team member never "ends". */
const OPEN_ENDED = "9999-12-31";

/**
 * The one span of days this person is expected to be reachable by the door. From the day they were added;
 * open-ended while they are active; for a disabled person, up to the last day they actually used the door
 * (there is no disabled-on date to read, and guessing one would invent days).
 */
export function staffExpectedTerms(input: {
  createdAt: string;
  disabled: boolean;
  lastPunchAt: string | null;
  timeZone: string;
}): AttendanceTerm[] {
  const start = zonedDayIso(input.createdAt, input.timeZone);
  let end = OPEN_ENDED;
  if (input.disabled) {
    const last = input.lastPunchAt ? zonedDayIso(input.lastPunchAt, input.timeZone) : null;
    // No punch ever: nothing is expected, so every day reads as outside the span.
    end = last && last >= start ? last : addDaysIso(start, -1);
  }
  return [{ status: "active", start_date: start, end_date: end }];
}

export function buildStaffAttendance(input: {
  fromIso: string;
  toIso: string;
  todayIso: string;
  timeZone: string;
  createdAt: string;
  disabled: boolean;
  lastPunchAt: string | null;
  events: AttendanceEvent[];
  trackingPeriods: TrackingPeriod[];
  coveredUntil: string | null;
}): AttendanceResult {
  return buildAttendance({
    fromIso: input.fromIso,
    toIso: input.toIso,
    todayIso: input.todayIso,
    timeZone: input.timeZone,
    terms: staffExpectedTerms(input),
    events: input.events,
    trackingPeriods: input.trackingPeriods,
    coveredUntil: input.coveredUntil,
  });
}
