import { notFound } from "next/navigation";
import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { getMemberById } from "@/features/members/queries";
import { listActivePlans, listSubscriptionsForMember } from "@/features/subscriptions/queries";
import { listPaymentsForMember } from "@/features/payments/queries";
import { SellMembershipSheet } from "@/features/subscriptions/components/SellMembershipSheet";
import { RecordPaymentSheet } from "@/features/payments/components/RecordPaymentSheet";
import { ReceiptSheet } from "@/features/payments/components/ReceiptSheet";
import { RemindSheet } from "@/features/members/components/RemindSheet";
import { formatMinor } from "@/core/money/format";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { statusPillClass } from "@/core/ui/status-style";

export default async function MemberDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ memberId: string }>;
  searchParams: Promise<{ branch?: string }>;
}) {
  const { memberId } = await params;
  const branchParam = resolveBranchParam(await searchParams);
  const ctx = await getSessionContext(branchParam);

  if (!ctx.currentBranch) {
    notFound();
  }

  const supabase = await createClient();
  const member = await getMemberById(supabase, ctx.organization.id, memberId);
  if (!member) {
    notFound();
  }

  const [plans, subscriptions, payments] = await Promise.all([
    listActivePlans(supabase, ctx.organization.id, ctx.currentBranch.gym_id),
    listSubscriptionsForMember(supabase, ctx.organization.id, memberId),
    listPaymentsForMember(supabase, ctx.organization.id, memberId),
  ]);
  const lifetimeValueMinor = payments
    .filter((p) => p.status === "succeeded")
    .reduce((sum, p) => sum + p.amount_minor, 0);
  const ltvCurrency = payments[0]?.currency ?? ctx.organization.default_currency;
  const memberName = `${member.first_name} ${member.last_name ?? ""}`.trim();
  const currentSub = subscriptions.find((s) => s.status === "active") ?? null;

  return (
    <div className="flex flex-col gap-5 px-4 py-5">
      <div className="flex flex-col gap-1">
        <Link
          href={ctx.currentBranch ? `/dashboard/members?branch=${ctx.currentBranch.id}` : "/dashboard/members"}
          className="text-[11px] font-bold text-mute transition-colors hover:text-ink"
        >
          ← Members
        </Link>
        <h1 className="font-display text-xl tracking-[-0.02em]">{memberName}</h1>
        <span className="text-[11.5px] text-mute">
          {member.phone_e164 ?? "no phone"} · {member.email ?? "no email"} ·{" "}
          <span className="font-bold uppercase tracking-[0.08em]">{member.status}</span>
        </span>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
          Memberships
        </span>
        {subscriptions.length === 0 ? (
          <p className="border-[1.5px] border-line px-4 py-6 text-center text-[12px] text-mute">
            No memberships sold yet.
          </p>
        ) : (
          <div className="flex flex-col">
            {subscriptions.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-3 border-b border-line py-2.5">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-[13px] font-bold">{s.plan_name_snapshot}</span>
                  <span className="text-[10.5px] text-mute">
                    {s.start_date} → {s.end_date}
                  </span>
                </div>
                <div className="flex flex-shrink-0 flex-col items-end gap-0.5">
                  <span className="text-[12px] font-bold">
                    {formatMinor(s.agreed_price_minor, s.currency)}
                  </span>
                  <span
                    className={`px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] ${statusPillClass(s.status)}`}
                  >
                    {s.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <SellMembershipSheet
          memberId={member.id}
          plans={plans}
          label={currentSub ? `Extend ${currentSub.plan_name_snapshot}` : "Sell a membership"}
          variant="primary"
        />
        <div className="flex gap-2">
          <RemindSheet name={memberName} phone={member.phone_e164} />
          <RecordPaymentSheet memberId={member.id} subscriptions={subscriptions} />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
          Payments
        </span>
        {payments.length === 0 ? (
          <p className="border-[1.5px] border-line px-4 py-6 text-center text-[12px] text-mute">
            No payments recorded yet.
          </p>
        ) : (
          <>
            <div className="flex flex-col">
              {payments.map((p) => {
                const coveringSub = p.subscription_id
                  ? subscriptions.find((s) => s.id === p.subscription_id)
                  : null;
                return (
                  <ReceiptSheet
                    key={p.id}
                    className="flex items-center justify-between gap-3 border-b border-line py-2.5 text-left hover:bg-sand/40"
                    memberName={memberName}
                    amountMinor={p.amount_minor}
                    currency={p.currency}
                    method={p.method}
                    status={p.status}
                    reference={p.reference}
                    paidAt={p.paid_at}
                    covers={coveringSub ? `${coveringSub.start_date} – ${coveringSub.end_date}` : null}
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-[13px] font-bold">{formatMinor(p.amount_minor, p.currency)}</span>
                      <span className="text-[10.5px] text-mute">
                        {p.method} · {new Date(p.paid_at).toLocaleDateString("en-GB")}
                      </span>
                    </div>
                    <span
                      className={`flex-shrink-0 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] ${statusPillClass(p.status)}`}
                    >
                      {p.status.replace("_", " ")}
                    </span>
                  </ReceiptSheet>
                );
              })}
            </div>
            <div className="flex justify-between pt-1.5">
              <span className="text-[11.5px] text-mute">Lifetime value</span>
              <span className="text-[12.5px] font-bold">{formatMinor(lifetimeValueMinor, ltvCurrency)}</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
