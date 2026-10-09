import { inventoryView } from "@/features/inventory/view";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { listProducts, getInventoryDashboardStats, listBranchTransactions } from "@/features/inventory/queries";
import { InventoryBoard } from "@/features/inventory/components/InventoryBoard";
import { AddProductSheet } from "@/features/inventory/components/AddProductSheet";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/Button";
import { SaleIcon } from "@/core/ui/icons";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { getProductImageUrls } from "@/core/storage/product-image-storage";

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const search = await searchParams;
  const ctx = await getSessionContext(resolveBranchParam(search));

  if (!ctx.currentBranch) {
    return <div className="px-4 py-10 text-center text-sm text-mute">No branch to list inventory for yet.</div>;
  }

  const supabase = await createClient();
  const timezone = ctx.currentBranch.timezone;
  const [products, stats, lastMovement] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        listProducts(client, ctx.organization.id, ctx.currentBranch!.id, "all"),
        getInventoryDashboardStats(client, ctx.organization.id, ctx.currentBranch!.id),
        // Just the newest ledger row, for the header's "last movement" line — the
        // branch-wide stock ledger this reuses is already paginated, so asking for
        // one row costs one bounded query rather than a new one.
        listBranchTransactions(client, ctx.organization.id, ctx.currentBranch!.id, null, 1, 1),
      ]),
    "dashboard/inventory",
  );

  const view = inventoryView(products, search);
  const imageUrls = await getProductImageUrls(view.products);
  const todayIso = todayIsoInTimeZone(timezone);
  const branchSuffix = `?branch=${ctx.currentBranch.id}`;

  const monthLabel = new Date(`${todayIso.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const lastMovementAt = lastMovement.rows[0]?.created_at ?? null;
  const summary = [
    `${stats.totalProducts} product${stats.totalProducts === 1 ? "" : "s"}`,
    `${stats.totalQuantity.toLocaleString("en-IN")} unit${stats.totalQuantity === 1 ? "" : "s"} on hand`,
    lastMovementAt
      ? `last movement ${new Date(lastMovementAt).toLocaleString("en-IN", {
          day: "numeric",
          month: "short",
          hour: "numeric",
          minute: "2-digit",
          timeZone: timezone,
        })}`
      : "no stock movements yet",
  ].join(" · ");

  return (
    <div className="flex flex-col gap-6 px-4 py-6 md:gap-7 md:px-8 md:py-9">
      <PageHeader
        eyebrow="Operations"
        title="Inventory"
        subtitle={summary}
        actions={ctx.role === "owner" || ctx.role === "staff" ? <div className="flex flex-wrap items-center gap-2.5"><Button variant="primary" icon={SaleIcon} href={`/dashboard/inventory/new-sale${branchSuffix}`}>New sale</Button>{ctx.role === "owner" ? <AddProductSheet branchId={ctx.currentBranch.id} label="Add product" variant="secondary" /> : null}</div> : null}
      />
      <InventoryBoard
        view={view}
        imageUrls={imageUrls}
        stats={stats}
        monthLabel={monthLabel}
        currency={ctx.organization.default_currency}
        isOwner={ctx.role === "owner"}
        todayIso={todayIso}
        branchSuffix={branchSuffix}
      />
    </div>
  );
}
