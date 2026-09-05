import { SkelBlock } from "@/features/dashboard/components/Skeleton";

export default function BillingLoading() {
  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <SkelBlock className="h-32 w-full" />
      <SkelBlock className="h-4 w-28" />
      <div className="flex flex-col gap-3 md:grid md:grid-cols-3">
        <SkelBlock className="h-56 w-full" />
        <SkelBlock className="h-56 w-full" />
        <SkelBlock className="h-56 w-full" />
      </div>
      <SkelBlock className="h-4 w-28" />
      <SkelBlock className="h-24 w-full" />
    </div>
  );
}
