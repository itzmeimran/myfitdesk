import { SkelBlock, SkelRows } from "@/features/dashboard/components/Skeleton";

export default function SaleInvoiceLoading() {
  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <div className="mx-auto flex w-full max-w-[680px] flex-col gap-4">
        <SkelBlock className="h-10 w-full" />
        <SkelBlock className="h-24 w-full" />
        <SkelRows count={4} />
      </div>
    </div>
  );
}
