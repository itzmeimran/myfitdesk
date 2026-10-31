import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { formatMinorRounded } from "@/core/money/format";
export async function AutoPayPriceBanner({ client, organizationId }: { client: SupabaseClient<Database>; organizationId: string }) {
  const { data } = await client.from("organization_subscriptions")
    .select("renewal_price_status, renewal_price_minor, renewal_currency").eq("organization_id", organizationId).maybeSingle();
  if (!data?.renewal_price_status || data.renewal_price_minor === null) return null;
  return <div className="border-b-[1.5px] border-accent bg-accent/8 px-4 py-3 text-[12px] text-accent">
    Your MyFitDesk renewal price changed to {formatMinorRounded(data.renewal_price_minor, data.renewal_currency ?? "INR")}. Action is required to continue automatic renewals.
    {" "}<Link className="font-bold underline" href="/dashboard/billing#autopay" prefetch={false}>Review in Billing</Link>
  </div>;
}
