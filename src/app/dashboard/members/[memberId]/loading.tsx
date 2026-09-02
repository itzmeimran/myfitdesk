import { SkelBlock, SkelRows } from "@/features/dashboard/components/Skeleton";

export default function MemberDetailLoading() {
  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <SkelBlock className="h-2.5 w-1/4" />
      <div className="flex items-center gap-3">
        <SkelBlock className="h-14 w-14 flex-shrink-0" />
        <div className="flex flex-1 flex-col gap-2">
          <SkelBlock className="h-5 w-2/5" />
          <SkelBlock className="h-2.5 w-3/5" />
        </div>
      </div>
      <SkelBlock className="h-32 w-full" />
      <SkelRows count={3} />
    </div>
  );
}
