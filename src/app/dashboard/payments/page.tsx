import Link from "next/link";
import { EmptyState } from "@/components/EmptyState";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { listPaymentsForBranch, type PaymentRow } from "@/features/payments/queries";
import { resolveAutoNotificationState } from "@/features/whatsapp/auto-notifications";
import { listAutoReceiptStatuses } from "@/features/whatsapp/queries";
import { confirmPayment, cancelPendingPayment, refundPayment } from "@/features/payments/actions";
import { ReceiptSheet } from "@/features/payments/components/ReceiptSheet";
import { TransactionsList, type TransactionItem } from "@/features/payments/components/TransactionsList";
import { getRevenueSummary, EMPTY_REVENUE } from "@/features/dashboard/queries";
import { canSeeFinancialReports } from "@/core/auth/permissions";
import { formatMinor } from "@/core/money/format";
import { methodLabel } from "@/features/payments/method-label";
import { paymentDateLabel, differsByDay } from "@/features/payments/format-payment-date";
import { resolvePaymentDateFilter } from "@/features/payments/payment-date-filter";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { NextPageIcon, ExportIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { listStaffDirectory } from "@/features/staff/queries";
import { MethodFilterSelect, DateRangeFilterSelect } from "@/features/payments/components/PaymentsFilterSelects";
import { realName } from "@/core/text/display-name";
import { getPaymentGatewayIntegrationSummary } from "@/features/payment-gateway/queries";
import { RealtimeRefresher } from "@/components/RealtimeRefresher";
import { AddPaymentGlobalSheet } from "@/features/payments/components/AddPaymentGlobalSheet";
import { MembersPager } from "@/features/members/components/MembersPager";
import { PageHeader } from "@/components/PageHeader";
import { KpiBand } from "@/components/KpiBand";
import { BTN_PRIMARY, BTN_SECONDARY } from "@/core/ui/button-styles";

const PAGE_SIZES = [10, 25, 50, 100];

/** The design's method filter. `null` is "All"; every other value is a real
 * `payments.method` and is applied in the query, not in the browser. */
const METHOD_FILTERS: { value: PaymentRow["method"] | null; label: string }[] = [
  { value: null, label: "All" },
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "upi", label: "UPI" },
  { value: "bank_transfer", label: "Bank" },
];

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{
    branch?: string;
    page?: string;
    pageSize?: string;
    dues?: string;
    method?: string;
    range?: string;
    from?: string;
    to?: string;
  }>;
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

  // trainer-roles audit #4: payments_select (0025) already returns nothing
  // for a trainer, and the nav link is hidden — this is the direct-URL case,
  // matching the pattern Leads already uses for a role it shouldn't query
  // for at all, rather than running every query below just to render empty.
  if (ctx.role === "trainer") {
    return (
      <div className="px-4 py-10 text-center text-sm text-mute">
        You do not have access to payments.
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
  const method =
    METHOD_FILTERS.find((m) => m.value !== null && m.value === sp.method)?.value ?? null;
  // "Today" is the default range, not a choice the page waits for — an
  // unfiltered Transactions list otherwise loads every payment the branch
  // has ever taken. `effectiveRange` is what both the dropdown and the
  // actual query treat as selected; picking "All time" writes `range=all`
  // explicitly (rather than clearing the param) precisely so it doesn't
  // fall back to this default on the next load.
  const effectiveRange = sp.range ?? "today";
  const dateFilter = resolvePaymentDateFilter(
    { range: effectiveRange, from: sp.from, to: sp.to },
    ctx.currentBranch.timezone,
    ctx.organization.week_start,
  );

  const supabase = await createClient();
  // P0.2: the Collected/Pending summary tiles are financial reporting —
  // owner-only. The transaction list itself stays available to staff, who
  // need it to record and reconcile payments; RLS (migration 0025) is what
  // actually enforces both halves.
  const showFinancials = canSeeFinancialReports(ctx.role);
  const tz = ctx.currentBranch.timezone;
  const branchId = ctx.currentBranch.id;
  const [{ payments, total }, revenue, staff, paymentGateway] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        listPaymentsForBranch(
          client,
          ctx.organization.id,
          branchId,
          page,
          pageSize,
          duesOnly,
          method,
          dateFilter ? { fromInstant: dateFilter.fromInstant, toInstant: dateFilter.toInstant } : null,
        ),
        showFinancials
          ? getRevenueSummary(client, ctx.organization.id, branchId, tz)
          : Promise.resolve(EMPTY_REVENUE),
        listStaffDirectory(client, ctx.organization.id),
        getPaymentGatewayIntegrationSummary(client, ctx.organization.id),
      ]),
    "dashboard/payments",
  );
  const gatewayConnected = paymentGateway?.status === "connected";

  const memberIds = [...new Set(payments.map((p) => p.member_id))];
  const subscriptionIds = [...new Set(payments.map((p) => p.subscription_id).filter((id): id is string => !!id))];
  // Whether automatic WhatsApp receipts are genuinely available for this gym,
  // and what happened to each of these payments' own receipt. Both resolved
  // server-side: the Receipt sheet only *renders* from them and never decides
  // on its own whether a receipt was handled.
  const [{ data: memberRows }, { data: subscriptionRows }, autoWhatsApp, autoReceiptStatuses] = await Promise.all([
    memberIds.length > 0
      ? supabase.from("members").select("id, first_name, last_name, phone_e164").in("id", memberIds)
      : Promise.resolve({ data: [] as { id: string; first_name: string; last_name: string | null; phone_e164: string | null }[] }),
    subscriptionIds.length > 0
      ? supabase
          .from("member_subscriptions")
          .select("id, plan_name_snapshot, end_date, agreed_price_minor")
          .in("id", subscriptionIds)
      : Promise.resolve({
          data: [] as { id: string; plan_name_snapshot: string; end_date: string; agreed_price_minor: number }[],
        }),
    resolveAutoNotificationState(supabase, ctx.organization.id),
    listAutoReceiptStatuses(supabase, ctx.organization.id, payments.map((p) => p.id)),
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

  // What's left to collect on each of these payments' own membership, so a
  // partial payment's receipt can show a real "Balance due" row rather than
  // just the amount this one transaction collected.
  const balanceDueBySubscriptionId = new Map(
    (
      await Promise.all(
        (subscriptionRows ?? []).map(async (s) => {
          const { data } = await supabase.rpc("subscription_paid_minor", { p_subscription_id: s.id });
          return [s.id, data ?? 0] as const;
        }),
      )
    ).map(([id, paid]) => {
      const agreed = (subscriptionRows ?? []).find((s) => s.id === id)?.agreed_price_minor ?? 0;
      return [id, Math.max(0, agreed - paid)] as const;
    }),
  );

  const isOwner = ctx.role === "owner";

  // Rendered here (a plain <Select> dropdown, navigating via the URL) but
  // handed to TransactionsList so it shares one row with that component's
  // search box, as the design lays it out.
  const methodFilterRow = <MethodFilterSelect method={method} />;

  // One row: the date-range dropdown on the left, the custom range form on
  // the right — wraps to stack (dropdown, then the custom form) on a
  // narrow/mobile viewport rather than squeezing both onto one unreadable
  // line.
  const dateFilterRow = (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <DateRangeFilterSelect range={effectiveRange} isCustom={sp.range === "custom"} />
        </div>
        <form
          action="/dashboard/payments"
          method="GET"
          className="grid w-full min-w-0 grid-cols-1 gap-2 sm:w-auto sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
        >
          <input type="hidden" name="branch" value={ctx.currentBranch.id} />
          {duesOnly ? <input type="hidden" name="dues" value="1" /> : null}
          {method ? <input type="hidden" name="method" value={method} /> : null}
          <input type="hidden" name="range" value="custom" />
          <label className="flex min-w-0 flex-col gap-1 text-[11px] text-mute">
            From
            <input
              type="date"
              name="from"
              defaultValue={sp.range === "custom" ? sp.from : undefined}
              max={sp.range === "custom" ? sp.to : undefined}
              className="min-h-[36px] w-full min-w-0 border-[1.5px] border-line bg-paper px-2 text-[12px] outline-none focus:border-ink"
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-[11px] text-mute">
            To
            <input
              type="date"
              name="to"
              defaultValue={sp.range === "custom" ? sp.to : undefined}
              min={sp.range === "custom" ? sp.from : undefined}
              className="min-h-[36px] w-full min-w-0 border-[1.5px] border-line bg-paper px-2 text-[12px] outline-none focus:border-ink"
            />
          </label>
          <button
            type="submit"
            className="flex min-h-[36px] w-full items-center justify-center border-[1.5px] border-ink bg-ink px-3.5 text-[11.5px] font-bold text-paper transition-colors hover:bg-paper hover:text-ink sm:w-auto"
          >
            Apply
          </button>
        </form>
      </div>
      {dateFilter?.wasReversed ? (
        <p className="text-[11px] text-mute">From/to were reversed — showing {dateFilter.fromIso} to {dateFilter.toIso}.</p>
      ) : null}
    </div>
  );

  const items: TransactionItem[] = payments.map((p) => {
    const isPending = p.status === "pending_confirmation";
    const memberName = memberNames.get(p.member_id) ?? "Member";
    const planName = p.subscription_id ? planNamesBySubscriptionId.get(p.subscription_id) : null;
    const title = planName ? `${planName} renewal` : `${methodLabel(p.method)} payment`;
    const paymentDay = paymentDateLabel(p.paid_at, tz);
    // "(recorded X)" only when the entry date genuinely differs from the
    // payment date — the common case (recorded the same day) is just the
    // one date, matching the pre-existing row shape.
    const dateSegment = differsByDay(p.paid_at, p.created_at, tz)
      ? `${paymentDay} (recorded ${paymentDateLabel(p.created_at, tz)})`
      : paymentDay;
    const subtitle = `${title} · ${dateSegment}${p.edited_at ? " · Edited" : ""}${p.status === "voided" ? " · Voided" : ""}`;

    return {
      id: p.id,
      search: `${memberName} ${title} ${methodLabel(p.method)}`.toLowerCase(),
      dayKey: dayKeyInZone(p.paid_at, tz),
      dayLabel: dayLabelInZone(p.paid_at, tz),
      amountMinor: p.amount_minor,
      currency: p.currency,
      node: (
        <ReceiptSheet
          className="flex w-full items-center gap-3.5 border-b border-line px-4 py-3.5 text-left transition-colors last:border-b-0 hover:bg-sand/50 md:px-5 lg:grid lg:grid-cols-[minmax(0,1fr)_132px_150px]"
          memberName={memberName}
          memberPhone={memberPhones.get(p.member_id) ?? null}
          amountMinor={p.amount_minor}
          currency={p.currency}
          method={p.method}
          status={p.status}
          reference={p.reference}
          note={p.note}
          editedAt={p.edited_at}
          voidReason={p.void_reason}
          paidAt={p.paid_at}
          createdAt={p.created_at}
          timeZone={tz}
          branchName={branchNamesById.get(p.branch_id) ?? null}
          collectedByName={p.recorded_by ? staffNamesById.get(p.recorded_by) ?? null : null}
          provider={p.provider}
          providerMetadata={p.provider_metadata}
          invoiceNumber={p.invoice_number}
          autoWhatsAppReceipts={autoWhatsApp.enabled}
          autoReceiptStatus={autoReceiptStatuses.get(p.id) ?? null}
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
          canEdit={ctx.paymentPermissions.canEdit}
          canVoid={ctx.paymentPermissions.canVoid}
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
          balanceDueMinor={p.subscription_id ? balanceDueBySubscriptionId.get(p.subscription_id) ?? null : null}
        >
          <span className="flex min-w-0 flex-1 items-center gap-3.5">
            <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center bg-sand text-[10.5px] font-bold text-mute">
              {initialsOf(memberName)}
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate text-[13.5px] font-bold tracking-[-0.005em]">{memberName}</span>
              <span className="truncate text-[11px] text-mute">{subtitle}</span>
            </span>
          </span>
          <span className="hidden w-fit border-[1.5px] border-line px-2 py-1 text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute lg:block">
            {p.status === "voided" ? "Voided" : isPending ? "Awaiting" : methodLabel(p.method)}
          </span>
          <span className="flex flex-shrink-0 items-center justify-end gap-3.5">
            <span className="flex flex-col items-end gap-0.5">
              <span className={`text-[14px] font-bold tabular-nums ${isPending ? "text-accent" : ""}`}>
                {formatMinor(p.amount_minor, p.currency)}
              </span>
              {isPending ? (
                <span className="text-[9px] font-bold uppercase tracking-[0.08em] text-accent">Due</span>
              ) : null}
            </span>
            <NextPageIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute3" aria-hidden />
          </span>
        </ReceiptSheet>
      ),
    };
  });

  const periodSummary = dateFilter
    ? `${total} payment${total === 1 ? "" : "s"} · ${dateFilter.label}`
    : payments.length > 0
      ? `${total} payment${total === 1 ? "" : "s"} · ${paymentDateLabel(
          payments[payments.length - 1].paid_at,
          tz,
        )} – ${paymentDateLabel(payments[0].paid_at, tz)}`
      : `${total} payment${total === 1 ? "" : "s"}`;

  return (
    <div className="flex flex-col gap-6 px-4 py-6 md:gap-7 md:px-8 md:py-9">
      <RealtimeRefresher table="payments" filter={`branch_id=eq.${ctx.currentBranch.id}`} />

      <PageHeader
        eyebrow="Operations"
        title={duesOnly ? "Outstanding dues" : "Transactions"}
        subtitle={periodSummary}
        actions={
          <>
            <AddPaymentGlobalSheet canRecord={ctx.paymentPermissions.canRecord} label="Add payment" className={BTN_PRIMARY} />
            {/* The one export this screen genuinely has: Financial Reports'
                own Transaction Ledger CSV, which is the same payments plus
                refunds and expenses. Owner-only, like that report itself. */}
            {isOwner ? (
              <Link
                href={`/dashboard/reports/export?branch=${ctx.currentBranch.id}&cat=accounts&report=transaction-ledger`}
                className={BTN_SECONDARY}
              >
                <ExportIcon size={ICON_SIZE.button} aria-hidden />
                Export
              </Link>
            ) : null}
          </>
        }
      />

      {duesOnly ? (
        <Link
          href={`/dashboard/payments?branch=${ctx.currentBranch.id}`}
          className="w-fit text-[11.5px] font-bold text-accent"
        >
          ← All transactions
        </Link>
      ) : null}

      {showFinancials ? (
        <KpiBand
          heroFill="accent"
          hero={{
            label: "Collected",
            value: formatMinor(revenue.collectedMinor, revenue.currency),
            note: "Cleared payments on this branch",
          }}
          items={[
            {
              label: "Pending",
              value: formatMinor(revenue.pendingMinor, revenue.currency),
              tone: revenue.pendingMinor > 0 ? "accent" : "positive",
              note: revenue.pendingMinor > 0 ? "Awaiting confirmation" : "Nothing overdue",
            },
            {
              label: "Payments",
              value: String(total),
              note: duesOnly ? "Awaiting confirmation" : method ? `Paid by ${methodLabel(method)}` : "In this view",
            },
            {
              label: "Average",
              value:
                payments.length > 0
                  ? formatMinor(
                      Math.round(payments.reduce((sum, p) => sum + p.amount_minor, 0) / payments.length),
                      payments[0].currency,
                    )
                  : formatMinor(0, revenue.currency),
              note: "Per payment on this page",
            },
          ]}
        />
      ) : (
        // Staff see only the payments they recorded (migration 0025), so a
        // "Collected" total here would be a fraction of the branch's real
        // takings shown as if it were the whole. Say what the list is
        // instead of showing a number that means something else.
        <p className="border-[1.5px] border-line bg-paper p-3.5 text-[11.5px] leading-relaxed text-mute">
          Payments you recorded. Branch totals are visible to the gym owner.
        </p>
      )}

      {dateFilterRow}

      {payments.length === 0 ? (
        <>
          {methodFilterRow}
          <EmptyState
            title={
              duesOnly
                ? "Nothing outstanding"
                : dateFilter
                  ? "No payments in this range"
                  : method
                    ? "No payments by this method"
                    : "No payments yet"
            }
            body={
              duesOnly
                ? "Every UPI payment on this branch has been confirmed or rejected."
                : dateFilter
                  ? `Nothing recorded between ${dateFilter.fromIso} and ${dateFilter.toIso}. Try another range, or clear it.`
                  : method
                    ? "Try another method, or clear the filter."
                    : "Record one from a member's page."
            }
          />
        </>
      ) : (
        <TransactionsList items={items} filters={methodFilterRow} />
      )}

      <MembersPager total={total} page={page} pageSize={pageSize} unit="payments" pageSizes={PAGE_SIZES} />
    </div>
  );
}

/** "2026-09-08" in the branch's own timezone — the day-group key. */
function dayKeyInZone(instant: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(instant));
  return parts;
}

/** "MONDAY, 8 SEPTEMBER" — the design's day heading, in the branch's zone. */
function dayLabelInZone(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
  })
    .format(new Date(instant))
    .toUpperCase();
}

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}
