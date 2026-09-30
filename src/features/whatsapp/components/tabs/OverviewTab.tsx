import { loadOverviewData } from "@/features/whatsapp/overview-data";
import { OverviewView } from "@/features/whatsapp/components/overview/OverviewView";

/**
 * The WhatsApp module's landing tab: load the gym's data (each section
 * independently, see overview-data.ts), then hand it to the view. All layout
 * and decisions live in OverviewView / overview-logic.ts.
 */
export async function OverviewTab({ organizationId, timezone }: { organizationId: string; timezone: string }) {
  const data = await loadOverviewData(organizationId, timezone);
  return <OverviewView data={data} timezone={timezone} />;
}
