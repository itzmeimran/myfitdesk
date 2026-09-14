import { SkelBlock, SkelRows } from "@/features/dashboard/components/Skeleton";

export default function ExpiryWatchLoading() {
  return (
    <div className="flex flex-col gap-6 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <SkelBlock className="h-6 w-2/3" />
      <SkelBlock className="h-24 w-full" />
      <SkelRows count={3} />
      <SkelRows count={3} />
    </div>
  );
}
