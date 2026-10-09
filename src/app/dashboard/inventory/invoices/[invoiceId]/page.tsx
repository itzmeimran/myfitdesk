import { notFound, redirect } from "next/navigation";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { Button } from "@/components/Button";
import { BackIcon, SaleIcon } from "@/core/ui/icons";
import { getSaleInvoice } from "@/features/inventory/invoice-queries";
import { InvoiceDocument } from "@/features/inventory/components/InvoiceDocument";
import { InvoiceActions } from "@/features/inventory/components/InvoiceActions";

export default async function SaleInvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ invoiceId: string }>;
  searchParams: Promise<{ branch?: string }>;
}) {
  const { invoiceId } = await params;
  const search = await searchParams;
  const ctx = await getSessionContext(resolveBranchParam(search));
  if (ctx.role !== "owner" && ctx.role !== "staff") redirect("/dashboard/inventory");
  if (!/^[0-9a-f-]{36}$/i.test(invoiceId)) notFound();

  const supabase = await createClient();
  const view = await withTransientRetry(
    supabase,
    (client) => getSaleInvoice(client, ctx.organization, invoiceId),
    "dashboard/inventory/invoices/[invoiceId]",
  );
  if (!view) notFound();

  const branchSuffix = ctx.currentBranch ? `?branch=${ctx.currentBranch.id}` : "";

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <div className="mx-auto flex w-full max-w-[680px] flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button variant="text" icon={BackIcon} href={`/dashboard/inventory${branchSuffix}`}>
            Inventory
          </Button>
          <Button variant="secondary" size="sm" icon={SaleIcon} href={`/dashboard/inventory/new-sale${branchSuffix}`}>
            New sale
          </Button>
        </div>
        <InvoiceActions view={view} />
      </div>
      <InvoiceDocument view={view} />
    </div>
  );
}
