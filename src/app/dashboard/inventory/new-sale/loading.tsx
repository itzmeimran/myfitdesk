import { SkelBlock, SkelRows } from "@/features/dashboard/components/Skeleton";

export default function NewSaleLoading() {
  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <SkelBlock className="h-4 w-1/4" />
      <SkelBlock className="h-10 w-2/3" />
      <SkelBlock className="h-12 w-full" />
      <SkelRows count={3} />
    </div>
  );
}
