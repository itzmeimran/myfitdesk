import assert from "node:assert/strict";
import { buildTodayAttendance } from "../src/features/dashboard/today-attendance.ts";

const summary = buildTodayAttendance([
  { memberId: "a", timestamp: "2026-11-14T02:20:00.000Z" },
  { memberId: "a", timestamp: "2026-11-14T03:10:00.000Z" },
  { memberId: "b", timestamp: "2026-11-14T04:45:00.000Z" },
], [
  { id: "a", name: "First Member" },
  { id: "b", name: "Second Member" },
], "Asia/Kolkata");

assert.equal(summary.uniqueMembers, 2, "repeat scans must not inflate the unique-member count");
assert.equal(summary.hourly[7].count, 1, "the first member belongs only to their first-arrival hour");
assert.equal(summary.hourly[8].count, 0, "the same member's second scan is ignored");
assert.equal(summary.hourly[10].count, 1, "another member is counted in their first-arrival hour");
assert.equal(summary.hourly[7].label, "7 AM", "hour labels use the branch wall-clock hour");
assert.deepEqual(summary.arrivals.map((arrival) => arrival.memberId), ["b", "a"]);

console.log("6 today-attendance checks passed");
