import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { listProducts, getInventoryDashboardStats } from "@/features/inventory/queries";
import { InventoryBoard } from "@/features/inventory/components/InventoryBoard";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { addDaysToIsoDate } from "@/core/dates/add-days";
import { getProductImageUrls } from "@/core/storage/product-image-storage";

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));

  if (!ctx.currentBranch) {
    return <div className="px-4 py-10 text-center text-sm text-mute">No branch to list inventory for yet.</div>;
  }

  const supabase = await createClient();
  const timezone = ctx.currentBranch.timezone;
  const [products, stats] = await Promise.all([
    listProducts(supabase, ctx.organization.id, ctx.currentBranch.id, "all"),
    getInventoryDashboardStats(supabase, ctx.organization.id, ctx.currentBranch.id, timezone),
  ]);

  const imageUrls = await getProductImageUrls(products);
  const todayIso = todayIsoInTimeZone(timezone);
  const branchSuffix = `?branch=${ctx.currentBranch.id}`;

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <h1 className="font-display text-[22px] tracking-[-0.02em]">Inventory</h1>
      <InventoryBoard
        products={products}
        imageUrls={imageUrls}
        stats={stats}
        currency={ctx.organization.default_currency}
        isOwner={ctx.role === "owner"}
        todayIso={todayIso}
        expiryHorizonIso={addDaysToIsoDate(todayIso, 30)}
        branchSuffix={branchSuffix}
      />
    </div>
  );
}
