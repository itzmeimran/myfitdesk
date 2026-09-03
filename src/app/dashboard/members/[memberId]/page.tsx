import { notFound } from "next/navigation";
import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { getMemberById } from "@/features/members/queries";
import { listActivePlans, listSubscriptionsForMember } from "@/features/subscriptions/queries";
import { listPaymentsForMember } from "@/features/payments/queries";
import { listStaffMemberships } from "@/features/staff/queries";
import { displayName } from "@/core/text/display-name";
import { methodLabel } from "@/features/payments/method-label";
import { getPaymentGatewayIntegrationSummary } from "@/features/payment-gateway/queries";
import { SellMembershipSheet } from "@/features/subscriptions/components/SellMembershipSheet";
import { RecordPaymentSheet } from "@/features/payments/components/RecordPaymentSheet";
import { PaymentHistoryList, type PaymentHistoryEntry } from "@/features/payments/components/PaymentHistoryList";
import { RemindSheet } from "@/features/members/components/RemindSheet";
import { formatMinor } from "@/core/money/format";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { statusPillClass } from "@/core/ui/status-style";

// `date`-only Postgres columns (no time component) — pin timeZone: "UTC" so
// formatting can't shift the day depending on the server's local offset.
function formatIsoDate(isoDate: string, withYear: boolean): string {
  return new Date(isoDate).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: withYear ? "numeric" : undefined,
    timeZone: "UTC",
  });
}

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

  const [plans, subscriptions, payments, staff, paymentGateway] = await Promise.all([
    listActivePlans(supabase, ctx.organization.id, ctx.currentBranch.gym_id),
    listSubscriptionsForMember(supabase, ctx.organization.id, memberId),
    listPaymentsForMember(supabase, ctx.organization.id, memberId),
    listStaffMemberships(supabase, ctx.organization.id),
    getPaymentGatewayIntegrationSummary(supabase, ctx.organization.id),
  ]);
  const branchNamesById = new Map(ctx.branches.map((b) => [b.id, b.name]));
  const staffNamesById = new Map(
    staff.map((s) => [s.user_id, displayName({ firstName: s.first_name, lastName: s.last_name, email: s.email })]),
  );
  const lifetimeValueMinor = payments
    .filter((p) => p.status === "succeeded")
    .reduce((sum, p) => sum + p.amount_minor, 0);
  const ltvCurrency = payments[0]?.currency ?? ctx.organization.default_currency;
  const memberName = `${member.first_name} ${member.last_name ?? ""}`.trim();
  const currentSub = subscriptions.find((s) => s.status === "active") ?? null;

  const initials =
    memberName
      .split(" ")
      .filter(Boolean)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "?";

  const joinedLabel = new Date(member.joined_on).toLocaleDateString("en-GB", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

  const daysLeft = currentSub
    ? Math.max(0, Math.round((new Date(currentSub.end_date).getTime() - new Date().getTime()) / 86_400_000))
    : null;
  const isExpiringSoon = daysLeft !== null && daysLeft <= 7;

  const periodLabel = currentSub
    ? `${formatIsoDate(currentSub.start_date, false)} – ${formatIsoDate(currentSub.end_date, true)}`
    : null;

  const extendLabel = currentSub
    ? `Extend ${currentSub.plan_name_snapshot} — ${formatMinor(currentSub.agreed_price_minor, currentSub.currency)}`
    : "Sell a membership";

  const paymentEntries: PaymentHistoryEntry[] = payments.map((p) => {
    const coveringSub = p.subscription_id ? subscriptions.find((s) => s.id === p.subscription_id) : null;
    return {
      id: p.id,
      title: coveringSub ? `${coveringSub.plan_name_snapshot} renewal` : `${methodLabel(p.method)} payment`,
      subtitle: `${new Date(p.paid_at).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })} · ${methodLabel(p.method)}`,
      amountMinor: p.amount_minor,
      currency: p.currency,
      method: p.method,
      status: p.status,
      reference: p.reference,
      paidAt: p.paid_at,
      covers: coveringSub
        ? `${formatIsoDate(coveringSub.start_date, false)} – ${formatIsoDate(coveringSub.end_date, true)}`
        : null,
      branchName: branchNamesById.get(p.branch_id) ?? null,
      collectedByName: p.recorded_by ? staffNamesById.get(p.recorded_by) ?? null : null,
      provider: p.provider,
      providerMetadata: p.provider_metadata,
      invoiceNumber: p.invoice_number,
      paymentLinkUrl: p.payment_link_url,
    };
  });

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <div className="flex flex-col gap-3">
        <Link
          href={`/dashboard/members?branch=${ctx.currentBranch.id}`}
          className="text-[11px] font-bold text-accent transition-colors hover:text-ink"
        >
          ← All members
        </Link>
        <div className="flex items-center gap-3">
          <span className="flex h-[60px] w-[60px] flex-shrink-0 items-center justify-center bg-ink text-[17px] font-bold text-hi">
            {initials}
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <h1 className="truncate font-display text-xl tracking-[-0.02em]">{memberName}</h1>
            <span className="text-[11.5px] text-mute">
              {member.phone_e164 ?? "no phone"} · member since {joinedLabel}
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-3.5 border-[1.5px] border-ink p-4">
        <div className="flex items-start justify-between gap-3">
          <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-mute">Current plan</span>
          {currentSub ? (
            <span
              className={`flex-shrink-0 px-2 py-1 text-[9.5px] font-bold uppercase tracking-[0.1em] ${
                isExpiringSoon ? "bg-accent/8 text-accent" : "bg-sand text-ink"
              }`}
            >
              {isExpiringSoon ? "Expiring" : currentSub.status}
            </span>
          ) : null}
        </div>

        {currentSub ? (
          <>
            <span className="font-display text-2xl tracking-[-0.02em]">{currentSub.plan_name_snapshot}</span>
            <span className="text-[12px] text-mute">
              {formatMinor(currentSub.agreed_price_minor, currentSub.currency)} · {ctx.currentBranch.name}
            </span>

            <div className="flex items-center justify-between border-t border-line pt-3">
              <span className="text-[11px] text-mute">Current period</span>
              <span className="text-[12.5px] font-bold">{periodLabel}</span>
            </div>

            <SellMembershipSheet memberId={member.id} plans={plans} label={extendLabel} variant="primary" />
            <div className="flex gap-2">
              <RemindSheet name={memberName} memberId={member.id} phone={member.phone_e164} />
              <SellMembershipSheet memberId={member.id} plans={plans} label="Change plan" variant="secondary" />
            </div>
          </>
        ) : (
<<<<<<< Updated upstream
          <>
            <p className="text-[12.5px] text-mute">No active membership.</p>
            <SellMembershipSheet memberId={member.id} plans={plans} label="Sell a membership" variant="primary" />
            <div className="flex gap-2">
              <RemindSheet name={memberName} memberId={member.id} phone={member.phone_e164} />
            </div>
          </>
=======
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
>>>>>>> Stashed changes
        )}
      </div>

      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2.5">
          <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">Payment history</span>
          <RecordPaymentSheet
            memberId={member.id}
            subscriptions={subscriptions}
            label="+ Record payment"
            variant="link"
          />
        </div>

        {paymentEntries.length === 0 ? (
          <p className="border-[1.5px] border-line px-4 py-6 text-center text-[12px] text-mute">
            No payments recorded yet.
          </p>
        ) : (
          <>
<<<<<<< Updated upstream
            <PaymentHistoryList
              entries={paymentEntries}
              memberName={memberName}
              memberPhone={member.phone_e164}
              gatewayConnected={paymentGateway?.status === "connected"}
            />
            <div className="flex items-center justify-between border-t border-line pt-2.5">
=======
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
>>>>>>> Stashed changes
              <span className="text-[11.5px] text-mute">Lifetime value</span>
              <span className="text-[12.5px] font-bold">{formatMinor(lifetimeValueMinor, ltvCurrency)}</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
