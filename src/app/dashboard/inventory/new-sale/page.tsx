import { redirect } from "next/navigation";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/Button";
import { BackIcon } from "@/core/ui/icons";
import { listProducts } from "@/features/inventory/queries";
import { SaleCart, type CartProduct } from "@/features/inventory/components/SaleCart";

export default async function NewSalePage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; product?: string }>;
}) {
  const search = await searchParams;
  const ctx = await getSessionContext(resolveBranchParam(search));
  if (ctx.role !== "owner" && ctx.role !== "staff") redirect("/dashboard/inventory");
  if (!ctx.currentBranch) {
    return <div className="px-4 py-10 text-center text-sm text-mute">No branch to sell from yet.</div>;
  }
  const branch = ctx.currentBranch;

  const supabase = await createClient();
  const products = await withTransientRetry(
    supabase,
    (client) => listProducts(client, ctx.organization.id, branch.id, "active"),
    "dashboard/inventory/new-sale",
  );
  const sellable: CartProduct[] = products
    .filter((product) => product.sellable_stock > 0)
    .map((product) => ({
      id: product.id,
      name: product.name,
      code: product.product_code,
      sellable: product.sellable_stock,
      priceMinor: product.selling_price_minor,
      costMinor: product.average_cost_minor,
      gstPercent: product.gst_enabled && product.gst_percent !== null ? product.gst_percent : null,
    }));
  const initial = search.product && sellable.some((product) => product.id === search.product) ? search.product : null;

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:gap-6 md:px-8 md:py-8">
      <Button variant="text" icon={BackIcon} href={`/dashboard/inventory?branch=${branch.id}`} className="self-start">
        Inventory
      </Button>
      <PageHeader
        eyebrow="Operations"
        title="New sale"
        subtitle="Add everything the customer is buying, take one payment, and get one invoice to print or share."
      />
      <SaleCart
        products={sellable}
        branchId={branch.id}
        currency={ctx.organization.default_currency}
        initialProductId={initial}
        showProfit={ctx.role === "owner"}
      />
    </div>
  );
}
