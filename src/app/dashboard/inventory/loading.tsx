import { SkelBlock, SkelTileGrid, SkelRows } from "@/features/dashboard/components/Skeleton";

export default function InventoryLoading() {
  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <SkelBlock className="h-6 w-1/3" />
      <SkelTileGrid />
      <SkelBlock className="h-10 w-full" />
      <SkelRows count={5} />
    </div>
  );
}
