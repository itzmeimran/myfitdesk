import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import React from "react";
import jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { buildMemberFollowUps } from "../src/features/follow-up/queue.ts";

function renewal(memberId, subscriptionId, endDate, minor, currency = "INR") {
  return {
    memberId, subscriptionId, endDate, name: memberId,
    renewalEstimate: minor ? { minor, currency } : undefined,
  };
}

function due(memberId, subscriptionId, startDate, dueMinor, currency = "INR") {
  return { memberId, subscriptionId, startDate, dueMinor, currency, memberName: memberId };
}

const today = "2026-11-26";
const renewals = [
  renewal("both", "next", "2026-11-30", 90000),
  renewal("both", "first", "2026-11-25", 60000),
  renewal("no-estimate", "free", "2026-11-26", 0),
  renewal("foreign", "usd", "2026-11-28", 5000, "USD"),
];
const dues = [
  due("both", "first", "2026-11-22", 20000),
  due("both", "first", "2026-11-22", 20000),
  due("both", "second", "2026-11-26", 10000),
  due("due-only", "third", "2026-11-21", 500, "USD"),
  due("future", "booked", "2026-11-27", 45000),
  due("paid", "settled", "2026-11-21", 0),
];

const owner = buildMemberFollowUps(renewals, dues, today, true);
assert.deepEqual(owner.rows.map((row) => row.memberId), ["due-only", "both", "no-estimate", "foreign"]);
assert.equal(owner.rows[1].renewal.subscriptionId, "first", "one renewal per member, earliest first");
assert.deepEqual(owner.rows[1].dues.map((row) => row.subscriptionId), ["first", "second"]);
assert.equal(owner.renewalCount, 3);
assert.equal(owner.pricedRenewalCount, 2);
assert.deepEqual(owner.dueTotals, [{ currency: "INR", minor: 30000 }, { currency: "USD", minor: 500 }]);
assert.deepEqual(owner.estimateTotals, [{ currency: "INR", minor: 60000 }, { currency: "USD", minor: 5000 }]);

const staff = buildMemberFollowUps(renewals, dues, today, false);
assert.equal(staff.rows.length, owner.rows.length);
assert.deepEqual(staff.dueTotals, []);
assert.deepEqual(staff.estimateTotals, []);
assert.equal(staff.pricedRenewalCount, 0);
assert.equal(staff.rows[1].renewal.renewalEstimate, undefined);
assert.equal(staff.rows[1].dues.length, 2, "staff retain itemized balances");
assert.deepEqual(buildMemberFollowUps([], [], today, true), {
  rows: [], renewalCount: 0, pricedRenewalCount: 0, dueTotals: [], estimateTotals: [],
});
console.log("Daily follow-ups: deduplication, priority, dates, separate currency totals and staff visibility passed.");

const source = await readFile(new URL("../src/app/dashboard/follow-up/page.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
}).outputText;
for (const role of ["owner", "staff", "trainer"]) {
  const branch = { id: "main", name: "Main branch", timezone: "Asia/Kolkata", currency: "INR" };
  let reads = 0;
  const scoped = (_client, org, branchId) => {
    assert.equal(org, "gym");
    assert.equal(branchId, "main");
    reads += 1;
  };
  const dependencies = {
    "react/jsx-runtime": jsxRuntime,
    "next/link": { default: ({ href, children }) => React.createElement("a", { href }, children) },
    "@/components/KpiBand": {
      KpiBand: ({ items }) => items.map((item) => React.createElement("span", { key: item.label }, item.label)),
    },
    "@/components/PageHeader": { PageHeader: ({ title }) => React.createElement("h1", null, title) },
    "@/core/auth/get-session-context": {
      getSessionContext: async () => ({ role, organization: { id: "gym" }, currentBranch: branch }),
    },
    "@/core/auth/permissions": { canHandlePayments: (r) => r !== "trainer", canSeeFinancialReports: (r) => r === "owner" },
    "@/core/dates/add-days": { formatIsoDateForDisplay: String },
    "@/core/db/server-client": { createClient: async () => ({}) },
    "@/core/db/query-retry": { withTransientRetry: (_client, load) => load({}) },
    "@/core/membership/status": { todayIsoInTimeZone: () => today, RECENTLY_EXPIRED_DISPLAY_DAYS: 30, UPCOMING_EXPIRY_WATCH_DAYS: 7 },
    "@/core/money/format": { formatMinor: (minor, currency) => `${currency} ${minor / 100}` },
    "@/core/navigation/branch-param": { resolveBranchParam: ({ branch }) => branch },
    "@/features/expiry-watch/board": {
      loadExpiryBoard: (...args) => {
        scoped(...args);
        assert.equal(args[6].includeAvatars, false);
        assert.equal(args[6].includeRenewalEstimate, role === "owner");
        return { today: [], expired: [{ ...renewals[1], daysFromToday: -1 }], upcoming: [] };
      },
    },
    "@/features/expiry-watch/message": { relativeDayLabel: () => "yesterday" },
    "@/features/follow-up/queue": { buildMemberFollowUps },
    "@/features/leads/queries": {
      listDueLeadFollowUps: (...args) => {
        scoped(...args);
        return { rows: [{ id: "l1", name: "Due lead", dueOn: today }], total: 1 };
      },
    },
    "@/features/members/components/MembersPager": { MembersPager: () => null },
    "@/features/payments/membership-dues": { listMembershipDues: (...args) => (scoped(...args), dues) },
  };
  const exports = {};
  runInNewContext(compiled, {
    exports,
    require(specifier) {
      assert.ok(Object.hasOwn(dependencies, specifier), specifier);
      return dependencies[specifier];
    },
  });
  const html = renderToStaticMarkup(await exports.default({ searchParams: Promise.resolve({ branch: "main" }) }));
  assert.equal(reads, role === "trainer" ? 0 : 3);
  assert.equal(html.includes("Estimated renewal value"), role === "owner");
  assert.equal(html.includes("Est. renewal"), role === "owner");
  assert.equal(html.includes("status=due_follow_up"), role !== "trainer");
  assert.equal(html.includes("#expiry-first"), role !== "trainer");
}
console.log("Follow-up route rendered for owner and staff, and refused trainer reads.");
