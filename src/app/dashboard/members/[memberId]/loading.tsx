import { SkelBlock, SkelBlockDark, SkelRows, SkelTileGrid } from "@/features/dashboard/components/Skeleton";

// Shaped to match the real page (page.tsx) section-for-section — the dark
// header card with its avatar/name/status-badge/phone-row, the detail grid,
// the action buttons, the ID card row, and payment history — rather than a
// generic block/row skeleton that bears no resemblance to what replaces it
// and causes a layout jump once the real content lands.
export default function MemberDetailLoading() {
  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <SkelBlock className="h-2.5 w-1/4" />

      <div className="relative flex flex-col gap-4 bg-ink p-4 md:p-5">
        <div className="absolute right-3 top-3 md:right-4 md:top-4">
          <SkelBlockDark className="h-4 w-16" />
        </div>
        <div className="flex items-center gap-3 pr-20 md:pr-28">
          <SkelBlockDark className="h-14 w-14 flex-shrink-0 rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <SkelBlockDark className="h-5 w-2/5" />
            <SkelBlockDark className="h-2.5 w-3/5" />
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <SkelBlockDark className="h-10 w-28" />
          <SkelBlockDark className="h-10 w-24" />
        </div>
      </div>

      <SkelTileGrid />

      <div className="flex flex-col gap-2.5">
        <SkelBlock className="h-11 w-full" />
        <div className="flex gap-2">
          <SkelBlock className="h-[46px] flex-1" />
          <SkelBlock className="h-[46px] flex-1" />
        </div>
        <SkelBlock className="h-9 w-full" />
      </div>

      <div className="flex w-fit items-center gap-3 border-[1.5px] border-line p-2.5">
        <SkelBlock className="h-12 w-[72px] flex-shrink-0" />
        <div className="flex flex-col gap-1.5">
          <SkelBlock className="h-2 w-14" />
          <SkelBlock className="h-2.5 w-20" />
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        <SkelBlock className="h-2 w-1/3" />
        <SkelRows count={2} />
      </div>

      <div className="flex flex-col gap-2.5">
        <SkelBlock className="h-2 w-1/3" />
        <SkelRows count={3} />
      </div>
    </div>
  );
}
