import { recordGymDownload } from "@/core/auth/gym-downloads";
import { withApiMonitoring } from "@/core/perf/api-monitor";
import type { NextRequest } from "next/server";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { getExpenseReceiptUrl } from "@/core/storage/expense-receipt-storage";

/**
 * Opens an expense receipt. The signed URL is minted HERE, on the request
 * that actually opens the file, and answered as a no-store redirect — never
 * embedded in a rendered page. A URL baked into the Expenses page at render
 * time starts its 10-minute clock then, so it is already expired for anyone
 * who leaves the page open, restores it from bfcache or the Router Cache, or
 * copies the link, which is what surfaced as R2's `ExpiredRequest`.
 */
async function handleGET(
  request: NextRequest,
  { params }: { params: Promise<{ expenseId: string }> },
) {
  const { expenseId } = await params;
  const ctx = await getSessionContext(request.nextUrl.searchParams.get("branch") ?? undefined);
  if (ctx.role !== "owner") return new Response("Owner-only.", { status: 403 });

  const supabase = await createClient();
  const { data: expense } = await supabase
    .from("expenses")
    .select("receipt_path")
    .eq("id", expenseId)
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();
  if (!expense?.receipt_path) return new Response("No receipt on file.", { status: 404 });

  const url = await getExpenseReceiptUrl(supabase, ctx.organization.id, expense.receipt_path);
  if (!url) return new Response("Couldn't open this receipt.", { status: 502 });

  await recordGymDownload(ctx.organization.id, "expenses/receipt", expenseId);
  return new Response(null, {
    status: 302,
    headers: { Location: url, "Cache-Control": "no-store, max-age=0" },
  });
}

export const GET = withApiMonitoring(handleGET);
