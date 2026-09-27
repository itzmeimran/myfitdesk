import { SkelBlock, SkelRows } from "@/features/dashboard/components/Skeleton";

export default function AuditLogLoading() {
  return (
    <div className="flex flex-col gap-6 px-4 py-6 md:gap-7 md:px-8 md:py-9" aria-busy="true">
      <SkelBlock className="h-11 w-2/3" />
      <SkelBlock className="h-24 w-full" />
      <SkelBlock className="h-11 w-full" />
      <SkelRows count={6} />
    </div>
  );
}
