import { SkelBlock, SkelRows, SkelTileGrid } from "@/features/dashboard/components/Skeleton";

export default function FollowUpLoading() {
  return (
    <div className="flex flex-col gap-6 px-4 py-5 md:px-8 md:py-8" aria-busy="true" aria-label="Loading follow-up queue">
      <SkelBlock className="h-8 w-52" />
      <SkelTileGrid />
      <SkelRows count={3} />
      <SkelRows count={3} />
    </div>
  );
}
