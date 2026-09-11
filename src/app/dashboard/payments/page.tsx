import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { listPaymentsForBranch } from "@/features/payments/queries";
import { confirmPayment, cancelPendingPayment, refundPayment } from "@/features/payments/actions";
import { ReceiptSheet } from "@/features/payments/components/ReceiptSheet";
import { getRevenueSummary, EMPTY_REVENUE } from "@/features/dashboard/queries";
import { canSeeFinancialReports } from "@/core/auth/permissions";
import { formatMinor } from "@/core/money/format";
import { methodLabel } from "@/features/payments/method-label";
import { paymentDateLabel, differsByDay } from "@/features/payments/format-payment-date";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { NextPageIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { listStaffDirectory } from "@/features/staff/queries";
import { realName } from "@/core/text/display-name";
import { getPaymentGatewayIntegrationSummary } from "@/features/payment-gateway/queries";
import { RealtimeRefresher } from "@/components/RealtimeRefresher";
import { AddPaymentGlobalSheet } from "@/features/payments/components/AddPaymentGlobalSheet";
import { MembersPager } from "@/features/members/components/MembersPager";

const PAGE_SIZES = [10, 25, 50, 100];

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; page?: string; pageSize?: string; dues?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await getSessionContext(resolveBranchParam(sp));

  if (!ctx.currentBranch) {
    return (
      <div className="px-4 py-10 text-center text-sm text-mute">
        No branch to list payments for yet.
      </div>
    );
  }

  const pageSize = PAGE_SIZES.includes(Number(sp.pageSize)) ? Number(sp.pageSize) : 25;
  const page = Math.max(1, Number(sp.page) || 1);
  // "Chase dues" (P3.3): a dedicated view of only what's still awaiting
  // confirmation, not the full transaction history with a badge on a few
  // rows. `duesOnly` is threaded into the query itself (see
  // listPaymentsForBranch) rather than filtered from an already-fetched
  // page, so pagination and the "N payments" count both reflect the
  // filtered set, not the whole branch.
  const duesOnly = sp.dues === "1";

  const supabase = await createClient();
  // P0.2: the Collected/Pending summary tiles are financial reporting —
  // owner-only. The transaction list itself stays available to staff, who
  // need it to record and reconcile payments; RLS (migration 0025) is what
  // actually enforces both halves.
  const showFinancials = canSeeFinancialReports(ctx.role);
  const tz = ctx.currentBranch.timezone;
  const [{ payments, total }, revenue, staff, paymentGateway] = await Promise.all([
    listPaymentsForBranch(supabase, ctx.organization.id, ctx.currentBranch.id, page, pageSize, duesOnly),
    showFinancials
      ? getRevenueSummary(supabase, ctx.organization.id, ctx.currentBranch.id, tz)
      : Promise.resolve(EMPTY_REVENUE),
    listStaffDirectory(supabase, ctx.organization.id),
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
      ? supabase.from("member_subscriptions").select("id, plan_name_snapshot, end_date").in("id", subscriptionIds)
      : Promise.resolve({ data: [] as { id: string; plan_name_snapshot: string; end_date: string }[] }),
  ]);
  const memberNames = new Map(
    (memberRows ?? []).map((m) => [m.id, `${m.first_name} ${m.last_name ?? ""}`.trim()]),
  );
  const memberPhones = new Map((memberRows ?? []).map((m) => [m.id, m.phone_e164]));
  const branchNamesById = new Map(ctx.branches.map((b) => [b.id, b.name]));
  const staffNamesById = new Map(
    staff.map((s) => [s.user_id, realName({ firstName: s.first_name, lastName: s.last_name })]),
  );
  const planNamesBySubscriptionId = new Map((subscriptionRows ?? []).map((s) => [s.id, s.plan_name_snapshot]));
  const planEndDateBySubscriptionId = new Map((subscriptionRows ?? []).map((s) => [s.id, s.end_date]));

  const isOwner = ctx.role === "owner";

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <RealtimeRefresher table="payments" filter={`branch_id=eq.${ctx.currentBranch.id}`} />
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-2xl tracking-[-0.025em]">
            {duesOnly ? "Outstanding dues" : "Transactions"}
          </h1>
          {duesOnly ? (
            <Link
              href={`/dashboard/payments?branch=${ctx.currentBranch.id}`}
              className="text-[11px] font-bold text-accent"
            >
              ← All transactions
            </Link>
          ) : null}
        </div>
        <AddPaymentGlobalSheet />
      </div>

      {showFinancials ? (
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
      ) : (
        // Staff see only the payments they recorded (migration 0025), so a
        // "Collected" total here would be a fraction of the branch's real
        // takings shown as if it were the whole. Say what the list is
        // instead of showing a number that means something else.
        <p className="border-[1.5px] border-line p-2.5 text-[11px] leading-relaxed text-mute sm:max-w-sm">
          Payments you recorded. Branch totals are visible to the gym owner.
        </p>
      )}

      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        {total} payment{total === 1 ? "" : "s"}
      </span>

      {payments.length === 0 ? (
        <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
          <span className="font-display text-base">
            {duesOnly ? "Nothing outstanding" : "No payments yet"}
          </span>
          <p className="text-[12px] text-mute">
            {duesOnly
              ? "Every UPI payment on this branch has been confirmed or rejected."
              : "Record one from a member's page."}
          </p>
        </div>
      ) : (
        <div className="flex flex-col">
          {payments.map((p) => {
            const isPending = p.status === "pending_confirmation";
            const planName = p.subscription_id ? planNamesBySubscriptionId.get(p.subscription_id) : null;
            const title = planName ? `${planName} renewal` : `${methodLabel(p.method)} payment`;
            const paymentDay = paymentDateLabel(p.paid_at, tz);
            // "(recorded X)" only when the entry date genuinely differs from
            // the payment date — the common case (recorded the same day) is
            // just the one date, matching the pre-existing row shape.
            const dateSegment = differsByDay(p.paid_at, p.created_at, tz)
              ? `${paymentDay} (recorded ${paymentDateLabel(p.created_at, tz)})`
              : paymentDay;
            const subtitle = `${title} · ${dateSegment} · ${isPending ? "Awaiting" : methodLabel(p.method)}`;

            return (
              <ReceiptSheet
                key={p.id}
                className="flex w-full items-center gap-3 border-b border-line py-3 text-left transition-colors hover:bg-sand/40"
                memberName={memberNames.get(p.member_id) ?? "Member"}
                memberPhone={memberPhones.get(p.member_id) ?? null}
                amountMinor={p.amount_minor}
                currency={p.currency}
                method={p.method}
                status={p.status}
                reference={p.reference}
                paidAt={p.paid_at}
                createdAt={p.created_at}
                timeZone={tz}
                branchName={branchNamesById.get(p.branch_id) ?? null}
                collectedByName={p.recorded_by ? staffNamesById.get(p.recorded_by) ?? null : null}
                provider={p.provider}
                providerMetadata={p.provider_metadata}
                invoiceNumber={p.invoice_number}
                baseAmountMinor={p.base_amount_minor}
                gstPercent={p.gst_percent}
                gstAmountMinor={p.gst_amount_minor}
                paymentLinkUrl={p.payment_link_url}
                gatewayConnected={gatewayConnected}
                paymentId={p.id}
                canConfirm={isOwner && isPending}
                confirmAction={confirmPayment}
                rejectAction={cancelPendingPayment}
                canRefund={isOwner}
                refundAction={refundPayment}
                gymName={ctx.organization.name}
                gymLogoUrl={ctx.organization.logo_url}
                gymContactPhone={ctx.organization.contact_phone}
                gymContactEmail={ctx.organization.contact_email}
                gymAddressLine={ctx.organization.address_line}
                gymCity={ctx.organization.city}
                gymState={ctx.organization.state}
                gymPostalCode={ctx.organization.postal_code}
                gymCountry={ctx.organization.country}
                planName={planName ?? null}
                nextExpiryOn={p.subscription_id ? planEndDateBySubscriptionId.get(p.subscription_id) ?? null : null}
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
                <NextPageIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute3" aria-hidden />
              </ReceiptSheet>
            );
          })}
        </div>
      )}

      <MembersPager total={total} page={page} pageSize={pageSize} unit="payments" pageSizes={PAGE_SIZES} />
    </div>
  );
}
