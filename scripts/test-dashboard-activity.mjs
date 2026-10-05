import assert from "node:assert/strict";
import { mergeRelatedActivity, activitySources } from "../src/features/notifications/grouping.ts";
import { buildOverviewActivity } from "../src/features/dashboard/activity.ts";
import { buildActivityPage } from "../src/features/notifications/build-activity-page.ts";
import { formatDisplayName } from "../src/core/ui/display-name.ts";
import { todayIsoInTimeZone } from "../src/core/membership/status.ts";

const day = todayIsoInTimeZone("Asia/Kolkata");
const instant = Date.parse(`${day}T06:00:00Z`);
const event = (id, type, entity_type, entity_id, offset, overrides = {}) => ({
  id, type, entity_type, entity_id, organization_id: "gym", branch_id: "branch",
  created_by: "owner", created_at: new Date(instant + offset).toISOString(),
  title: { member_added: "New member added", plan_changed: "Membership sold", payment_received: "Payment recorded" }[type],
  description: "historical description", readAt: null, ...overrides,
});
const member = event("member-event", "member_added", "member", "member", 0);
const plan = event("plan-event", "plan_changed", "member_subscription", "subscription", 1000);
const payment = event("payment-event", "payment_received", "payment", "payment", 2000);
const paymentMap = new Map([["payment", "subscription"]]);
const memberMap = new Map([["subscription", "member"]]);
const group = (rows) => mergeRelatedActivity(rows, paymentMap, memberMap);
const sourceIds = (entries) => entries.flatMap(activitySources).map((r) => r.id).sort();

assert.equal(group([payment, plan, member]).length, 1);
assert.deepEqual(sourceIds(group([payment, plan, member])), [member.id, payment.id, plan.id].sort());
assert.equal(group([plan, member])[0].kind, "membership");
assert.equal(group([member])[0].kind, "single");
assert.equal(group([{ ...plan, created_at: payment.created_at }, payment])[0].kind, "merged", "confirmation order must not prevent grouping");
assert.equal(group([payment, { ...plan, title: "Membership renewed" }, member]).length, 2, "renewal must not consume enrollment");
assert.equal(group([payment, plan, { ...member, entity_id: "other-member" }]).length, 2);
assert.equal(group([payment, plan, { ...member, created_by: "colleague" }]).length, 2);
assert.equal(group([payment, plan, { ...member, branch_id: "other-branch" }]).length, 2);
assert.equal(group([payment, plan, { ...member, organization_id: "other-gym" }]).length, 2);
assert.equal(group([payment, plan, { ...member, created_at: new Date(instant - 6 * 60_000).toISOString() }]).length, 2);
assert.equal(group([payment, plan, { ...member, created_at: payment.created_at }]).length, 2, "enrollment must precede sale");
assert.equal(group([payment, plan, { ...member, entity_id: null }]).length, 2);
const laterPayment = { ...payment, id: "balance-event", created_at: new Date(instant + 24 * 60 * 60_000).toISOString() };
assert.equal(group([laterPayment, plan, member]).length, 2, "later balance must stay separate");
const secondPlan = { ...plan, id: "second-plan-event", entity_id: "second-subscription" };
assert.equal(mergeRelatedActivity([secondPlan, plan, member], paymentMap, new Map([...memberMap, ["second-subscription", "member"]])).length, 3, "ambiguous enrollment must remain separate");
const secondPayment = { ...payment, id: "second-payment-event", entity_id: "second-payment" };
const ambiguous = mergeRelatedActivity([secondPayment, payment, plan, member], new Map([...paymentMap, ["second-payment", "subscription"]]), memberMap);
assert.equal(ambiguous.length, 3, "multiple nearby payments must not be assigned arbitrarily");
assert.deepEqual(sourceIds(ambiguous), [secondPayment.id, payment.id, plan.id, member.id].sort());

const baseTables = {
  member_subscriptions: [{ id: "subscription", member_id: "member", organization_id: "gym", plan_name_snapshot: "1 Month", agreed_price_minor: 99900, currency: "INR" }],
  payments: [{ id: "payment", member_id: "member", organization_id: "gym", subscription_id: "subscription", renewal_plan_name: null, amount_minor: 99900, currency: "INR", method: "cash", status: "succeeded" }],
  members: [{ id: "member", organization_id: "gym", first_name: "jennifer", last_name: "lopez" }],
  notifications: [payment, plan, member].map((row) => ({ ...row, notification_reads: [] })),
};
function client(tables = baseTables) {
  const queries = [];
  return {
    queries,
    from(table) {
      let records = tables[table] ?? [];
      const query = {
        select() { return query; },
        eq(column, value) {
          queries.push({ table, column, value });
          if (!column.includes(".")) records = records.filter((row) => row[column] === value);
          return query;
        },
        in(column, ids) { records = records.filter((row) => ids.includes(row[column])); return query; },
        order() { return query; },
        or() { return query; },
        limit(count) { records = records.slice(0, count); return query; },
        then(resolve, reject) { return Promise.resolve({ data: records, error: null }).then(resolve, reject); },
      };
      return query;
    },
  };
}
const overview = (db, rows = [payment, plan, member], viewer = { role: "owner", userId: "owner" }) =>
  buildOverviewActivity(db, "gym", viewer, "branch", rows, 5, "Asia/Kolkata");
const db = client();
const [item] = await overview(db);
assert.equal(item.title, "New membership");
assert.equal(item.subtitle, "Jennifer Lopez · 1 Month");
assert.equal(item.secondaryLabel, "₹999 · Payment recorded");
assert.equal(item.href, "/dashboard/members/member?branch=branch&openPayment=payment");
assert.equal(item.unread, true);
assert.deepEqual(item.ids.sort(), [member.id, payment.id, plan.id].sort());
assert.ok(db.queries.filter((q) => q.column === "organization_id").every((q) => q.value === "gym"));
const history = await buildActivityPage(client(), "gym", { role: "owner", userId: "owner" }, "branch", "Asia/Kolkata", null);
assert.equal(history.items.length, 1);
assert.equal(history.items[0].subtitle, item.subtitle);
assert.equal(history.items[0].secondaryLabel, item.secondaryLabel);
assert.deepEqual(history.items[0].ids.sort(), item.ids);
assert.equal(history.nextCursor, null);
const [read] = await overview(client(), [payment, plan, member].map((r) => ({ ...r, readAt: payment.created_at })));
assert.equal(read.unread, false);
const [partlyRead] = await overview(client(), [{ ...payment, readAt: payment.created_at }, { ...plan, readAt: payment.created_at }, member]);
assert.equal(partlyRead.unread, true, "enrollment read state must contribute to the group");
const [pending] = await overview(client({ ...baseTables, payments: [{ ...baseTables.payments[0], status: "pending_confirmation" }] }));
assert.equal(pending.secondaryLabel, "₹999 · Awaiting confirmation");
const [fractional] = await overview(client({ ...baseTables, payments: [{ ...baseTables.payments[0], amount_minor: 249950 }] }));
assert.equal(fractional.secondaryLabel, "₹2,499.50 · Payment recorded");
const [trainer] = await overview(client(), undefined, { role: "trainer", userId: "trainer" });
assert.equal(trainer.title, "New membership");
assert.equal(trainer.secondaryLabel, "₹999", "hidden payments must not contribute status");
assert.equal(trainer.href, "/dashboard/members/member?branch=branch");
const [staff] = await overview(client(), undefined, { role: "staff", userId: "colleague" });
assert.equal(staff.secondaryLabel, "₹999");
const [fallback] = await overview(client({ ...baseTables, members: [], payments: [], member_subscriptions: [] }), [plan]);
assert.equal(fallback.subtitle, plan.description);
assert.equal(fallback.href, null);
const yesterday = { ...member, created_at: new Date(instant - 24 * 60 * 60_000).toISOString() };
assert.deepEqual(await overview(client(), [yesterday]), []);
assert.equal(formatDisplayName(" tom   cruise "), "Tom Cruise");
assert.equal(formatDisplayName("JENNIFER LOPEZ"), "Jennifer Lopez");
assert.equal(formatDisplayName("Anne-Marie McDonald O'CONNOR"), "Anne-Marie McDonald O'Connor");
assert.equal(baseTables.members[0].first_name, "jennifer", "formatting must not mutate data");
console.log("Dashboard activity: grouping, source IDs, role visibility, history, navigation, read state, currency and names passed.");
