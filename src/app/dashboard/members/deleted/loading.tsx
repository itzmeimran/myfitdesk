import { SkelBlock, SkelRows } from "@/features/dashboard/components/Skeleton";

// P4.1: this route had no loading.tsx of its own — a nested segment falls
// back to the closest ancestor boundary during a transition, but that
// ancestor (dashboard/members/loading.tsx) renders a search-bar-shaped
// skeleton that doesn't match this page's back-link + plain list layout.
export default function DeletedMembersLoading() {
  return (
    <div className="flex flex-col gap-4 px-4 py-5 md:px-8 md:py-8" aria-busy="true">
      <SkelBlock className="h-4 w-24" />
      <SkelBlock className="h-7 w-40" />
      <SkelRows count={5} />
    </div>
  );
}
