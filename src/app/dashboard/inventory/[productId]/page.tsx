import { notFound } from "next/navigation";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { getProduct, listProductTransactions, listProductBatches, listProductReturns } from "@/features/inventory/queries";
import { ProductDetailView } from "@/features/inventory/components/ProductDetailView";
import { getProductImageUrl } from "@/core/storage/product-image-storage";
import { getExpenseReceiptUrls } from "@/core/storage/expense-receipt-storage";

export default async function ProductDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ productId: string }>;
  searchParams: Promise<{ branch?: string; page?: string; pageSize?: string; refundPage?: string; refundPageSize?: string; historyType?: string; returnTo?: string }>;
}) {
  const { productId } = await params;
  const search = await searchParams;
  const page = Math.max(1, Math.min(100000, Number.parseInt(search.page ?? "1", 10) || 1));
  const pageSize = [25, 50, 100].includes(Number(search.pageSize)) ? Number(search.pageSize) : 25;
  const refundPage = Math.max(1, Math.min(100000, Number.parseInt(search.refundPage ?? "1", 10) || 1));
  const refundPageSize = [25, 50, 100].includes(Number(search.refundPageSize)) ? Number(search.refundPageSize) : 25;
  const historyType = ["purchase", "sale", "adjustment", "damaged", "expired", "return"].includes(search.historyType ?? "") ? search.historyType as "sale" : undefined;
  const ctx = await getSessionContext(resolveBranchParam(search));

  if (!ctx.currentBranch) {
    return <div className="px-4 py-10 text-center text-sm text-mute">No branch selected.</div>;
  }

  const supabase = await createClient();
  const [product, history, batches, refunds] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        getProduct(client, ctx.organization.id, ctx.currentBranch!.id, productId),
        listProductTransactions(client, ctx.organization.id, ctx.currentBranch!.id, productId, page, pageSize, historyType),
        listProductBatches(client, ctx.organization.id, ctx.currentBranch!.id, productId),
        listProductReturns(client, ctx.organization.id, ctx.currentBranch!.id, productId, refundPage, refundPageSize),
      ]),
    "dashboard/inventory/[productId]",
  );

  if (!product) notFound();

  const [imageUrl, receiptUrls] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        getProductImageUrl(product.image_path),
        getExpenseReceiptUrls(
          client,
          ctx.organization.id,
          history.rows.map((transaction) => ({
            id: String(transaction.id),
            receipt_path: transaction.detail?.receipt_path ?? null,
          })),
        ),
      ]),
    "dashboard/inventory/[productId]: images",
  );
  const branchSuffix = `?branch=${ctx.currentBranch.id}`;
  let listHref = `/dashboard/inventory${branchSuffix}`;
  if (search.returnTo?.startsWith("/dashboard/inventory?")) {
    const candidate = new URL(search.returnTo, "https://local.invalid");
    if (candidate.origin === "https://local.invalid" && candidate.pathname === "/dashboard/inventory" && candidate.searchParams.get("branch") === ctx.currentBranch.id) listHref = `${candidate.pathname}${candidate.search}`;
  }

  return (
    <div className="flex flex-col gap-6 px-4 py-6 md:px-8 md:py-9">
      <ProductDetailView
        product={product}
        imageUrl={imageUrl}
        transactions={history.rows}
        historyTotal={history.total}
        page={history.page}
        pageSize={pageSize}
        batches={batches}
        refunds={refunds}
        refundPage={refunds.page}
        refundPageSize={refundPageSize}
        listHref={listHref}
        receiptUrls={receiptUrls}
        isOwner={ctx.role === "owner"}
        canSell={ctx.role === "owner" || ctx.role === "staff"}
        branchSuffix={branchSuffix}
        timeZone={ctx.currentBranch.timezone}
      />
    </div>
  );
}
