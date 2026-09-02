import { SkelBlock, SkelRows } from "@/features/dashboard/components/Skeleton";

export default function MembersLoading() {
  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <SkelBlock className="h-11 w-full" />
      <SkelRows count={6} />
    </div>
  );
}
