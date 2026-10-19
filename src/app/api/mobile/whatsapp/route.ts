import { withApiMonitoring } from "@/core/perf/api-monitor";
import { mobileError, mobileJson, responseForThrown, withMobileAuth } from "@/core/http/mobile-api";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { loadMobileWhatsAppAutomations, loadMobileWhatsAppOverview } from "@/features/whatsapp/mobile-data";
import { listWhatsAppMessagePage, type WhatsAppMessageStatusFilter } from "@/features/whatsapp/queries";
import { STATUS_FILTER_OPTIONS } from "@/features/whatsapp/message-labels";
import { resolveWhatsAppTab } from "@/features/whatsapp/tab-nav";
import { resolveHistoryPeriod } from "@/features/whatsapp/history-period";
import { getCreditUsageSummary, listCreditTransactionPage } from "@/features/whatsapp/credit-history";
import { loadBulkMessagesData } from "@/features/whatsapp/components/tabs/BulkMessagesTab";
import { resolveWhatsAppHistoryPageSize } from "@/features/preferences/whatsapp-page-size";

async function handleGET(request: Request) {
  return withMobileAuth(request, async () => {
    try {
      const params = new URL(request.url).searchParams;
      const ctx = await getSessionContext(params.get("branch") ?? undefined);
      if (ctx.role !== "owner") return mobileError(403, "failed", "Only an owner can manage WhatsApp.");
      const tab = resolveWhatsAppTab(params.get("tab"));
      const timezone = ctx.organization.default_timezone;
      if (tab === "overview") return mobileJson({ result: await loadMobileWhatsAppOverview(ctx.organization.id, timezone) });
      if (tab === "automations") return mobileJson({ result: await loadMobileWhatsAppAutomations(ctx.organization.id) });
      if (tab === "history") {
        // Same period/record rules as the web History tab (resolveHistoryPeriod),
        // so a date typed here, a month or a custom range reads identically.
        const range = resolveHistoryPeriod({
          record: params.get("record") ?? undefined, period: params.get("period") ?? undefined,
          date: params.get("date") ?? undefined, from: params.get("from") ?? undefined, to: params.get("to") ?? undefined,
        }, timezone);
        const rawStatus = params.get("status");
        const status = STATUS_FILTER_OPTIONS.some((item) => item.value === rawStatus) ? rawStatus as WhatsAppMessageStatusFilter : "all";
        const page = Math.max(1, Math.min(100_000, Number.parseInt(params.get("page") ?? "1", 10) || 1));
        const pageSize = resolveWhatsAppHistoryPageSize(ctx.preferences.whatsappHistoryPageSize);
        const client = await createClient();
        const base = {
          record: range.record, period: range.period, date: range.date, from: range.from, to: range.to,
          label: range.label, today: range.today, timezone, pageSize,
        };
        if (range.record === "messages") {
          const result = await listWhatsAppMessagePage(client, ctx.organization.id, {
            status, fromInstant: range.fromInstant, toInstant: range.toInstant,
          }, page, pageSize);
          return mobileJson({ result: { ...base, messages: result.messages, transactions: [], summary: null, total: result.total, page: result.page } });
        }
        const [credits, summary] = await Promise.all([
          listCreditTransactionPage(client, ctx.organization.id, {
            record: range.record, fromInstant: range.fromInstant, toInstant: range.toInstant,
          }, page, pageSize),
          range.record === "credits" ? getCreditUsageSummary(client, ctx.organization.id, range.fromInstant, range.toInstant) : null,
        ]);
        return mobileJson({ result: { ...base, messages: [], transactions: credits.transactions, summary, total: credits.total, page: credits.page } });
      }
      if (!ctx.currentBranch) return mobileError(422, "failed", "Choose a branch to send broadcasts for.");
      const result = await loadBulkMessagesData(ctx.organization.id, ctx.currentBranch.id,
        ctx.currentBranch.timezone, ctx.organization.grace_period_days);
      if (!result.ok) return mobileError(422, "failed", result.error);
      return mobileJson({ result: { ...result.data, gymName: ctx.organization.name,
        branchName: ctx.currentBranch.name, timezone: ctx.currentBranch.timezone } });
    } catch (error) { return responseForThrown(error, "whatsapp.read"); }
  });
}

export const GET = withApiMonitoring(handleGET);
