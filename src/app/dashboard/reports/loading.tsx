import { SkelBlock, SkelTileGrid, SkelRows } from "@/features/dashboard/components/Skeleton";

/**
 * Loading UI for the reports route — this Suspense boundary re-fires on
 * every navigation this async Server Component page suspends for, which
 * includes a plain `<Link>` switching `?report=`/`?cat=` (not just the
 * route's very first load): the report tabs and sidebar category links are
 * ordinary links, not `useTransition` navigations, so this skeleton is the
 * only pending feedback a report switch gets. Shaped for the KPI+table
 * layout every report but Revenue Report uses (17 of 18) — Revenue Report's
 * own chart-heavy load is close enough to this shape (KPI band, then a
 * couple of block-sized areas) that a second bespoke skeleton wasn't worth
 * building for the one exception.
 */
export default function ReportsLoading() {
  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-2">
          <SkelBlock className="h-2.5 w-32" />
          <SkelBlock className="h-6 w-48" />
          <SkelBlock className="h-2.5 w-40" />
        </div>
        <SkelBlock className="h-9 w-28" />
      </div>
      <SkelBlock className="h-10 w-full max-w-md" />
      <div className="flex gap-5 border-b border-line pb-3">
        <SkelBlock className="h-3 w-24" />
        <SkelBlock className="h-3 w-28" />
        <SkelBlock className="h-3 w-24" />
        <SkelBlock className="h-3 w-20" />
      </div>
      <SkelTileGrid />
      <SkelBlock className="h-4 w-1/3" />
      <SkelRows count={5} />
    </div>
  );
}
