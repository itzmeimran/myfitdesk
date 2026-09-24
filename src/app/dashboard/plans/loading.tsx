import { SkelBlock } from "@/features/dashboard/components/Skeleton";

export default function PlansLoading() {
  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="flex flex-col gap-2">
          <SkelBlock className="h-2.5 w-16" />
          <SkelBlock className="h-7 w-28" />
          <SkelBlock className="h-2.5 w-48" />
        </div>
        <div className="flex gap-2">
          <SkelBlock className="h-11 w-32" />
          <SkelBlock className="h-11 w-28" />
        </div>
      </div>
      <SkelBlock className="h-11 w-full" />
      <SkelBlock className="h-[42px] w-full md:w-64" />
      {[0, 1, 2].map((i) => (
        <SkelBlock key={i} className="h-24 w-full" />
      ))}
    </div>
  );
}
