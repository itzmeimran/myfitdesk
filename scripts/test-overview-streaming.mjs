import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Writable } from "node:stream";
import { runInNewContext } from "node:vm";
import React from "react";
import { renderToPipeableStream } from "react-dom/server";
import jsxRuntime from "react/jsx-runtime";
import ts from "typescript";

const source = await readFile(new URL("../src/app/dashboard/page.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
}).outputText;

async function verify(role, totalMembers) {
  const branch = { id: "main", status: "active", timezone: "Asia/Kolkata" };
  const ctx = {
    role,
    currentBranch: branch,
    branches: [branch],
    organization: { id: "gym" },
    preferences: { showPlanUsageWidget: true },
    paymentPermissions: { canRecord: role === "owner" },
  };
  const { promise: activity, resolve: resolveActivity } = Promise.withResolvers();
  const reads = [];
  const branchRead = (name, result) => (_db, orgId, branchId) => {
    assert.equal(orgId, "gym");
    assert.equal(branchId, "main");
    reads.push(name);
    return result;
  };
  const leaf = (name) => ({ children }) => React.createElement("div", null, name, children);
  const dependencies = {
    react: React,
    "react/jsx-runtime": jsxRuntime,
    "next/link": { default: leaf("Link") },
    "@/components/Button": { Button: leaf("Button") },
    "@/components/Rise": { Rise: ({ children }) => children },
    "@/core/auth/get-session-context": { getSessionContext: async () => ctx },
    "@/core/auth/permissions": {
      canSeeFinancialReports: (role) => role === "owner",
      canHandlePayments: (role) => role !== "trainer",
    },
    "@/core/db/server-client": { createClient: async () => ({}) },
    "@/core/db/query-retry": { withTransientRetry: (db, load) => load(db) },
    "@/core/navigation/branch-param": { resolveBranchParam: ({ branch }) => branch },
    "@/core/text/display-name": { displayName: () => "Test user" },
    "@/core/membership/status": { todayIsoInTimeZone: () => "2026-11-26" },
    "@/core/ui/icons": {},
    "@/features/dashboard/queries": {
      getOverviewMembershipSnapshot: branchRead("membership", {
        stats: { totalMembers, activeMembers: totalMembers, expiringIn7Days: 0 },
        lapsed: { last30Days: 0 },
        branchStrip: [],
      }),
      getRevenueSummary: branchRead("revenue", { pendingCount: 1 }),
      getTodayAttendanceSummary: branchRead("attendance", {}),
      getExpiringSoon: branchRead("expiry", []),
      EMPTY_REVENUE: { pendingCount: 0 },
    },
    "@/features/dashboard/alerts": {
      getOverviewAlertData: branchRead("alerts", {}),
      buildOverviewAlerts: (_data, { pendingPaymentsCount }) => {
        assert.equal(pendingPaymentsCount, role === "owner" ? 1 : 0);
        return [];
      },
    },
    "@/features/dashboard/activity": { buildOverviewActivity: () => activity },
    "@/features/notifications/queries": { listNotifications: async () => [] },
    "@/features/expenses/queries": { getExpenseMonthSummary: branchRead("expenses", {}) },
    "@/features/payments/membership-dues": { listMembershipDues: branchRead("dues", []) },
    "@/features/billing/plan-usage": { getPlanUsage: () => ({}) },
    "@/features/leads/queries": {
      getLeadsPipelineSnapshot: branchRead("leads", { active: 1 }),
      EMPTY_LEADS_PIPELINE: { active: 0 },
    },
    "@/features/whatsapp/credits": {},
    "@/features/whatsapp/overview-credits": { hasWhatsAppCredits: () => false, whatsappCreditReminder: () => null },
  };
  const exports = {};
  runInNewContext(compiled, {
    exports,
    require(path) {
      if (Object.hasOwn(dependencies, path)) return dependencies[path];
      assert.match(path, /\/components\//);
      return new Proxy({}, { get: (_module, name) => leaf(name) });
    },
  });
  const page = await exports.default({ searchParams: Promise.resolve({ branch: "main" }) });
  const { promise: streamed, resolve: resolveStreamed, reject: rejectStreamed } = Promise.withResolvers();
  let html = "";
  const destination = new Writable({
    write(chunk, _encoding, callback) {
      html += chunk.toString();
      if (html.includes("StatTile") && html.includes("RecentActivitySkeleton")) resolveStreamed();
      callback();
    },
  });
  const finished = new Promise((resolve, reject) => {
    destination.on("finish", resolve);
    destination.on("error", reject);
  });
  const stream = renderToPipeableStream(page, {
    onShellReady: () => stream.pipe(destination),
    onError: rejectStreamed,
  });
  const deadline = setTimeout(() => rejectStreamed(new Error("Overview stalled behind activity")), 3000);
  try {
    await streamed;
    assert.equal(html.includes(">CollectedCard<"), role === "owner" && totalMembers > 0);
    assert.equal(html.includes(">LeadsPipelineCard<"), role !== "trainer");
    assert.equal(html.includes("No members yet"), totalMembers === 0);
    assert.doesNotMatch(html, />RecentActivity</);
    assert.equal(reads.filter((name) => name === "membership").length, 1);
    assert.equal(reads.filter((name) => name === "revenue").length, role === "owner" ? 1 : 0);
    if (role === "trainer") assert.equal(reads.some((name) => ["expenses", "dues", "attendance", "leads"].includes(name)), false);
    resolveActivity([]);
    await finished;
    assert.equal(html.includes(">RecentActivity<"), totalMembers > 0);
  } finally {
    clearTimeout(deadline);
    stream.abort();
  }
}

await verify("owner", 2);
await verify("trainer", 2);
await verify("owner", 0);
console.log("Overview streaming checks passed (owner, trainer, empty branch)");
