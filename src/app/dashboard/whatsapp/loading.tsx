import { SkelBlock, SkelTileGrid, SkelRows } from "@/features/dashboard/components/Skeleton";

export default function WhatsAppLoading() {
  return (
    <div className="flex flex-col gap-6 px-4 py-6 md:px-8 md:py-9">
      <div className="grid w-full grid-cols-5 gap-1 bg-ink p-1 -mx-4 -mt-6 md:-mx-8 md:-mt-9">
        {[0, 1, 2, 3, 4].map((i) => (
          <SkelBlock key={i} className="h-8 w-full bg-inkline" />
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <SkelBlock className="h-2 w-24" />
        <SkelBlock className="h-7 w-64" />
      </div>
      <SkelBlock className="h-24 w-full" />
      <SkelTileGrid />
      <SkelRows count={5} />
    </div>
  );
}
