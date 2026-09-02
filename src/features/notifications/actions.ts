"use server";

import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { getExpiringSoon, getOverviewStats, getRevenueSummary, type ExpiringSoonItem } from "@/features/dashboard/queries";
import { listPendingConfirmationPayments, type PendingConfirmationPayment } from "@/features/payments/queries";

export type NotificationsSummary = {
  branchName: string | null;
  expiring: ExpiringSoonItem[];
  expiringTotal: number;
  pendingPayments: PendingConfirmationPayment[];
  pendingTotal: number;
};

const EMPTY: NotificationsSummary = {
  branchName: null,
  expiring: [],
  expiringTotal: 0,
  pendingPayments: [],
  pendingTotal: 0,
};

/**
 * Backs the header notifications bell. A Server Action rather than a prop
 * from `dashboard/layout.tsx` because the bell needs to follow the active
 * `?branch=` scope, and layouts don't get `searchParams` in this Next.js
 * version (same reason BranchSwitchSheet and DashboardChrome are Client
 * Components) — the bell reads its own branch id client-side and calls this
 * directly, the same imperative-server-action pattern AddMemberWizard uses.
 */
export async function getNotificationsSummary(branchId?: string | null): Promise<NotificationsSummary> {
  const ctx = await getSessionContext(branchId ?? undefined);
  if (!ctx.currentBranch) return EMPTY;

  // Trainers have no payment access at all (payments_select RLS excludes
  // them) — skip those two queries rather than let them fail under RLS.
  const canSeePayments = ctx.role !== "trainer";

  const supabase = await createClient();
  const [expiring, stats, pendingPayments, revenue] = await Promise.all([
    getExpiringSoon(supabase, ctx.organization.id, ctx.currentBranch.id),
    getOverviewStats(supabase, ctx.organization.id, ctx.currentBranch.id),
    canSeePayments
      ? listPendingConfirmationPayments(supabase, ctx.organization.id, ctx.currentBranch.id)
      : Promise.resolve([]),
    canSeePayments
      ? getRevenueSummary(supabase, ctx.organization.id, ctx.currentBranch.id)
      : Promise.resolve({ pendingCount: 0, collectedMinor: 0, pendingMinor: 0, currency: "INR" }),
  ]);

  return {
    branchName: ctx.currentBranch.name,
    expiring,
    expiringTotal: stats.expiringIn7Days,
    pendingPayments,
    pendingTotal: revenue.pendingCount,
  };
}
