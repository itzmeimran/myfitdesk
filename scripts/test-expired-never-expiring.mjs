// An expired member must never be labelled "Expiring" — on any surface that
// shares the status resolver. Pure logic, no database.
import assert from "node:assert/strict";
import {
  deriveMemberStatus,
  deriveMembershipStatus,
  resolveBulkReminderTarget,
} from "@/core/membership/status";
import { summarizeLapsed, tallyMembership } from "@/features/dashboard/queries";

const today = "2026-10-04";
const term = (start, end, over = {}) => ({
  member_id: "m1", group_id: "gym", status: "active", start_date: start, end_date: end, ...over,
});

// --- the resolver --------------------------------------------------------
// A grace period must never relabel an ended membership as Expiring (the
// Android copy did exactly this for every gym with grace_period_days > 0).
for (const end of ["2026-10-04", "2026-10-03", "2026-10-02", "2026-09-30", "2026-09-01"]) {
  assert.equal(deriveMembershipStatus(term("2026-09-01", end), today), "Expired", `ended ${end}`);
  assert.equal(deriveMemberStatus([term("2026-08-01", end)], today), "Expired", `member ended ${end}`);
}
assert.equal(deriveMembershipStatus(term("2026-09-01", "2026-10-05"), today), "Expiring");
assert.equal(deriveMembershipStatus(term("2026-09-01", "2026-10-11"), today), "Expiring");
assert.equal(deriveMembershipStatus(term("2026-09-01", "2026-10-12"), today), "Active");

// --- the Overview tile and the Lapsed card must agree ---------------------
const scenarios = {
  "ended today": [term("2026-09-05", "2026-10-04")],
  "ended yesterday": [term("2026-09-05", "2026-10-03")],
  "ended 3 days ago": [term("2026-09-05", "2026-10-01")],
  "renewed": [term("2026-09-05", "2026-10-04"), term("2026-10-05", "2026-11-03")],
  "other group live": [term("2026-09-05", "2026-10-01"), term("2026-09-20", "2026-10-30", { group_id: "zumba" })],
  "frozen": [term("2026-09-05", "2026-10-01", { status: "frozen" })],
  "ended 45 days ago": [term("2026-07-01", "2026-08-20")],
};
for (const [name, terms] of Object.entries(scenarios)) {
  const tally = tallyMembership(terms, today);
  const lapsed = summarizeLapsed(terms, today);
  assert.equal(lapsed.total, tally.expiredMembers, `Lapsed card total matches Expired tile: ${name}`);
}
// The case that used to disagree: a term ending today is Expired in the tile
// and was invisible to the card.
assert.deepEqual(summarizeLapsed(scenarios["ended today"], today), { total: 1, last30Days: 1 });
assert.deepEqual(summarizeLapsed(scenarios["ended 45 days ago"], today), { total: 1, last30Days: 0 });
assert.deepEqual(summarizeLapsed(scenarios.renewed, today), { total: 0, last30Days: 0 });
assert.deepEqual(summarizeLapsed(scenarios.frozen, today), { total: 0, last30Days: 0 });

// --- bulk reminders --------------------------------------------------------
// Expired, no renewal: expired bucket (or "due" while inside the grace period).
assert.equal(resolveBulkReminderTarget(scenarios["ended yesterday"], today, 0)?.category, "expired");
assert.equal(resolveBulkReminderTarget(scenarios["ended yesterday"], today, 3)?.category, "due");
assert.equal(resolveBulkReminderTarget(scenarios["ended today"], today, 3)?.category, "expired");
// Renewed and fine: nobody to message.
assert.equal(resolveBulkReminderTarget(scenarios.renewed, today, 0), null);
// Renewed, but the continuation itself ends soon: that member is Expiring, not
// Expired, and the date in the message is the continuation's end.
const renewedSoon = [term("2026-09-05", "2026-10-04"), term("2026-10-05", "2026-10-07")];
assert.equal(deriveMemberStatus(renewedSoon, today), "Expiring");
const target = resolveBulkReminderTarget(renewedSoon, today, 0);
assert.equal(target?.category, "expiring_soon");
assert.equal(target?.term.end_date, "2026-10-07");

console.log("expired-never-expiring: PASS");
