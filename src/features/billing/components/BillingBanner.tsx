import Link from "next/link";
import { billingNotice, type BillingAccess } from "@/features/billing/access";

/**
 * The one place a lapsing package is announced, on every dashboard screen.
 *
 * A plain Server Component — it needs no interactivity, and rendering it in
 * the layout means an owner cannot miss it by never visiting Settings.
 * Silent when there is nothing worth saying: a gym comfortably inside its
 * period is not nagged.
 *
 * Staff and trainers see the same warning but no renew link. They can't buy
 * a package (billing is owner-only), and a dead-end link would only send
 * them somewhere that refuses them — but they still need to know why the
 * dashboard has stopped accepting changes.
 */
export function BillingBanner({ access, role }: { access: BillingAccess; role: string }) {
  const notice = billingNotice(access);
  if (!notice) return null;

  const tone =
    notice.tone === "stop"
      ? "border-accent bg-accent/10 text-accent"
      : notice.tone === "warn"
        ? "border-accent bg-accent/8 text-accent"
        : "border-line bg-sand text-ink";

  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b-[1.5px] px-4 py-2.5 md:px-8 ${tone}`}>
      <p className="text-[12px] font-medium">{notice.message}</p>
      {role === "owner" ? (
        <Link
          href="/dashboard/billing"
          className="text-[12px] font-bold underline underline-offset-2"
        >
          {access.state === "trialing" ? "Choose a package" : "Renew now"}
        </Link>
      ) : null}
    </div>
  );
}
