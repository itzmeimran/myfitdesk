import { OverviewBodySkeleton, OverviewHeaderSkeleton } from "@/features/dashboard/components/OverviewSkeleton";

export default function OverviewLoading() {
  return (
    <div className="flex flex-col gap-6 px-4 py-5 md:px-8 md:py-8">
      <OverviewHeaderSkeleton />
      <OverviewBodySkeleton />
    </div>
  );
}
