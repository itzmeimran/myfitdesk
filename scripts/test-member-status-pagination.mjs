import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import {
  deriveMembershipStatus,
  deriveMemberStatus,
  deriveBulkReminderCategory,
  todayIsoDate,
} from "@/core/membership/status";
import { tallyMembership } from "@/features/dashboard/queries";
import { getUserPreferences } from "@/features/preferences/queries";
import {
  DEFAULT_MEMBERS_PAGE_SIZE,
  MEMBERS_PAGE_SIZES,
  resolveMembersPageSize,
} from "@/features/preferences/member-page-size";

const today = "2026-10-02";
const term = {
  member_id: "member-1", group_id: "gym", status: "active",
  start_date: "2026-09-02", end_date: today,
};
assert.equal(deriveMembershipStatus(term, "2026-10-01"), "Expiring");
assert.equal(deriveMemberStatus([term], today), "Expired");
assert.equal(deriveMemberStatus([term], "2026-10-03"), "Expired");
assert.equal(deriveMemberStatus([{ ...term, end_date: "2026-09-01" }], today), "Expired");
assert.equal(deriveMembershipStatus({ ...term, status: "frozen" }, today), "Frozen");
assert.equal(deriveMembershipStatus({ ...term, status: "cancelled" }, today), "No plan");
assert.equal(deriveMembershipStatus({ ...term, start_date: "2026-10-03", end_date: "2026-11-03" }, today), "No plan");

const renewed = [term, { ...term, start_date: "2026-10-03", end_date: "2026-11-02" }];
assert.equal(deriveMemberStatus(renewed, today), "Active", "paid continuation prevents an expired badge");
assert.equal(deriveMemberStatus([term, { ...renewed[1], start_date: "2026-10-04" }], today), "Expired", "a gap cannot hide expiry");
assert.equal(deriveMemberStatus([term, { ...renewed[1], group_id: "zumba" }], today), "Expired", "another group cannot renew this term");
assert.deepEqual(tallyMembership([term], today), { activeMembers: 0, expiringMembers: 0, expiredMembers: 1 });
assert.deepEqual(tallyMembership(renewed, today), { activeMembers: 1, expiringMembers: 0, expiredMembers: 0 });

assert.equal(todayIsoDate(new Date("2026-10-01T18:29:59Z")), "2026-10-01");
assert.equal(todayIsoDate(new Date("2026-10-01T18:30:00Z")), today);
assert.equal(deriveMemberStatus([term], todayIsoDate(new Date("2026-10-01T18:30:00Z"))), "Expired");
assert.equal(deriveBulkReminderCategory(term, today, 7), "expired");
assert.equal(deriveBulkReminderCategory(term, "2026-10-03", 7), "due", "grace reminder policy remains available");
assert.equal(deriveBulkReminderCategory(term, "2026-10-10", 7), "expired");

assert.equal(DEFAULT_MEMBERS_PAGE_SIZE, 50);
assert.equal(resolveMembersPageSize(undefined, undefined), 50);
assert.equal(resolveMembersPageSize(undefined, 100), 100);
assert.equal(resolveMembersPageSize("50", 100), 50);
for (const value of ["0", "101", "-1", "NaN", "30.5", "", undefined]) {
  assert.equal(resolveMembersPageSize(value, 100), 100, `invalid URL size ${value} falls back to preference`);
}
for (const size of MEMBERS_PAGE_SIZES) assert.equal(resolveMembersPageSize(String(size), 30), size);

const clientFor = (data) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error: null }) }) }) }) });
assert.equal((await getUserPreferences(clientFor(null), "user-1")).membersPageSize, 50);
assert.equal((await getUserPreferences(clientFor({}), "user-1")).membersPageSize, 50, "unmigrated rows keep default");
assert.equal((await getUserPreferences(clientFor({ members_page_size: 100 }), "user-1")).membersPageSize, 100);

// Execute the migration with the actual preference policies, including isolation.
const db = new PGlite();
try {
  await db.exec(`
    create role authenticated;
    create schema auth;
    create schema app;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql as $$
      select nullif(current_setting('test.user_id', true), '')::uuid $$;
    create function app.set_updated_at() returns trigger language plpgsql as $$
      begin new.updated_at = now(); return new; end $$;
  `);
  await db.exec(readFileSync(new URL("../supabase/migrations/0057_user_preferences.sql", import.meta.url), "utf8"));
  const user = "00000000-0000-0000-0000-000000000001";
  const other = "00000000-0000-0000-0000-000000000002";
  await db.query("insert into auth.users values ($1), ($2)", [user, other]);
  await db.query("insert into user_preferences(user_id) values ($1)", [user]);
  await db.exec(readFileSync(new URL("../supabase/migrations/0100_members_page_size_preference.sql", import.meta.url), "utf8"));
  assert.equal((await db.query("select members_page_size from user_preferences")).rows[0].members_page_size, 30);
  // 0102 moves the default to 50 and carries rows still on the old default.
  await db.query("insert into auth.users values ($1)", ["00000000-0000-0000-0000-000000000003"]);
  await db.query("insert into user_preferences(user_id, members_page_size) values ($1, 25)", ["00000000-0000-0000-0000-000000000003"]);
  await db.exec(readFileSync(new URL("../supabase/migrations/0102_members_page_size_default_50.sql", import.meta.url), "utf8"));
  assert.equal((await db.query("select members_page_size from user_preferences where user_id = $1", [user])).rows[0].members_page_size, 50, "old default carried to 50");
  assert.equal((await db.query("select members_page_size from user_preferences where user_id = '00000000-0000-0000-0000-000000000003'")).rows[0].members_page_size, 25, "explicit choice kept");
  await db.query("delete from user_preferences where user_id = '00000000-0000-0000-0000-000000000003'");
  await db.exec(`grant usage on schema auth to authenticated; grant select, insert, update on user_preferences to authenticated;`);
  await db.query("select set_config('test.user_id', $1, false)", [user]);
  await db.exec("set role authenticated");
  await db.query("update user_preferences set members_page_size = 100 where user_id = $1", [user]);
  assert.equal((await db.query("select members_page_size from user_preferences")).rows[0].members_page_size, 100);
  await assert.rejects(db.query("update user_preferences set members_page_size = 101"), /check constraint/);
  await db.query("select set_config('test.user_id', $1, false)", [other]);
  assert.equal((await db.query("select * from user_preferences")).rows.length, 0);
  assert.equal((await db.query("update user_preferences set members_page_size = 50 where user_id = $1 returning *", [user])).rows.length, 0);
  await db.query("insert into user_preferences(user_id) values ($1)", [other]);
  assert.equal((await db.query("select members_page_size from user_preferences")).rows[0].members_page_size, 50);
} finally {
  await db.close();
}
console.log("Member expiry, IST boundary, renewal coverage, page sizes, preference defaults and database isolation passed.");
