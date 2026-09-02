import { SkelBlock, SkelTileGrid, SkelRows } from "@/features/dashboard/components/Skeleton";

export default function OverviewLoading() {
  return (
    <div className="flex flex-col gap-6 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <div className="flex flex-col gap-2">
        <SkelBlock className="h-6 w-3/5" />
        <SkelBlock className="h-2.5 w-2/5" />
      </div>
      <SkelTileGrid />
      <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
        <SkelBlock className="h-2 w-1/3" />
        <SkelBlock className="h-7 w-1/2" />
        <SkelBlock className="h-2.5 w-full" />
      </div>
      <SkelRows count={3} />
    </div>
  );
}
