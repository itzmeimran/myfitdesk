import { loadOverviewData } from "@/features/whatsapp/overview-data";
import { OverviewView } from "@/features/whatsapp/components/overview/OverviewView";
import { PurchaseHistorySection } from "../overview/PurchaseHistorySection";
import { Suspense } from "react";

/**
 * The WhatsApp module's landing tab: load the gym's data (each section
 * independently, see overview-data.ts), then hand it to the view. All layout
 * and decisions live in OverviewView / overview-logic.ts.
 */
export async function OverviewTab({ organizationId, timezone, purchasePage = 1 }: { organizationId: string; timezone: string; purchasePage?: number }) {
  const data = await loadOverviewData(organizationId, timezone);
  return (
    <div className="flex flex-col gap-6">
      <OverviewView data={data} timezone={timezone} />
      <Suspense fallback={<p className="text-[12px] text-mute">Loading purchase history…</p>}>
        <PurchaseHistorySection organizationId={organizationId} page={purchasePage} />
      </Suspense>
    </div>
  );
}
