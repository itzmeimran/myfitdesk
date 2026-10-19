import { SkelBlock, SkelBlockDark } from "@/features/dashboard/components/Skeleton";

/**
 * The Overview's loading shape, drawn from the real screen rather than from
 * generic tiles: the greeting and its two actions, the joined KPI band, the
 * dark Collected card, an "Expiring this week" card with its avatar and action
 * row, and the Recent activity list. Spacing, borders and cell sizes follow
 * KpiStrip, CollectedCard and RecentActivity so nothing shifts when the real
 * content replaces it.
 *
 * Two pieces because the page streams in two stages: the header renders as
 * soon as the session resolves, and the body sits behind a Suspense boundary
 * (also remounted on a branch switch). `dashboard/loading.tsx` shows both
 * together; the page's own fallback shows only the body under the real header.
 */
export function OverviewHeaderSkeleton() {
  return (
    <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex flex-col gap-1">
        <SkelBlock className="h-[30px] w-64 max-w-full" />
        <SkelBlock className="mt-1 h-3 w-40 max-w-full" />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <SkelBlock className="h-9 w-[150px]" />
        <SkelBlock className="h-9 w-[130px]" />
      </div>
    </div>
  );
}

function KpiBandSkeleton() {
  return (
    <div className="overflow-hidden border-[1.5px] border-line bg-paper">
      <div
        className="kpi-band -ml-[1.5px] -mt-[1.5px]"
        style={{ "--kpi-min": "150px", "--kpi-min-md": "170px" } as React.CSSProperties}
      >
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex flex-col gap-2 border-l-[1.5px] border-t-[1.5px] border-line p-4 md:p-[18px]">
            <SkelBlock className="h-2 w-2/3" />
            <SkelBlock className="h-5 w-1/3" />
            <SkelBlock className="h-2.5 w-1/2" />
          </div>
        ))}
      </div>
    </div>
  );
}

function CollectedCardSkeleton() {
  return (
    <div className="flex flex-col gap-2.5 bg-ink p-4">
      <SkelBlockDark className="h-2.5 w-28" />
      <SkelBlockDark className="h-[29px] w-44" />
      <SkelBlockDark className="h-2.5 w-2/3" />
      <div className="mt-1 flex flex-col gap-2 border-t border-inkline pt-2.5">
        <div className="grid grid-cols-3 gap-2.5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col gap-1.5">
              <SkelBlockDark className="h-2 w-2/3" />
              <SkelBlockDark className="h-3.5 w-4/5" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function SectionHeadingSkeleton({ titleWidth }: { titleWidth: string }) {
  return (
    <div className="flex items-center justify-between gap-2.5">
      <SkelBlock className={`h-2.5 ${titleWidth}`} />
      <SkelBlock className="h-2.5 w-12" />
    </div>
  );
}

function ExpiringCardSkeleton() {
  return (
    <div className="flex flex-col gap-2.5 border border-line p-3">
      <div className="flex items-center gap-2.5">
        <SkelBlock className="h-9 w-9 flex-shrink-0 rounded-full" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <SkelBlock className="h-3 w-1/2" />
          <SkelBlock className="h-2.5 w-2/5" />
        </div>
        <SkelBlock className="h-6 w-24 flex-shrink-0" />
      </div>
      <div className="flex gap-1.5">
        <SkelBlock className="h-9 flex-1" />
        <SkelBlock className="h-9 flex-1" />
        <SkelBlock className="h-9 flex-1" />
      </div>
    </div>
  );
}

function RecentActivitySkeleton() {
  return (
    <div className="flex flex-col gap-2.5">
      <SectionHeadingSkeleton titleWidth="w-28" />
      <div className="flex flex-col border-[1.5px] border-line">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex min-h-16 items-start gap-2.5 border-b border-line px-3 py-2.5 last:border-b-0 sm:gap-3 sm:px-3.5">
            <SkelBlock className="mt-0.5 h-8 w-8 flex-shrink-0" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 pt-0.5">
              <SkelBlock className="h-3 w-2/5" />
              <SkelBlock className="h-2.5 w-3/5" />
            </div>
            <SkelBlock className="h-2.5 w-10 flex-shrink-0" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function OverviewBodySkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading overview">
      <KpiBandSkeleton />
      <CollectedCardSkeleton />
      <div className="flex flex-col gap-2.5">
        <SectionHeadingSkeleton titleWidth="w-36" />
        <ExpiringCardSkeleton />
        <ExpiringCardSkeleton />
      </div>
      <RecentActivitySkeleton />
    </div>
  );
}
