import { SkelBlock } from "@/features/dashboard/components/Skeleton";

export default function BillingLoading() {
  return (
    <div className="flex flex-col gap-4 px-4 py-5 md:px-8 md:py-7" aria-busy="true" aria-label="Loading subscription details">
      <div className="flex flex-col gap-2 py-1">
        <SkelBlock className="h-2.5 w-20" />
        <SkelBlock className="h-8 w-64 max-w-[80%]" />
        <SkelBlock className="h-3 w-80 max-w-full" />
      </div>
      <SkelBlock className="h-48 w-full" />
      <SkelBlock className="h-40 w-full" />
      <SkelBlock className="h-28 w-full" />
      <div className="flex flex-col gap-2 pt-2">
        <SkelBlock className="h-3 w-24" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <SkelBlock className="h-64 w-full" />
          <SkelBlock className="h-64 w-full" />
          <SkelBlock className="hidden h-64 w-full lg:block" />
        </div>
      </div>
      <SkelBlock className="h-36 w-full" />
    </div>
  );
}
