// Pure Smart Access rules: attendance calendar, activation stepper, sync plan
// and input validation. Run: npm run test:smart-access
import assert from "node:assert/strict";
import {
  buildAttendance,
  isEligibleDay,
  isReliablyTracked,
  monthRange,
  resolveAttendanceRange,
  MAX_ATTENDANCE_RANGE_DAYS,
} from "@/features/smart-access/attendance-calendar";
import { buildStaffAttendance, staffExpectedTerms } from "@/features/smart-access/staff-attendance-calendar";
import { describeStaffDevice } from "@/features/smart-access/staff-door";
import { deriveActivation, parseSmartAccessState, UNAVAILABLE_SMART_ACCESS } from "@/features/smart-access/activation";
import { buildSyncPlan, resolveDeviceAccess } from "@/features/smart-access/sync-plan";
import { enrollmentConflictMessage, normalizeEnrollmentId, parseIngestPayload } from "@/features/smart-access/enrollment";
import { getProviderAdapter, ProviderCapabilityUnavailableError } from "@/features/smart-access/provider";

let checks = 0;
function test(name, run) {
  run();
  checks++;
  console.log(`PASS ${name}`);
}
async function testAsync(name, run) {
  await run();
  checks++;
  console.log(`PASS ${name}`);
}

const TZ = "Asia/Kolkata";
// Tracking ran from before the month and the connector confirmed delivery
// through the end of 25 Oct IST.
const fullTracking = [{ startedAt: "2026-09-01T00:00:00Z", endedAt: null }];
const coveredThrough25 = "2026-10-25T18:30:00Z"; // = 26 Oct 00:00 IST
const ist = (date, time) => new Date(`${date}T${time}:00+05:30`).toISOString();
const statusOf = (result, date) => result.days.find((d) => d.date === date)?.status;

const staffDoorRow = (extra = {}) => ({
  deviceId: "device-1",
  label: "Front door",
  branchName: "Main Branch",
  online: true,
  enrollmentId: null,
  enabled: null,
  isPresent: null,
  faceStatus: "none",
  fingerprintStatus: "none",
  removalPending: false,
  ...extra,
});

test("staff door: progress explains the send, scan and confirmation stages", () => {
  const sending = describeStaffDevice(staffDoorRow({ faceStatus: "pending" })).credentials[0].progress;
  const scanning = describeStaffDevice(staffDoorRow({ faceStatus: "awaiting_device" })).credentials[0].progress;
  const confirming = describeStaffDevice(staffDoorRow({ faceStatus: "installing" })).credentials[0].progress;
  const complete = describeStaffDevice(staffDoorRow({ faceStatus: "enrolled" })).credentials[0].progress;

  assert.deepEqual([sending.step, scanning.step, confirming.step, complete.step], [1, 2, 3, 3]);
  assert.equal(sending.state, "active");
  assert.match(scanning.headline, /scan the face/i);
  assert.match(confirming.next, /change automatically/i);
  assert.equal(complete.state, "complete");
});

test("staff door: an offline device gives a prerequisite and the next action", () => {
  const face = describeStaffDevice(staffDoorRow({ online: false })).credentials[0];
  assert.equal(face.canStart, false);
  assert.equal(face.progress.state, "blocked");
  assert.match(face.progress.headline, /connect the door device/i);
  assert.match(face.progress.next, /when it reconnects/i);
});

// The spec's own example: joined 1 Oct, expired 15 Oct, attended 1, 2, 4.
const octoberExample = (extra = {}) =>
  buildAttendance({
    fromIso: "2026-10-01",
    toIso: "2026-10-31",
    todayIso: "2026-10-26",
    timeZone: TZ,
    terms: [{ status: "expired", start_date: "2026-10-01", end_date: "2026-10-15" }],
    events: ["01", "02", "04"].map((d) => ({ timestamp: ist(`2026-10-${d}`, "07:00"), type: "check_in" })),
    trackingPeriods: fullTracking,
    coveredUntil: coveredThrough25,
    ...extra,
  });

test("spec example: present on 1, 2, 4; absent on the other eligible days; N/A after expiry", () => {
  const result = octoberExample();
  for (const d of ["01", "02", "04"]) assert.equal(statusOf(result, `2026-10-${d}`), "present");
  for (const d of ["03", "05", "10", "15"]) assert.equal(statusOf(result, `2026-10-${d}`), "absent");
  for (const d of ["16", "20", "25"]) assert.equal(statusOf(result, `2026-10-${d}`), "not_applicable");
  assert.deepEqual(result.stats, { present: 3, absent: 12, unavailable: 0, percentage: 20 });
});

test("renewal on 20 Oct: 16–19 stay N/A, 20 onward is eligible again", () => {
  const result = octoberExample({
    terms: [
      { status: "expired", start_date: "2026-10-01", end_date: "2026-10-15" },
      { status: "active", start_date: "2026-10-20", end_date: "2026-11-18" },
    ],
  });
  for (const d of ["16", "17", "18", "19"]) assert.equal(statusOf(result, `2026-10-${d}`), "not_applicable");
  for (const d of ["20", "21", "25"]) assert.equal(statusOf(result, `2026-10-${d}`), "absent");
});

test("today is never absent, and future dates are neutral", () => {
  const result = octoberExample({ terms: [{ status: "active", start_date: "2026-10-01", end_date: "2026-11-30" }] });
  assert.equal(statusOf(result, "2026-10-26"), "today");
  for (const d of ["27", "31"]) assert.equal(statusOf(result, `2026-10-${d}`), "future");
  const visited = octoberExample({
    terms: [{ status: "active", start_date: "2026-10-01", end_date: "2026-11-30" }],
    events: [{ timestamp: ist("2026-10-26", "06:00"), type: "check_in" }],
  });
  assert.equal(statusOf(visited, "2026-10-26"), "present");
});

test("days the connector hasn't confirmed are unavailable, never absent", () => {
  const result = octoberExample({
    terms: [{ status: "active", start_date: "2026-10-01", end_date: "2026-11-30" }],
    coveredUntil: "2026-10-20T18:30:00Z", // through 20 Oct IST only
  });
  assert.equal(statusOf(result, "2026-10-20"), "absent");
  for (const d of ["21", "22", "25"]) assert.equal(statusOf(result, `2026-10-${d}`), "unavailable");
  assert.equal(result.stats.unavailable, 5);
});

test("device downtime (a gap in tracking periods) is unavailable, not absent", () => {
  const result = octoberExample({
    terms: [{ status: "active", start_date: "2026-10-01", end_date: "2026-11-30" }],
    trackingPeriods: [
      { startedAt: "2026-09-01T00:00:00Z", endedAt: ist("2026-10-07", "12:00") },
      { startedAt: ist("2026-10-10", "09:00"), endedAt: null },
    ],
  });
  assert.equal(statusOf(result, "2026-10-06"), "absent");
  for (const d of ["07", "08", "09", "10"]) assert.equal(statusOf(result, `2026-10-${d}`), "unavailable", d);
  assert.equal(statusOf(result, "2026-10-11"), "absent");
});

test("no tracking at all yields no absences and no percentage", () => {
  const result = octoberExample({ coveredUntil: null, events: [] });
  assert.equal(result.stats.absent, 0);
  assert.equal(result.stats.percentage, null);
});

test("several check-ins on one day count as one present day", () => {
  const result = octoberExample({
    events: [
      { timestamp: ist("2026-10-01", "06:00"), type: "check_in" },
      { timestamp: ist("2026-10-01", "18:00"), type: "check_in" },
      { timestamp: ist("2026-10-01", "19:00"), type: "check_out" },
    ],
  });
  assert.equal(statusOf(result, "2026-10-01"), "present");
  assert.equal(result.days.find((d) => d.date === "2026-10-01").checkIns, 2);
  assert.equal(result.stats.present, 1);
});

test("a check-out alone is not a check-in; an untyped punch is", () => {
  const result = octoberExample({
    events: [
      { timestamp: ist("2026-10-03", "07:00"), type: "check_out" },
      { timestamp: ist("2026-10-05", "07:00"), type: "unknown" },
    ],
  });
  assert.equal(statusOf(result, "2026-10-03"), "absent");
  assert.equal(statusOf(result, "2026-10-05"), "present");
});

test("check-ins are bucketed by the gym's day, not UTC (00:30 IST belongs to that IST day)", () => {
  const result = octoberExample({ events: [{ timestamp: "2026-10-02T19:00:00Z", type: "check_in" }] }); // 3 Oct 00:30 IST
  assert.equal(statusOf(result, "2026-10-03"), "present");
  assert.equal(statusOf(result, "2026-10-02"), "absent");
});

test("a visit during an expired period is kept, flagged, and not counted", () => {
  const result = octoberExample({ events: [{ timestamp: ist("2026-10-17", "07:00"), type: "check_in" }] });
  const day = result.days.find((d) => d.date === "2026-10-17");
  assert.equal(day.status, "not_applicable");
  assert.equal(day.visitOutsideMembership, true);
  assert.equal(result.stats.present, 0);
});

test("frozen, cancelled and deleted terms are not eligible", () => {
  const terms = [
    { status: "frozen", start_date: "2026-10-01", end_date: "2026-10-31", frozen_at: "2026-10-10" },
    { status: "cancelled", start_date: "2026-11-01", end_date: "2026-11-30" },
    { status: "active", start_date: "2026-12-01", end_date: "2026-12-31", deleted_at: "2026-12-02T00:00:00Z" },
  ];
  assert.equal(isEligibleDay(terms, "2026-10-09"), true);
  assert.equal(isEligibleDay(terms, "2026-10-10"), false);
  assert.equal(isEligibleDay(terms, "2026-11-15"), false);
  assert.equal(isEligibleDay(terms, "2026-12-15"), false);
});

test("overlapping terms (two groups) still count each day once", () => {
  const result = octoberExample({
    terms: [
      { status: "active", start_date: "2026-10-01", end_date: "2026-10-31" },
      { status: "active", start_date: "2026-10-10", end_date: "2026-10-31" },
    ],
    events: [],
  });
  assert.equal(result.stats.absent, 25);
});

test("reliability boundary: the day must be covered to its end in the gym's timezone", () => {
  assert.equal(isReliablyTracked("2026-10-25", TZ, fullTracking, "2026-10-25T18:30:00Z"), true);
  assert.equal(isReliablyTracked("2026-10-25", TZ, fullTracking, "2026-10-25T18:29:59Z"), false);
  assert.equal(isReliablyTracked("2026-10-25", TZ, [{ startedAt: ist("2026-10-25", "00:01"), endedAt: null }], coveredThrough25), false);
});

test("month and custom ranges: navigation, reversed, malformed, capped", () => {
  assert.deepEqual(monthRange(2026, 2), { fromIso: "2026-02-01", toIso: "2026-02-28" });
  assert.deepEqual(monthRange(2028, 2), { fromIso: "2028-02-01", toIso: "2028-02-29" });
  assert.deepEqual(monthRange(2026, 12), { fromIso: "2026-12-01", toIso: "2026-12-31" });
  assert.deepEqual(resolveAttendanceRange("2026-10-20", "2026-10-05", "2026-10-26"), { fromIso: "2026-10-05", toIso: "2026-10-20" });
  assert.deepEqual(resolveAttendanceRange("garbage", "2026-10-05", "2026-10-26"), monthRange(2026, 10));
  assert.deepEqual(resolveAttendanceRange("2026-02-30", "2026-03-05", "2026-10-26"), monthRange(2026, 10));
  const capped = resolveAttendanceRange("2024-01-01", "2026-10-26", "2026-10-26");
  assert.equal(buildAttendance({ ...capped, todayIso: "2026-10-26", timeZone: TZ, terms: [], events: [], trackingPeriods: [], coveredUntil: null }).days.length, MAX_ATTENDANCE_RANGE_DAYS);
  const custom = octoberExample({ fromIso: "2026-10-03", toIso: "2026-10-05" });
  assert.deepEqual(custom.days.map((d) => d.date), ["2026-10-03", "2026-10-04", "2026-10-05"]);
  assert.deepEqual(custom.stats, { present: 1, absent: 2, unavailable: 0, percentage: 33.3 });
});

const baseState = (patch) => ({ ...parseSmartAccessState({ entitled: true, active: false, is_owner: true }), ...patch });
const req = (status, extra = {}) => ({ id: "r1", status, requestedAt: "2026-10-01T00:00:00Z", reviewedAt: null, rejectionReason: null, ownerNote: null, ...extra });
const integ = (configurationStatus, isEnabled = false) => ({
  id: "i1", name: "eSSL", configurationStatus, isEnabled, lastSuccessfulSyncAt: null, lastEventReceivedAt: null, activatedAt: null, lastSyncError: null,
});
const stepStatuses = (result) => result.steps.map((s) => s.status).join(",");

test("stepper follows real state, never claiming 'activated' early", () => {
  assert.equal(deriveActivation(baseState({ request: null })).outcome, "not_requested");
  assert.equal(stepStatuses(deriveActivation(baseState({ request: req("pending") }))), "complete,current,upcoming,upcoming,upcoming,upcoming");
  const rejected = deriveActivation(baseState({ request: req("rejected", { rejectionReason: "No device yet" }) }));
  assert.equal(rejected.outcome, "rejected");
  assert.equal(rejected.steps[1].note, "No device yet");
  assert.equal(deriveActivation(baseState({ request: req("cancelled") })).outcome, "cancelled");
  assert.equal(stepStatuses(deriveActivation(baseState({ request: req("approved") }))), "complete,complete,complete,current,upcoming,upcoming");
  assert.equal(deriveActivation(baseState({ request: req("approved"), integration: integ("failed") })).outcome, "configuration_failed");
  assert.equal(stepStatuses(deriveActivation(baseState({ request: req("approved"), integration: integ("connected", true) }))), "complete,complete,complete,complete,current,upcoming");
  assert.equal(deriveActivation(baseState({ request: req("approved"), integration: integ("verified", false) })).outcome, "in_progress");
  assert.equal(deriveActivation(baseState({ request: req("approved"), integration: integ("verified", true), entitled: false })).outcome, "needs_plan");
  assert.equal(deriveActivation(baseState({ request: req("approved"), integration: integ("suspended", false) })).outcome, "suspended");
  const active = deriveActivation(baseState({ request: req("approved"), integration: integ("verified", true) }));
  assert.equal(active.outcome, "active");
  assert.ok(active.steps.every((s) => s.status === "complete"));
});

test("a pending request warns when the package doesn't include Smart Access", () => {
  const result = deriveActivation(baseState({ request: req("pending"), entitled: false }));
  assert.match(result.steps[1].note, /package/);
});

test("state parsing degrades closed", () => {
  assert.deepEqual(parseSmartAccessState(null), UNAVAILABLE_SMART_ACCESS);
  const parsed = parseSmartAccessState({ entitled: "yes", active: 1, request: { status: "approved" } });
  assert.equal(parsed.entitled, false);
  assert.equal(parsed.active, false);
  assert.equal(parsed.request, null, "a request with no id is ignored");
});

test("device access follows the membership record", () => {
  const today = "2026-10-26";
  assert.equal(resolveDeviceAccess([{ status: "active", start_date: "2026-10-01", end_date: "2026-10-31" }], today), "allow");
  assert.equal(resolveDeviceAccess([{ status: "active", start_date: "2026-10-01", end_date: "2026-10-25" }], today), "block");
  assert.equal(resolveDeviceAccess([{ status: "frozen", start_date: "2026-10-01", end_date: "2026-10-31" }], today), "block");
  assert.equal(resolveDeviceAccess([{ status: "active", start_date: "2026-10-27", end_date: "2026-11-30" }], today), "block");
  assert.equal(resolveDeviceAccess([{ status: "active", start_date: "2026-10-01", end_date: "2026-10-31", deleted_at: "x" }], today), "block");
  assert.equal(resolveDeviceAccess([], today), "block");
});

test("sync plan only instructs mapped members, and never deletes", () => {
  const plan = buildSyncPlan(
    [
      { memberId: "m1", enrollmentId: "1", terms: [{ status: "active", start_date: "2026-10-01", end_date: "2026-10-31" }] },
      { memberId: "m2", enrollmentId: "2", terms: [] },
      { memberId: "m3", enrollmentId: null, terms: [{ status: "active", start_date: "2026-10-01", end_date: "2026-10-31" }] },
    ],
    "2026-10-26",
  );
  assert.deepEqual([plan.members, plan.unmapped, plan.allow, plan.block], [3, 1, 1, 1]);
  assert.ok(plan.entries.every((e) => e.access === "allow" || e.access === "block"));
});

await testAsync("the eSSL adapter refuses live device commands", async () => {
  const adapter = getProviderAdapter("essl");
  assert.equal(adapter.capabilities.liveAccessSync, false);
  await assert.rejects(adapter.applyAccess([]), ProviderCapabilityUnavailableError);
  assert.equal(getProviderAdapter("zkteco"), null);
});

test("enrollment IDs: blank is no mapping, junk is refused, leading zeros kept", () => {
  assert.deepEqual(normalizeEnrollmentId("  "), { ok: true, value: null });
  assert.deepEqual(normalizeEnrollmentId(null), { ok: true, value: null });
  assert.deepEqual(normalizeEnrollmentId(" 0042 "), { ok: true, value: "0042" });
  assert.equal(normalizeEnrollmentId("-1").ok, false);
  assert.equal(normalizeEnrollmentId("12 34").ok, false);
  assert.equal(normalizeEnrollmentId("x".repeat(33)).ok, false);
  assert.equal(normalizeEnrollmentId(42).ok, false);
  assert.match(enrollmentConflictMessage({ code: "23505", message: 'duplicate key "member_biometric_enrollments_enrollment_key"' }), /another member/);
  assert.equal(enrollmentConflictMessage({ code: "23505", message: "members_org_phone_uq" }), null);
});

test("connector payload: shape-checked, capped, offset required for covered_until", () => {
  assert.equal(parseIngestPayload([]).ok, false);
  assert.equal(parseIngestPayload({ events: "x" }).ok, false);
  assert.equal(parseIngestPayload({ events: new Array(1001).fill({}) }).ok, false);
  assert.equal(parseIngestPayload({ events: [], covered_until: "yesterday" }).ok, false);
  const ok = parseIngestPayload({ events: [{ enrollment_id: "1", timestamp: "2026-10-01T03:30:00Z", organization_id: "evil" }], covered_until: "2026-10-01T04:00:00Z" });
  assert.equal(ok.ok, true);
  assert.equal("organization_id" in ok.payload.events[0], false, "an organization id in the payload is dropped, never trusted");
});

// ── Staff attendance calendar (same rules as members, a different span of expected days) ──
const staffMonth = (extra = {}) =>
  buildStaffAttendance({
    fromIso: "2026-10-01",
    toIso: "2026-10-26",
    todayIso: "2026-10-26",
    timeZone: TZ,
    createdAt: "2026-10-01T05:00:00Z",
    disabled: false,
    lastPunchAt: null,
    events: [
      { timestamp: ist("2026-10-03", "09:10"), type: "check_in" },
      { timestamp: ist("2026-10-05", "09:00"), type: "check_in" },
      { timestamp: ist("2026-10-05", "18:00"), type: "check_out" },
    ],
    trackingPeriods: fullTracking,
    coveredUntil: coveredThrough25,
    ...extra,
  });

test("staff calendar: a punch is present, a finished day without one is no punch (absent), today is never absent", () => {
  const r = staffMonth();
  assert.equal(statusOf(r, "2026-10-03"), "present");
  assert.equal(statusOf(r, "2026-10-04"), "absent");
  assert.equal(statusOf(r, "2026-10-26"), "today");
  assert.equal(r.days.find((d) => d.date === "2026-10-03").checkIns, 1);
});

test("staff calendar: a check-out alone does not make a day present, a second punch is counted", () => {
  const checkOutOnly = staffMonth({ events: [{ timestamp: ist("2026-10-07", "18:00"), type: "check_out" }] });
  assert.equal(statusOf(checkOutOnly, "2026-10-07"), "absent");
  const r = staffMonth({
    events: [
      { timestamp: ist("2026-10-05", "09:00"), type: "check_in" },
      { timestamp: ist("2026-10-05", "13:00"), type: "check_in" },
    ],
  });
  assert.equal(r.days.find((d) => d.date === "2026-10-05").checkIns, 2);
});

test("staff calendar: days before the person was added are outside the span, not no-punch", () => {
  const r = staffMonth({ createdAt: "2026-10-05T05:00:00Z" });
  assert.equal(statusOf(r, "2026-10-03"), "not_applicable");
  assert.equal(statusOf(r, "2026-10-05"), "present");
  assert.equal(statusOf(r, "2026-10-06"), "absent");
});

test("staff calendar: added late in the evening UTC but already the next day in India starts on the IST day", () => {
  // 2026-10-04 20:00Z is 2026-10-05 01:30 IST.
  const r = staffMonth({ createdAt: "2026-10-04T20:00:00Z", events: [] });
  assert.equal(statusOf(r, "2026-10-04"), "not_applicable");
  assert.equal(statusOf(r, "2026-10-05"), "absent");
});

test("staff calendar: a disabled person's span ends on the last day they used the door", () => {
  const r = staffMonth({ disabled: true, lastPunchAt: ist("2026-10-08", "09:00"), events: [{ timestamp: ist("2026-10-08", "09:00"), type: "check_in" }] });
  assert.equal(statusOf(r, "2026-10-08"), "present");
  assert.equal(statusOf(r, "2026-10-09"), "not_applicable");
  assert.equal(statusOf(r, "2026-10-07"), "absent");
});

test("staff calendar: a disabled person who never used the door has no expected days", () => {
  const r = staffMonth({ disabled: true, lastPunchAt: null, events: [] });
  assert.ok(r.days.every((d) => d.status === "not_applicable" || d.status === "future"));
  assert.equal(r.stats.present + r.stats.absent, 0);
});

test("staff calendar: a punch near midnight lands on the gym's own day, not the UTC day", () => {
  // 00:30 IST on the 6th is 19:00Z on the 5th.
  const r = staffMonth({ events: [{ timestamp: ist("2026-10-06", "00:30"), type: "check_in" }] });
  assert.equal(statusOf(r, "2026-10-06"), "present");
  assert.equal(statusOf(r, "2026-10-05"), "absent");
});

test("staff calendar: days tracking can't vouch for are unavailable, never no-punch", () => {
  const r = staffMonth({ coveredUntil: null });
  assert.equal(statusOf(r, "2026-10-04"), "unavailable");
  assert.equal(r.stats.absent, 0);
});

test("staff calendar: expected span is open-ended while active", () => {
  const terms = staffExpectedTerms({ createdAt: "2026-10-01T05:00:00Z", disabled: false, lastPunchAt: null, timeZone: TZ });
  assert.equal(terms.length, 1);
  assert.equal(terms[0].start_date, "2026-10-01");
  assert.equal(terms[0].end_date, "9999-12-31");
});

console.log(`\n${checks} checks passed`);
