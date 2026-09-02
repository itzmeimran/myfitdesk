import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { listPaymentsForBranch } from "@/features/payments/queries";
import { confirmPayment, cancelPendingPayment } from "@/features/payments/actions";
import { formatMinor } from "@/core/money/format";
import { resolveBranchParam } from "@/core/navigation/branch-param";

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));

  if (!ctx.currentBranch) {
    return (
      <div className="px-4 py-10 text-center text-sm text-mute">
        No branch to list payments for yet.
      </div>
    );
  }

  const supabase = await createClient();
  const payments = await listPaymentsForBranch(supabase, ctx.organization.id, ctx.currentBranch.id);
  const isOwner = ctx.role === "owner";

  return (
    <div className="flex flex-col gap-5 px-4 py-5">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        {payments.length} payment{payments.length === 1 ? "" : "s"}
      </span>

      {payments.length === 0 ? (
        <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
          <span className="font-display text-base">No payments yet</span>
          <p className="text-[12px] text-mute">
            Record one from a member&apos;s page.
          </p>
        </div>
      ) : (
        <div className="flex flex-col">
          {payments.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-3 border-b border-line py-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <Link
                  href={
                    ctx.currentBranch
                      ? `/dashboard/members/${p.member_id}?branch=${ctx.currentBranch.id}`
                      : `/dashboard/members/${p.member_id}`
                  }
                  className="text-[13px] font-bold transition-colors hover:text-accent hover:underline"
                >
                  {formatMinor(p.amount_minor, p.currency)}
                </Link>
                <span className="text-[10.5px] text-mute">
                  {p.method} {p.reference ? `· ${p.reference}` : ""} ·{" "}
                  {new Date(p.paid_at).toLocaleDateString("en-GB")}
                </span>
              </div>

              <div className="flex flex-shrink-0 items-center gap-2">
                <span className="bg-sand px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] text-ink">
                  {p.status.replace("_", " ")}
                </span>

                {p.status === "pending_confirmation" && isOwner ? (
                  <>
                    <form action={confirmPayment}>
                      <input type="hidden" name="paymentId" value={p.id} />
                      <button
                        type="submit"
                        className="border-[1.5px] border-ink bg-ink px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-hi transition hover:bg-hi hover:text-ink active:scale-[0.97]"
                      >
                        Confirm
                      </button>
                    </form>
                    <form action={cancelPendingPayment}>
                      <input type="hidden" name="paymentId" value={p.id} />
                      <button
                        type="submit"
                        className="border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-accent hover:text-accent active:scale-[0.97]"
                      >
                        Reject
                      </button>
                    </form>
                  </>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
