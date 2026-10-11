import { SkelBlock } from "@/features/dashboard/components/Skeleton";

export default function SmartAccessLoading() {
  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5 px-4 pt-5 md:px-8 md:pt-8" aria-busy="true" aria-label="Loading Smart Access">
      <div className="flex flex-col gap-2 py-1">
        <SkelBlock className="h-2.5 w-24" />
        <SkelBlock className="h-8 w-56 max-w-[80%]" />
        <SkelBlock className="h-3 w-72 max-w-full" />
      </div>
      <SkelBlock className="h-20 w-full" />
      <SkelBlock className="h-72 w-full" />
    </div>
  );
}
