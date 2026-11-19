import assert from "node:assert/strict";
import { resolveAttendanceDate } from "../src/features/dashboard/today-attendance.ts";
// Query calls below use an in-memory client, never a remote database.
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://example.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "test-publishable-key";
process.env.SUPABASE_SECRET_KEY ??= "test-secret-key";
const { getTodayAttendanceSummary } = await import("../src/features/dashboard/queries.ts");

const today = "2026-11-15";
assert.equal(resolveAttendanceDate("2026-11-14", today), "2026-11-14");
for (const date of [undefined, ["2026-11-14"], "2026-02-30", "2026-13-01", "invalid", "2026-11-16"]) {
  assert.equal(resolveAttendanceDate(date, today), today);
}
assert.equal(resolveAttendanceDate("2024-02-29", today), "2024-02-29");

const event = { organization_id: "gym", recorded_branch_id: "branch", member_id: "a", event_type: "check_in" };
const tables = {
  biometric_devices: [],
  members: [{ id: "a", organization_id: "gym", first_name: "Historical", last_name: "Member" }],
  member_attendance_events: [
    { ...event, event_timestamp: "2026-11-13T18:29:59.000Z" },
    { ...event, event_timestamp: "2026-11-13T18:30:00.000Z" },
    { ...event, event_timestamp: "2026-11-14T10:00:00.000Z" },
    { ...event, member_id: "next-day", event_timestamp: "2026-11-14T18:30:00.000Z" },
    { ...event, organization_id: "other", member_id: "other-gym", event_timestamp: "2026-11-14T10:00:00.000Z" },
    { ...event, recorded_branch_id: "other", member_id: "other-branch", event_timestamp: "2026-11-14T10:00:00.000Z" },
    { ...event, event_type: "check_out", member_id: "exit", event_timestamp: "2026-11-14T10:00:00.000Z" },
  ],
};
const client = { from(table) {
  let rows = tables[table] ?? [];
  let single = false;
  const query = {
    select() { return query; },
    eq(k, v) { rows = rows.filter(r => r[k] === v); return query; },
    in(k, values) { rows = rows.filter(r => values.includes(r[k])); return query; },
    gte(k, v) { rows = rows.filter(r => r[k] >= v); return query; },
    lt(k, v) { rows = rows.filter(r => r[k] < v); return query; },
    order(k) { rows.sort((a, b) => a[k].localeCompare(b[k])); return query; },
    range(a, b) { rows = rows.slice(a, b + 1); return query; },
    limit(n) { rows = rows.slice(0, n); return query; },
    maybeSingle() { single = true; return query; },
    then(resolve) { return Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null }).then(resolve); },
  };
  return query;
} };
const result = await getTodayAttendanceSummary(client, "gym", "branch", "Asia/Kolkata", "2026-11-14");
assert.equal(result.uniqueMembers, 1, "Only this gym/branch's arrivals in the chosen IST day count");
assert.equal(result.arrivals[0].firstAt, "2026-11-13T18:30:00.000Z", "IST midnight is inclusive");
assert.equal(result.arrivals[0].name, "Historical Member");
assert.equal(result.hourly[0].count, 1, "Midnight arrival belongs in the first hourly bucket");
assert.equal((await getTodayAttendanceSummary(client, "gym", "branch", "Asia/Kolkata", "2026-11-12")).uniqueMembers, 0);
assert.equal(await getTodayAttendanceSummary(client, "gym", "branch", "Asia/Kolkata"), null, "Overview still hides the card without an active device");
console.log("Attendance history checks passed: dates, IST boundaries, isolation, deduplication and inactive devices");
