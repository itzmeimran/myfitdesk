import { SkelBlock, SkelRows } from "@/features/dashboard/components/Skeleton";

export default function EnrollMemberLoading() {
  return (
    <div className="flex flex-col gap-4 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <SkelBlock className="h-2.5 w-1/4" />
      <SkelBlock className="mx-auto h-6 w-full max-w-[860px]" />
      <div className="mx-auto w-full max-w-[760px]">
        <SkelRows />
      </div>
    </div>
  );
}
