import { withApiMonitoring } from "@/core/perf/api-monitor";
import { mobileError, mobileJson, responseForThrown, withMobileAuth } from "@/core/http/mobile-api";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { loadMobileWhatsAppAutomations, loadMobileWhatsAppOverview } from "@/features/whatsapp/mobile-data";
import { listWhatsAppMessagePage, type WhatsAppMessageStatusFilter } from "@/features/whatsapp/queries";
import { STATUS_FILTER_OPTIONS } from "@/features/whatsapp/message-labels";
import { resolveWhatsAppTab } from "@/features/whatsapp/tab-nav";
import { startOfZonedDayUtcIso } from "@/core/dates/timezone";
import { addDaysIso, todayIsoInTimeZone } from "@/core/membership/status";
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
        const today = todayIsoInTimeZone(timezone);
        const rawDate = params.get("date");
        const validDate = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
          && Number.isFinite(Date.parse(`${rawDate}T00:00:00Z`))
          && new Date(`${rawDate}T00:00:00Z`).toISOString().slice(0, 10) === rawDate;
        const date = validDate && rawDate <= today ? rawDate : today;
        const rawStatus = params.get("status");
        const status = STATUS_FILTER_OPTIONS.some((item) => item.value === rawStatus) ? rawStatus as WhatsAppMessageStatusFilter : "all";
        const page = Math.max(1, Math.min(100_000, Number.parseInt(params.get("page") ?? "1", 10) || 1));
        const result = await listWhatsAppMessagePage(await createClient(), ctx.organization.id, {
          status, fromInstant: startOfZonedDayUtcIso(date, timezone),
          toInstant: startOfZonedDayUtcIso(addDaysIso(date, 1), timezone),
        }, page, resolveWhatsAppHistoryPageSize(ctx.preferences.whatsappHistoryPageSize));
        return mobileJson({ result: { ...result, date, today, timezone } });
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
