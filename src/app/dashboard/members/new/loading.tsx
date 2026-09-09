import { SkelBlock, SkelForm } from "@/features/dashboard/components/Skeleton";

export default function NewMemberLoading() {
  return (
    <div className="flex flex-col gap-4 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <SkelBlock className="h-4 w-24" />
      <SkelBlock className="h-7 w-44" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start">
        <div className="flex flex-col gap-4">
          <SkelForm />
          <SkelForm />
        </div>
        <SkelForm />
      </div>
    </div>
  );
}
