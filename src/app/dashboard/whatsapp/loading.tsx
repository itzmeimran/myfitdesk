import { SkelBlock, SkelTileGrid, SkelRows } from "@/features/dashboard/components/Skeleton";

export default function WhatsAppLoading() {
  return (
    <div className="flex flex-col gap-6 px-4 py-6 md:px-8 md:py-9">
      <div className="flex flex-col gap-2">
        <SkelBlock className="h-2 w-24" />
        <SkelBlock className="h-7 w-64" />
      </div>
      <div className="flex gap-3 bg-ink p-1">
        {[0, 1, 2, 3, 4].map((i) => (
          <SkelBlock key={i} className="h-8 w-28 bg-inkline" />
        ))}
      </div>
      <SkelBlock className="h-24 w-full" />
      <SkelTileGrid />
      <SkelRows count={5} />
    </div>
  );
}
