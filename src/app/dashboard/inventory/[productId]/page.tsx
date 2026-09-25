import { notFound } from "next/navigation";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { getProduct, listProductTransactions } from "@/features/inventory/queries";
import { ProductDetailView } from "@/features/inventory/components/ProductDetailView";
import { getProductImageUrl } from "@/core/storage/product-image-storage";
import { getExpenseReceiptUrls } from "@/core/storage/expense-receipt-storage";

export default async function ProductDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ productId: string }>;
  searchParams: Promise<{ branch?: string }>;
}) {
  const { productId } = await params;
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));

  if (!ctx.currentBranch) {
    return <div className="px-4 py-10 text-center text-sm text-mute">No branch selected.</div>;
  }

  const supabase = await createClient();
  const [product, transactions] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        getProduct(client, ctx.organization.id, ctx.currentBranch!.id, productId),
        listProductTransactions(client, ctx.organization.id, ctx.currentBranch!.id, productId),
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
          transactions.map((transaction) => ({
            id: String(transaction.id),
            receipt_path: transaction.detail?.receipt_path ?? null,
          })),
        ),
      ]),
    "dashboard/inventory/[productId]: images",
  );
  const branchSuffix = `?branch=${ctx.currentBranch.id}`;

  return (
    <div className="flex flex-col gap-6 px-4 py-6 md:px-8 md:py-9">
      <ProductDetailView
        product={product}
        imageUrl={imageUrl}
        transactions={transactions}
        receiptUrls={receiptUrls}
        isOwner={ctx.role === "owner"}
        canSell={ctx.role === "owner" || ctx.role === "staff"}
        branchSuffix={branchSuffix}
        timeZone={ctx.currentBranch.timezone}
      />
    </div>
  );
}
