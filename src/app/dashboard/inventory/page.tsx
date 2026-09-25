import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { listProducts, getInventoryDashboardStats, listBranchTransactions } from "@/features/inventory/queries";
import { InventoryBoard } from "@/features/inventory/components/InventoryBoard";
import { AddProductSheet } from "@/features/inventory/components/AddProductSheet";
import { PageHeader } from "@/components/PageHeader";
import { BTN_PRIMARY } from "@/core/ui/button-styles";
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
  const [products, stats, lastMovement] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        listProducts(client, ctx.organization.id, ctx.currentBranch!.id, "all"),
        getInventoryDashboardStats(client, ctx.organization.id, ctx.currentBranch!.id, timezone),
        // Just the newest ledger row, for the header's "last movement" line — the
        // branch-wide stock ledger this reuses is already paginated, so asking for
        // one row costs one bounded query rather than a new one.
        listBranchTransactions(client, ctx.organization.id, ctx.currentBranch!.id, null, 1, 1),
      ]),
    "dashboard/inventory",
  );

  const imageUrls = await getProductImageUrls(products);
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
        actions={isOwnerActions(ctx.role === "owner")}
      />
      <InventoryBoard
        products={products}
        imageUrls={imageUrls}
        stats={stats}
        monthLabel={monthLabel}
        currency={ctx.organization.default_currency}
        isOwner={ctx.role === "owner"}
        todayIso={todayIso}
        expiryHorizonIso={addDaysToIsoDate(todayIso, 30)}
        branchSuffix={branchSuffix}
      />
    </div>
  );
}

function isOwnerActions(isOwner: boolean) {
  // Only an owner can create a product (`createProduct` re-checks the role
  // server-side either way), so a staff member gets a header with no actions
  // rather than a button that would be refused.
  return isOwner ? <AddProductSheet label="Add product" className={BTN_PRIMARY} /> : null;
}
