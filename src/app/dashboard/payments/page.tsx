import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { listPaymentsForBranch } from "@/features/payments/queries";
import { confirmPayment, cancelPendingPayment } from "@/features/payments/actions";
import { ReceiptSheet } from "@/features/payments/components/ReceiptSheet";
import { getRevenueSummary } from "@/features/dashboard/queries";
import { formatMinor } from "@/core/money/format";
import { methodLabel } from "@/features/payments/method-label";
import { resolveBranchParam } from "@/core/navigation/branch-param";
<<<<<<< Updated upstream
import { listStaffMemberships } from "@/features/staff/queries";
import { displayName } from "@/core/text/display-name";
import { getPaymentGatewayIntegrationSummary } from "@/features/payment-gateway/queries";
=======
import { statusPillClass } from "@/core/ui/status-style";
>>>>>>> Stashed changes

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
  const [payments, revenue, staff, paymentGateway] = await Promise.all([
    listPaymentsForBranch(supabase, ctx.organization.id, ctx.currentBranch.id),
    getRevenueSummary(supabase, ctx.organization.id, ctx.currentBranch.id),
    listStaffMemberships(supabase, ctx.organization.id),
    getPaymentGatewayIntegrationSummary(supabase, ctx.organization.id),
  ]);
  const gatewayConnected = paymentGateway?.status === "connected";

  const memberIds = [...new Set(payments.map((p) => p.member_id))];
  const subscriptionIds = [...new Set(payments.map((p) => p.subscription_id).filter((id): id is string => !!id))];
  const [{ data: memberRows }, { data: subscriptionRows }] = await Promise.all([
    memberIds.length > 0
      ? supabase.from("members").select("id, first_name, last_name, phone_e164").in("id", memberIds)
      : Promise.resolve({ data: [] as { id: string; first_name: string; last_name: string | null; phone_e164: string | null }[] }),
    subscriptionIds.length > 0
      ? supabase.from("member_subscriptions").select("id, plan_name_snapshot").in("id", subscriptionIds)
      : Promise.resolve({ data: [] as { id: string; plan_name_snapshot: string }[] }),
  ]);
  const memberNames = new Map(
    (memberRows ?? []).map((m) => [m.id, `${m.first_name} ${m.last_name ?? ""}`.trim()]),
  );
  const memberPhones = new Map((memberRows ?? []).map((m) => [m.id, m.phone_e164]));
  const branchNamesById = new Map(ctx.branches.map((b) => [b.id, b.name]));
  const staffNamesById = new Map(
    staff.map((s) => [s.user_id, displayName({ firstName: s.first_name, lastName: s.last_name, email: s.email })]),
  );
  const planNamesBySubscriptionId = new Map((subscriptionRows ?? []).map((s) => [s.id, s.plan_name_snapshot]));

  const isOwner = ctx.role === "owner";

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <h1 className="font-display text-2xl tracking-[-0.025em]">Transactions</h1>

      <div className="flex gap-2.5 sm:max-w-sm">
        <div className="flex flex-1 flex-col gap-1 border-[1.5px] border-line p-2.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">Collected</span>
          <span className="font-display text-[17px] tracking-[-0.02em]">
            {formatMinor(revenue.collectedMinor, revenue.currency)}
          </span>
        </div>
        <div className="flex flex-1 flex-col gap-1 border-[1.5px] border-line p-2.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">Pending</span>
          <span className="font-display text-[17px] tracking-[-0.02em] text-accent">
            {formatMinor(revenue.pendingMinor, revenue.currency)}
          </span>
        </div>
      </div>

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
          {payments.map((p) => {
            const isPending = p.status === "pending_confirmation";
            const planName = p.subscription_id ? planNamesBySubscriptionId.get(p.subscription_id) : null;
            const title = planName ? `${planName} renewal` : `${methodLabel(p.method)} payment`;
            const subtitle = `${title} · ${new Date(p.paid_at).toLocaleDateString("en-GB", {
              day: "numeric",
              month: "short",
            })} · ${isPending ? "Awaiting" : methodLabel(p.method)}`;

            return (
              <ReceiptSheet
                key={p.id}
                className="flex w-full items-center gap-3 border-b border-line py-3 text-left hover:bg-sand/40"
                memberName={memberNames.get(p.member_id) ?? "Member"}
                memberPhone={memberPhones.get(p.member_id) ?? null}
                amountMinor={p.amount_minor}
                currency={p.currency}
                method={p.method}
                status={p.status}
                reference={p.reference}
                paidAt={p.paid_at}
                branchName={branchNamesById.get(p.branch_id) ?? null}
                collectedByName={p.recorded_by ? staffNamesById.get(p.recorded_by) ?? null : null}
                provider={p.provider}
                providerMetadata={p.provider_metadata}
                invoiceNumber={p.invoice_number}
                paymentLinkUrl={p.payment_link_url}
                gatewayConnected={gatewayConnected}
                paymentId={p.id}
                canConfirm={isOwner && isPending}
                confirmAction={confirmPayment}
                rejectAction={cancelPendingPayment}
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[13px] font-bold">
                    {memberNames.get(p.member_id) ?? "Member"}
                  </span>
                  <span className="text-[10.5px] text-mute">{subtitle}</span>
                </span>
                <span className="flex flex-shrink-0 flex-col items-end gap-0.5">
                  <span className={`text-[13px] font-bold ${isPending ? "text-accent" : ""}`}>
                    {formatMinor(p.amount_minor, p.currency)}
                  </span>
                  {isPending ? (
                    <span className="text-[9px] font-bold uppercase tracking-[0.08em] text-accent">Due</span>
                  ) : null}
                </span>
                <span className="flex-shrink-0 text-mute3">›</span>
              </ReceiptSheet>
<<<<<<< Updated upstream
            );
          })}
=======

              <div className="flex flex-shrink-0 items-center gap-2">
                <span
                  className={`px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ${statusPillClass(p.status)}`}
                >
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
>>>>>>> Stashed changes
        </div>
      )}
    </div>
  );
}
