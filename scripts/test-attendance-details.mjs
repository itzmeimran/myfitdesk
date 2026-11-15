import assert from "node:assert/strict";
import { getAttendanceMemberDetails } from "../src/features/dashboard/attendance-details.ts";

const today = "2026-11-14";
const member = { id: "a", organization_id: "gym", member_code: "GS0001", status: "active", deleted_at: null };
const term = { id: "current", member_id: "a", organization_id: "gym", branch_id: "branch", group_id: "group", plan_name_snapshot: "Monthly", status: "active", start_date: "2026-11-01", end_date: "2026-11-30", deleted_at: null };
function client(tables, failure = null) {
  return { from(table) {
    let rows = tables[table] ?? [];
    const query = {
      select() { return query; },
      eq(column, value) { rows = rows.filter((row) => row[column] === value); return query; },
      in(column, values) { rows = rows.filter((row) => values.includes(row[column])); return query; },
      is(column, value) { rows = rows.filter((row) => row[column] === value); return query; },
      order() { return query; },
      range(from, to) { rows = rows.slice(from, to + 1); return query; },
      then(resolve) { return Promise.resolve({ data: rows, error: failure }).then(resolve); },
    };
    return query;
  } };
}
const tables = { members: [member, { ...member, id: "foreign", organization_id: "other" }], member_subscriptions: [
  term,
  { ...term, id: "future", plan_name_snapshot: "Renewed", start_date: "2026-12-01", end_date: "2026-12-31" },
  { ...term, id: "foreign", branch_id: "other", end_date: "2027-12-31" },
  { ...term, id: "deleted", deleted_at: "2026-11-01", end_date: "2028-12-31" },
] };
const rows = await getAttendanceMemberDetails(client(tables), "gym", "branch", ["a", "foreign"], today);
assert.equal(rows.length, 1, "other tenants must be excluded");
assert.equal(rows[0].planName, "Monthly", "a future renewal must not replace today's plan");
assert.equal(rows[0].endsOn, "2026-12-31", "expiry includes contiguous renewal coverage, excluding other branches and deleted terms");
assert.equal(rows[0].status, "Active");
const archived = await getAttendanceMemberDetails(client({ ...tables, members: [{ ...member, deleted_at: today }] }), "gym", "branch", ["a"], today);
assert.equal(archived[0].status, "Archived");
assert.deepEqual(await getAttendanceMemberDetails(client(tables), "gym", "branch", [], today), []);
await assert.rejects(getAttendanceMemberDetails(client(tables, { message: "Denied" }), "gym", "branch", ["a"], today), /Denied/);
console.log("7 attendance membership checks passed");
