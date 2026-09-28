import { SkelBlock, SkelTileGrid, SkelRows } from "@/features/dashboard/components/Skeleton";
import { WHATSAPP_TABS } from "@/features/whatsapp/tab-nav";

export default function WhatsAppLoading() {
  return (
    <div className="flex flex-col gap-6 px-4 py-6 md:px-8 md:py-9">
      {/* No `w-full` here, to match NavTabs' own fix (@/components/Tabs) —
          `w-full` resolves against this div's *padded* parent, while the
          negative margin only shifts position, so the two together left the
          skeleton bar short on the right at desktop (and made it snap
          sideways the moment the real, correctly full-width tab bar took
          over). `self-stretch` + auto width breaks out symmetrically. */}
      <div className="grid grid-cols-4 gap-1 self-stretch bg-ink p-1 -mx-4 -mt-6 md:-mx-8 md:-mt-9">
        {WHATSAPP_TABS.map((tab) => (
          <SkelBlock key={tab.id} className="h-8 w-full bg-inkline" />
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <SkelBlock className="h-2 w-24" />
        <SkelBlock className="h-7 w-64" />
      </div>
      <SkelBlock className="h-24 w-full" />
      <SkelTileGrid />
      <SkelRows count={5} />
    </div>
  );
}
