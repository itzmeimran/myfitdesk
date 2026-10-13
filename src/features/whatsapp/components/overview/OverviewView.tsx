import type { OverviewData } from "@/features/whatsapp/overview-data";
import { buildOverviewPresentation } from "@/features/whatsapp/overview-presentation";
import { OverviewSummary } from "@/features/whatsapp/components/overview/OverviewSummary";
import { MonthlyPerformance } from "@/features/whatsapp/components/overview/MonthlyPerformance";
import { AttentionNeeded } from "@/features/whatsapp/components/overview/AttentionNeeded";
import { AutomationsSummary } from "@/features/whatsapp/components/overview/AutomationsSummary";
import { CreditUsageBreakdown } from "@/features/whatsapp/components/overview/CreditUsageBreakdown";
import { SystemStatusStepper } from "@/features/whatsapp/components/overview/SystemStatusStepper";
import { CreditPricing } from "@/features/whatsapp/components/overview/CreditPricing";
import { WhatsAppCreditCheckout } from "@/features/whatsapp/components/WhatsAppCreditCheckout";

/**
 * The WhatsApp Overview, rendered from already-loaded data. Split from
 * OverviewTab (which only loads) so the whole composition can be driven with
 * fixtures — every connected/disconnected, healthy/low/empty state — without a
 * database. The WhatsApp module's landing tab — a summary and an operational health
 * check, not a message log (that is History's job, so no recent-activity feed
 * here). It answers, without a click: is WhatsApp connected, are automations
 * running, how many credits are left, and does anything need me?
 *
 * All the judgement (credit level, funnel, attention list, system status,
 * automation summary) lives in overview-logic.ts and is unit-tested; this file
 * only gathers the facts into one `OverviewSignals` sheet and lays the pieces
 * out. Each data section is loaded independently (overview-data.ts), so a
 * failing query leaves that one section saying so rather than crashing the
 * tab or showing a zero it doesn't know.
 */
export function OverviewView({ data, timezone }: { data: OverviewData; timezone: string }) {
  const { creditsData, creditsUsedThisMonth, funnel, breakdown, systemStatus, attention,
    allLoaded, automationSummary, truncated } = buildOverviewPresentation(data, timezone);

  return (
    <div className="flex flex-col gap-6">
      <OverviewSummary
        connectionStep={systemStatus?.steps[0] ?? null}
        automationStep={systemStatus?.steps[1] ?? null}
        credits={
          creditsData
            ? {
                balance: creditsData.summary.balance,
                purchasedTotal: creditsData.summary.purchasedTotal,
                level: creditsData.level,
              }
            : null
        }
        creditsUsedThisMonth={creditsUsedThisMonth}
      />

      <MonthlyPerformance funnel={funnel} truncated={truncated} />

      <AttentionNeeded items={attention} allClear={allLoaded} />

      <div className="grid gap-6 md:grid-cols-2">
        <AutomationsSummary summary={automationSummary} creditsExhausted={creditsData?.summary.balance === 0} />
        <CreditUsageBreakdown breakdown={breakdown} />
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <SystemStatusStepper status={systemStatus} />
        <CreditPricing rates={creditsData?.rates ?? null} />
      </div>

      {creditsData ? (
        <WhatsAppCreditCheckout packages={creditsData.packages} creditsPerMessage={creditsData.rates.utility} />
      ) : (
        <p id="buy-credits" className="border-[1.5px] border-line px-3.5 py-3 text-[12px] text-mute">
          We couldn&apos;t load the credit packs just now. Refresh the page to try again.
        </p>
      )}
    </div>
  );
}
