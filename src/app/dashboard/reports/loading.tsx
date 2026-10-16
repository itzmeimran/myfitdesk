import { SkelBlock, SkelBlockDark } from "@/features/dashboard/components/Skeleton";
import { ReportBodySkeleton } from "@/features/financial-reports/components/ReportBodySkeleton";

/**
 * First-load skeleton for the reports route (arriving from another route).
 *
 * This is NOT what shows when switching between reports: tabs and sidebar
 * categories only change `?searchParams` on this same route, which never
 * re-mounts the segment, so this fallback never fires for them. Those get
 * their loading state from `ReportTabs` + `ReportPendingContent` instead —
 * which render the very same `ReportBodySkeleton` below, so both loading
 * states have one shape.
 */
export default function ReportsLoading() {
  return (
    <div className="flex flex-col gap-5 px-4 pt-6 pb-5 md:px-8 md:pt-10 md:pb-8" aria-busy="true">
      {/* Matches ReportTabs' flush, full-bleed dark bar so the swap to real
          tabs isn't a jarring shift. */}
      <div className="-mx-4 -mt-6 flex items-center justify-center gap-8 self-stretch bg-ink px-8 py-[21px] md:-mx-8 md:-mt-10 md:px-12">
        <SkelBlock className="h-3 w-24" />
        <SkelBlock className="h-3 w-28" />
        <SkelBlock className="h-3 w-24" />
        <SkelBlock className="h-3 w-20" />
      </div>
      <div className="flex flex-wrap items-start justify-between gap-3 bg-ink p-4 md:p-5">
        <div className="flex flex-col gap-2">
          <SkelBlockDark className="h-2.5 w-32" />
          <SkelBlockDark className="h-6 w-48" />
          <SkelBlockDark className="h-2.5 w-40" />
        </div>
        <SkelBlockDark className="h-[38px] w-[38px]" />
      </div>
      <SkelBlock className="h-10 w-full max-w-md" />
      <ReportBodySkeleton />
    </div>
  );
}
