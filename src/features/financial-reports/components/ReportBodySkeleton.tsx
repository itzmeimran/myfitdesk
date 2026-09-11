import { SkelBlock, SkelTileGrid } from "@/features/dashboard/components/Skeleton";

/**
 * The shape of a report's body — KPI band, then a table with its title,
 * search box and rows — in shimmer blocks. One component, used by both the
 * route's `loading.tsx` (first load) and `ReportPendingContent` (switching
 * reports), so the two loading states can't drift into different shapes.
 *
 * Deliberately hook-free and directive-free: it renders from a Server
 * Component (loading.tsx) and a Client Component alike.
 */
export function ReportBodySkeleton() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading report">
      <SkelTileGrid />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-2">
          <SkelBlock className="h-4 w-40" />
          <SkelBlock className="h-2.5 w-56 max-w-full" />
        </div>
        <SkelBlock className="h-9 w-44" />
      </div>
      <div className="flex flex-col border-[1.5px] border-line">
        <div className="flex gap-4 border-b-[1.5px] border-line bg-sand/60 px-3 py-3">
          <SkelBlock className="h-2 w-1/4" />
          <SkelBlock className="h-2 w-1/5" />
          <SkelBlock className="ml-auto h-2 w-1/6" />
        </div>
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center gap-4 border-b border-line/70 px-3 py-3.5 last:border-0">
            <SkelBlock className="h-2.5 w-1/3" />
            <SkelBlock className="h-2.5 w-1/5" />
            <SkelBlock className="ml-auto h-2.5 w-16" />
          </div>
        ))}
        <div className="flex items-center justify-between border-t-[1.5px] border-line bg-sand/30 px-3 py-2.5">
          <SkelBlock className="h-2 w-28" />
          <SkelBlock className="h-7 w-40" />
        </div>
      </div>
    </div>
  );
}
