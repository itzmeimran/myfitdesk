import { notFound } from "next/navigation";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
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
  const [product, transactions] = await Promise.all([
    getProduct(supabase, ctx.organization.id, ctx.currentBranch.id, productId),
    listProductTransactions(supabase, ctx.organization.id, ctx.currentBranch.id, productId),
  ]);

  if (!product) notFound();

  const [imageUrl, receiptUrls] = await Promise.all([
    getProductImageUrl(product.image_path),
    getExpenseReceiptUrls(
      supabase,
      ctx.organization.id,
      transactions.map((transaction) => ({
        id: String(transaction.id),
        receipt_path: transaction.detail?.receipt_path ?? null,
      })),
    ),
  ]);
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
