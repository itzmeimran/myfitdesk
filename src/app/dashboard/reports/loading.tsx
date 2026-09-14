import { SkelBlock } from "@/features/dashboard/components/Skeleton";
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
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      {/* Matches ReportTabs' full-bleed dark bar shape so the swap to real
          tabs isn't a jarring light-to-dark flash. */}
      <div className="-mx-4 flex gap-7 bg-ink px-4 py-4 md:-mx-8 md:px-8">
        <SkelBlock className="h-3 w-24" />
        <SkelBlock className="h-3 w-28" />
        <SkelBlock className="h-3 w-24" />
        <SkelBlock className="h-3 w-20" />
      </div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-2">
          <SkelBlock className="h-2.5 w-32" />
          <SkelBlock className="h-6 w-48" />
          <SkelBlock className="h-2.5 w-40" />
        </div>
        <SkelBlock className="h-9 w-28" />
      </div>
      <SkelBlock className="h-10 w-full max-w-md" />
      <ReportBodySkeleton />
    </div>
  );
}
