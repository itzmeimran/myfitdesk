import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { getOverviewMembershipSnapshot } from "../src/features/dashboard/queries.ts";

const terms = [
  { branch_id: "a", member_id: "m1", group_id: "g1", start_date: "2026-11-01", end_date: "2026-12-01", status: "active" },
  { branch_id: "a", member_id: "m2", group_id: "g1", start_date: "2026-10-01", end_date: "2026-11-20", status: "expired" },
  { branch_id: "b", member_id: "m3", group_id: "g2", start_date: "2026-11-01", end_date: "2026-12-15", status: "active" },
];

const calls = [];
function query(table) {
  calls.push(table);
  const builder = {
    select() { return builder; },
    eq() { return builder; },
    in() { return builder; },
    is() { return builder; },
    range() {
      return Promise.resolve(table === "member_subscriptions"
        ? { data: terms, error: null }
        : { data: null, error: null, count: 2 });
    },
    then(resolve, reject) {
      return Promise.resolve(table === "members"
        ? { data: null, error: null, count: 2 }
        : { data: terms, error: null }).then(resolve, reject);
    },
  };
  return builder;
}

const result = await getOverviewMembershipSnapshot(
  { from: query },
  "org",
  "a",
  "Asia/Kolkata",
  [
    { id: "a", name: "Main", timezone: "Asia/Kolkata" },
    { id: "b", name: "Second", timezone: "Asia/Kolkata" },
  ],
);

assert.deepEqual(result.stats, {
  totalMembers: 2,
  activeMembers: 1,
  expiringIn7Days: 1,
  expiredCount: 1,
});
assert.deepEqual(result.branchStrip, [
  { id: "a", name: "Main", active: 1, expiring: 1 },
  { id: "b", name: "Second", active: 1, expiring: 0 },
]);
assert.deepEqual(result.lapsed, { total: 1, last30Days: 1 });
assert.equal(calls.filter((table) => table === "member_subscriptions").length, 1);

const paymentSheet = await readFile(new URL("../src/features/payments/components/AddPaymentGlobalSheet.tsx", import.meta.url), "utf8");
assert.match(paymentSheet, /dynamic\([\s\S]*import\("\.\/RecordPaymentForm"\)/);
assert.match(paymentSheet, /dynamic\([\s\S]*import\("@\/features\/members\/components\/AddMemberForm"\)/);
assert.doesNotMatch(paymentSheet, /import \{ RecordPaymentForm \} from/);
assert.doesNotMatch(paymentSheet, /import \{ AddMemberForm \} from/);

console.log("overview first-load checks: 9/9 PASS");
