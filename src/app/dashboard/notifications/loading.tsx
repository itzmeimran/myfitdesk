import { SkelBlock, SkelRows } from "@/features/dashboard/components/Skeleton";

export default function NotificationsLoading() {
  return (
    <div className="flex flex-col gap-6 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <SkelBlock className="h-6 w-2/5" />
      <div className="flex gap-2">
        <SkelBlock className="h-[42px] flex-1" />
        <SkelBlock className="h-[42px] w-[90px]" />
      </div>
      <SkelRows count={5} />
    </div>
  );
}
