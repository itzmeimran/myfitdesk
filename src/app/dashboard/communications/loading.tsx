import { SkelBlock, SkelTileGrid, SkelRows } from "@/features/dashboard/components/Skeleton";

export default function CommunicationsLoading() {
  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <SkelBlock className="h-6 w-2/3" />
      <SkelTileGrid />
      <SkelBlock className="h-40 w-full" />
      <SkelRows count={4} />
    </div>
  );
}
