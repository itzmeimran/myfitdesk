import { SkelBlock, SkelTileGrid } from "@/features/dashboard/components/Skeleton";

/**
 * First-load skeleton for the reports route.
 *
 * Only the *initial* navigation lands here. Changing the period is a
 * `useTransition` navigation (see PeriodSelector), which deliberately keeps
 * the previous report on screen instead of tearing it down for this
 * skeleton — a financial figure should never blink to an empty box while a
 * new one loads.
 */
export default function ReportsLoading() {
  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <div className="flex items-center justify-between gap-3">
        <SkelBlock className="h-6 w-2/5" />
        <SkelBlock className="h-9 w-40" />
      </div>
      <SkelBlock className="h-10 w-full max-w-md" />
      <SkelBlock className="h-12 w-full" />
      <SkelTileGrid />
      <SkelBlock className="h-[260px] w-full" />
      <div className="grid gap-4 lg:grid-cols-2">
        <SkelBlock className="h-[220px] w-full" />
        <SkelBlock className="h-[220px] w-full" />
      </div>
    </div>
  );
}
