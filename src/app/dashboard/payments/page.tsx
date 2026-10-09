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
import { TransactionsList, type TransactionItem, type DueItem } from "@/features/payments/components/TransactionsList";
import { listMembershipDues } from "@/features/payments/membership-dues";
import { dueTiming } from "@/features/payments/membership-dues-calc";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { getRevenueSummary, EMPTY_REVENUE } from "@/features/dashboard/queries";
import { canSeeFinancialReports, canHandlePayments } from "@/core/auth/permissions";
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
import { PaymentDateRangeForm } from "@/features/payments/components/PaymentDateRangeForm";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { PageHeader } from "@/components/PageHeader";
import { KpiBand } from "@/components/KpiBand";
import { Button } from "@/components/Button";
import { listUnresolvedGatewayEvents } from "@/features/settings/queries";
import { GatewayEventsCard } from "@/features/settings/components/GatewayEventsCard";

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
  // The outstanding-dues view is "everything still owed", so a date range has
  // no business narrowing it — and with "Today" as the default it silently hid
  // every pending payment from an earlier day.
  const dateFilter = duesOnly
    ? null
    : resolvePaymentDateFilter(
        { range: effectiveRange, from: sp.from, to: sp.to },
        ctx.currentBranch.timezone,
        ctx.organization.week_start,
      );

  const supabase = await createClient();
  // Collected/Pending summary tiles are financial reporting and remain
  // owner-only. The transaction list is operational receipt history:
  // owner/staff can read their allowed branches, while RLS blocks trainers
  // and other branches.
  const showFinancials = canSeeFinancialReports(ctx.role);
  const tz = ctx.currentBranch.timezone;
  const branchId = ctx.currentBranch.id;
  const todayIso = todayIsoInTimeZone(tz);
  const [{ payments, total }, revenue, staff, paymentGateway, membershipDues] = await withTransientRetry(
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
        // Unpaid membership balances (a "Pay later" sale or a part-payment has
        // no payment row, so nothing above can find it). A failure here must
        // not take the whole page down — the transaction list is still right.
        ctx.role === "owner" || ctx.role === "staff"
          ? listMembershipDues(client, ctx.organization.id, branchId, ctx.role).catch((error) => {
              console.error("dashboard/payments: membership dues failed", error);
              return [];
            })
          : Promise.resolve([]),
      ]),
    "dashboard/payments",
  );
  // Dues have no method and no payment date: a method filter excludes them,
  // and they only belong on the first page rather than repeating on every one.
  const showDues = canHandlePayments(ctx.role) && page === 1 && method === null;
  const visibleDues = showDues ? membershipDues : [];
  const duesTotalMinor = membershipDues.reduce((sum, d) => sum + d.dueMinor, 0);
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
  const gatewayEvents = isOwner ? await listUnresolvedGatewayEvents(supabase, ctx.organization.id) : [];

  // What the From/To calendars start on: only a *valid* applied custom range
  // (dateFilter is null for a malformed one, and already swapped a reversed
  // pair), never raw query-string text a calendar can't render.
  const customFromIso = sp.range === "custom" && dateFilter ? dateFilter.fromIso : "";
  const customToIso = sp.range === "custom" && dateFilter ? dateFilter.toIso : "";
  // Every filter in ONE row, handed to TransactionsList so it sits beside the
  // search box: date range, payment method, then the custom From / To / Apply.
  // The date controls are left out of the outstanding-dues view, where a date
  // range doesn't apply.
  const filterControls = (
    <>
      {duesOnly ? null : <DateRangeFilterSelect range={effectiveRange} isCustom={sp.range === "custom"} />}
      <MethodFilterSelect method={method} />
      {duesOnly ? null : (
        <PaymentDateRangeForm
          key={`${customFromIso}|${customToIso}`}
          initialFrom={customFromIso}
          initialTo={customToIso}
          today={todayIso}
        />
      )}
    </>
  );

  const dueItems: DueItem[] = visibleDues.map((d) => {
    const timing = dueTiming(d.startDate, todayIso);
    const period = `${formatIsoDateForDisplay(d.startDate)} – ${formatIsoDateForDisplay(d.endDate)}`;
    return {
      id: d.subscriptionId,
      search: `${d.memberName} ${d.planName}`.toLowerCase(),
      dueMinor: d.dueMinor,
      currency: d.currency,
      node: (
        <Link
          href={`/dashboard/members/${d.memberId}?branch=${branchId}`}
          className="flex w-full items-center gap-3.5 border-b border-accent/20 border-l-[3px] border-l-accent px-4 py-3.5 text-left transition-colors last:border-b-0 hover:bg-accent/10 md:px-5 lg:grid lg:grid-cols-[minmax(0,1fr)_132px_150px]"
          aria-label={`${d.memberName} owes ${formatMinor(d.dueMinor, d.currency)} on ${d.planName}. Open member to record a payment.`}
        >
          <span className="flex min-w-0 flex-1 items-center gap-3.5">
            <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center bg-accent text-[10.5px] font-bold text-paper">
              {initialsOf(d.memberName)}
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate text-[13.5px] font-bold tracking-[-0.005em]">{d.memberName}</span>
              <span className="truncate text-[11px] text-mute">
                {d.planName} · {period} · {formatMinor(d.paidMinor, d.currency)} of {formatMinor(d.agreedPriceMinor, d.currency)} paid
              </span>
            </span>
          </span>
          <span className="hidden w-fit border-[1.5px] border-accent px-2 py-1 text-[9.5px] font-bold uppercase tracking-[0.1em] text-accent lg:block">
            {timing === "overdue" ? "Overdue" : "Upcoming"}
          </span>
          <span className="flex flex-shrink-0 items-center justify-end gap-3.5">
            <span className="flex flex-col items-end gap-0.5">
              <span className="text-[14px] font-bold tabular-nums text-accent">{formatMinor(d.dueMinor, d.currency)}</span>
              <span className="text-[9px] font-bold uppercase tracking-[0.08em] text-accent">Due</span>
            </span>
            <NextPageIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute3" aria-hidden />
          </span>
        </Link>
      ),
    };
  });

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
          className={`flex w-full items-center gap-3.5 border-b border-line px-4 py-3.5 text-left transition-colors last:border-b-0 md:px-5 lg:grid lg:grid-cols-[minmax(0,1fr)_132px_150px] ${
            isPending
              ? "border-l-[3px] border-l-accent bg-accent/[0.06] hover:bg-accent/10"
              : "hover:bg-sand/50"
          }`}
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
          autoWhatsAppReceipts={autoWhatsApp.enabled && autoWhatsApp.receiptsEnabled}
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
          gymTagline={ctx.organization.tagline ?? null}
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

  const baseSummary = dateFilter
    ? `${total} payment${total === 1 ? "" : "s"} · ${dateFilter.label}`
    : payments.length > 0
      ? `${total} payment${total === 1 ? "" : "s"} · ${paymentDateLabel(
          payments[payments.length - 1].paid_at,
          tz,
        )} – ${paymentDateLabel(payments[0].paid_at, tz)}`
      : `${total} payment${total === 1 ? "" : "s"}`;
  const periodSummary =
    visibleDues.length > 0
      ? `${baseSummary} · ${visibleDues.length} membership due${visibleDues.length === 1 ? "" : "s"}`
      : baseSummary;

  const emptyState = (
    <EmptyState
      title={
        duesOnly
          ? visibleDues.length > 0
            ? "No payments awaiting confirmation"
            : "Nothing outstanding"
          : dateFilter
            ? "No payments in this range"
            : method
              ? "No payments by this method"
              : "No payments yet"
      }
      body={
        duesOnly
          ? visibleDues.length > 0
            ? "Every UPI payment on this branch has been confirmed or rejected."
            : "Every membership is paid up and no payment is waiting for confirmation."
          : dateFilter
            ? `Nothing recorded between ${dateFilter.fromIso} and ${dateFilter.toIso}. Try another range, or clear it.`
            : method
              ? "Try another method, or clear the filter."
              : "Record one from a member's page."
      }
    />
  );

  return (
    <div className="flex flex-col gap-6 px-4 py-6 md:gap-7 md:px-8 md:py-9">
      <GatewayEventsCard events={gatewayEvents} />
      {/* A sale or renewal adds (or settles) a membership due without touching
          `payments` — so the dues list listens to subscriptions as well. */}
      <RealtimeRefresher
        subscriptions={[
          { table: "payments", filter: `branch_id=eq.${ctx.currentBranch.id}` },
          { table: "member_subscriptions", filter: `branch_id=eq.${ctx.currentBranch.id}` },
        ]}
      />

      <PageHeader
        eyebrow="Operations"
        title={duesOnly ? "Outstanding dues" : "Transactions"}
        subtitle={periodSummary}
        actions={
          <>
            <AddPaymentGlobalSheet canRecord={ctx.paymentPermissions.canRecord} label="Add payment" variant="primary" />
            {/* The one export this screen genuinely has: Financial Reports'
                own Transaction Ledger CSV, which is the same payments plus
                refunds and expenses. Owner-only, like that report itself. */}
            {isOwner ? (
              <Button
                variant="secondary"
                icon={ExportIcon}
                href={`/dashboard/reports/export?branch=${ctx.currentBranch.id}&cat=accounts&report=transaction-ledger`}
                native
              >
                Export
              </Button>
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
              // Money not in hand yet: UPI payments awaiting confirmation
              // PLUS unpaid membership balances. The second half is what the
              // tile used to miss entirely.
              label: "Pending",
              value: formatMinor(revenue.pendingMinor + duesTotalMinor, revenue.currency),
              tone: revenue.pendingMinor + duesTotalMinor > 0 ? "accent" : "positive",
              note:
                revenue.pendingMinor + duesTotalMinor > 0
                  ? [
                      revenue.pendingCount > 0 ? `${revenue.pendingCount} awaiting confirmation` : null,
                      membershipDues.length > 0
                        ? `${membershipDues.length} membership${membershipDues.length === 1 ? "" : "s"} due`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : "Nothing overdue",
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
        // Itemized branch receipts are available to staff, but aggregate
        // financial summaries and reports remain an owner capability.
        <p className="border-[1.5px] border-line bg-paper p-3.5 text-[11.5px] leading-relaxed text-mute">
          Payments for your assigned branch. Financial summaries and reports are available to the gym owner.
        </p>
      )}

      {dateFilter?.wasReversed ? (
        <p className="-mb-3 text-[11px] text-mute">
          From/to were reversed — showing {dateFilter.fromIso} to {dateFilter.toIso}.
        </p>
      ) : null}

      <TransactionsList
        items={items}
        dueItems={dueItems}
        filters={filterControls}
        emptyState={duesOnly && visibleDues.length > 0 ? undefined : emptyState}
      />

      <MembersPager total={total} page={page} pageSize={pageSize} unit="payments" pageSizes={PAGE_SIZES} alwaysShow />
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
