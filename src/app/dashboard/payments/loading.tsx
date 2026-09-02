import { SkelBlock, SkelRows } from "@/features/dashboard/components/Skeleton";

export default function PaymentsLoading() {
  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <SkelBlock className="h-6 w-2/5" />
      <div className="flex gap-2.5">
        <SkelBlock className="h-16 flex-1" />
        <SkelBlock className="h-16 flex-1" />
      </div>
      <SkelRows count={6} />
    </div>
  );
}
