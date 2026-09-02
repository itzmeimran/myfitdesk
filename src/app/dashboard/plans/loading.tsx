import { SkelBlock } from "@/features/dashboard/components/Skeleton";

export default function PlansLoading() {
  return (
    <div className="flex flex-col gap-5 px-4 py-5" aria-busy="true">
      <SkelBlock className="h-6 w-1/4" />
      {[0, 1, 2].map((i) => (
        <SkelBlock key={i} className="h-24 w-full" />
      ))}
    </div>
  );
}
