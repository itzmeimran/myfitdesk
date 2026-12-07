import { notFound } from "next/navigation";
import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { getMemberById } from "@/features/members/queries";
import { getMemberAvatarUrl } from "@/core/storage/avatar-storage";
import { getMemberIdCardUrl } from "@/core/storage/id-card-storage";
import { isPdfPath } from "@/core/storage/avatar-limits";
import { RealtimeRefresher } from "@/components/RealtimeRefresher";
import { listActivePlans, listSubscriptionsForMember } from "@/features/subscriptions/queries";
import { listPlanGroups } from "@/features/plans/queries";
import { listMemberProductPurchases } from "@/features/inventory/queries";
import { getProductImageUrls } from "@/core/storage/product-image-storage";
import { listPaymentsForMember } from "@/features/payments/queries";
import { listStaffDirectory } from "@/features/staff/queries";
import { realName } from "@/core/text/display-name";
import { canSeeFinancialReports, canHandlePayments, canRecordPayments } from "@/core/auth/permissions";
import { methodLabel } from "@/features/payments/method-label";
import { paymentDateLabel, differsByDay } from "@/features/payments/format-payment-date";
import { getPaymentGatewayIntegrationSummary } from "@/features/payment-gateway/queries";
import { SellMembershipSheet } from "@/features/subscriptions/components/SellMembershipSheet";
import { MembershipPeriodsSection } from "@/features/subscriptions/components/MembershipPeriodsSection";
import { RecordPaymentSheet } from "@/features/payments/components/RecordPaymentSheet";
import { getMemberPaymentContext } from "@/features/payments/payment-context";
import { PaymentHistoryList, type PaymentHistoryEntry } from "@/features/payments/components/PaymentHistoryList";
import { resolveAutoNotificationState } from "@/features/whatsapp/auto-notifications";
import { listAutoReceiptStatuses } from "@/features/whatsapp/queries";
import { IdCardViewer } from "@/components/IdCardViewer";
import { MemberDetailMenu } from "@/features/members/components/MemberDetailMenu";
import { TransferMemberSheet } from "@/features/members/components/TransferMemberSheet";
import { EnrolledClassesSection } from "@/features/members/components/EnrolledClassesSection";
import { MemberPurchaseHistory } from "@/features/members/components/MemberPurchaseHistory";
import { MemberValueSummary } from "@/features/members/components/MemberValueSummary";
import { getMemberEnrollmentId, getMemberEnrollmentPanel, getSmartAccessState } from "@/features/smart-access/queries";
import { getMemberAttendance } from "@/features/smart-access/actions";
import { AttendanceSection } from "@/features/smart-access/components/AttendanceSection";
import { EnrollBiometricCard } from "@/features/smart-access/components/EnrollBiometricCard";
import { formatMinor } from "@/core/money/format";
import { formatE164ForDisplay } from "@/core/phone/normalize";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import {
  bookedStartDate,
  deriveMemberStatus,
  isExpiringToday,
  membershipCoverageEndDate,
  pickCurrentTerm,
  todayIsoInTimeZone,
  daysBetweenIso,
} from "@/core/membership/status";
import { Avatar } from "@/components/Avatar";
import { SectionHeading } from "@/components/SectionHeading";
import { BackIcon, PlansIcon, CardIcon, CallIcon, WhatsAppIcon } from "@/core/ui/icons";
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
  searchParams: Promise<{ branch?: string; edit?: string; openPayment?: string }>;
}) {
  const { memberId } = await params;
  const sp = await searchParams;
  const branchParam = resolveBranchParam(sp);
  const openPaymentId = sp.openPayment ?? null;
  const ctx = await getSessionContext(branchParam);

  if (!ctx.currentBranch) {
    notFound();
  }

  const supabase = await createClient();
  // These requests all depend on the already-resolved session, but not on
  // each other. Start them together: previously the main page batch waited
  // for the member row and both private-media URL lookups first, adding two
  // avoidable network rounds to every member-details visit.
  const canSeePayments = canHandlePayments(ctx.role);
  const canRecordPayment = canRecordPayments(ctx);
  const memberPromise = withTransientRetry(
    supabase,
    (client) => getMemberById(client, ctx.organization.id, memberId),
    "dashboard/members/[memberId]: getMemberById",
  );
  const mainDataPromise = withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        listActivePlans(client, ctx.organization.id, ctx.currentBranch!.gym_id),
        listSubscriptionsForMember(client, ctx.organization.id, memberId),
        // Every group, not just active ones — a term sold under a group that
        // has since been archived should still show that group's real name.
        listPlanGroups(client, ctx.organization.id, ctx.currentBranch!.gym_id),
        listMemberProductPurchases(client, ctx.organization.id, memberId),
        canSeePayments
          ? listPaymentsForMember(client, ctx.organization.id, memberId)
          : Promise.resolve([]),
        listStaffDirectory(client, ctx.organization.id),
        getPaymentGatewayIntegrationSummary(client, ctx.organization.id),
        canSeePayments ? getMemberPaymentContext(client, ctx, memberId) : Promise.resolve(null),
      ]),
    "dashboard/members/[memberId]: main batch",
  );
  const smartAccessPromise = getSmartAccessState(supabase, ctx.organization.id);

  const member = await memberPromise;
  if (!member) {
    notFound();
  }

  // P0.2/trainer-roles audit: a trainer has zero payment access — no read,
  // no write, no aggregate (payments_select RLS, migration 0025). Resolving
  // this once, before the batch below, is what lets the payment-context
  // fetch itself be skipped for a trainer rather than run and then hidden —
  // getMemberPaymentContext calls subscription_paid_minor, and even with
  // that RPC now correctly gated (see migration 0093), there is no reason
  // for a trainer's render to ask for payment data at all.
  const [plans, subscriptions, groups, purchases, payments, staff, paymentGateway, paymentContext] =
    await mainDataPromise;
  const smartAccess = await smartAccessPromise;
  const showFinancials = canSeeFinancialReports(ctx.role);

  // The remaining work depends on one of the two batches above, but the four
  // groups are independent of one another. Resolve private media, optional
  // product thumbnails, Smart Access and WhatsApp receipt state together.
  const [photoUrls, purchaseImageUrls, smartAccessData, autoNotificationData] = await Promise.all([
    withTransientRetry(
      supabase,
      (client) =>
        Promise.all([
          getMemberAvatarUrl(client, ctx.organization.id, member.avatar_path ?? member.avatar_url),
          getMemberIdCardUrl(client, ctx.organization.id, member.id_card_path ?? member.id_card_url),
        ]),
      "dashboard/members/[memberId]: photos",
    ),
    showFinancials
      ? getProductImageUrls(
          purchases
            .filter((purchase) => purchase.imagePath)
            .map((purchase) => ({ id: purchase.productId, image_path: purchase.imagePath })),
        )
      : Promise.resolve({}),
    smartAccess.active
      ? Promise.all([
          getMemberEnrollmentId(supabase, member.id),
          getMemberAttendance(member.id, null, null),
          ctx.role !== "trainer" ? getMemberEnrollmentPanel(supabase, member.id) : null,
        ])
      : Promise.resolve([null, null, null] as const),
    withTransientRetry(
      supabase,
      (client) =>
        Promise.all([
          resolveAutoNotificationState(client, ctx.organization.id),
          listAutoReceiptStatuses(client, ctx.organization.id, payments.map((payment) => payment.id)),
        ]),
      "dashboard/members/[memberId]: auto-notifications",
    ),
  ]);
  const [avatarDisplayUrl, idCardDisplayUrl] = photoUrls;
  const idCardIsPdf = idCardDisplayUrl ? isPdfPath(idCardDisplayUrl) : false;
  const [enrollmentId, initialAttendance, enrollmentPanel] = smartAccessData;
  const [autoWhatsApp, autoReceiptStatuses] = autoNotificationData;
  const groupNamesById = new Map(groups.map((g) => [g.id, g.name]));
  const branchNamesById = new Map(ctx.branches.map((b) => [b.id, b.name]));
  const staffNamesById = new Map(
    staff.map((s) => [s.user_id, realName({ firstName: s.first_name, lastName: s.last_name })]),
  );
  // Lifetime value is a financial summary, so it remains owner-only even
  // though staff can now read itemized receipts for members in their branch.
  // Itemized operational access does not make branch revenue reporting a
  // staff capability.
  const lifetimeValueMinor = payments
    .filter((p) => p.status === "succeeded")
    .reduce((sum, p) => sum + p.amount_minor, 0);
  // Product sales never write a `payments` row (record_inventory_sale only
  // touches inventory_sales/inventory_transactions), so lifetimeValueMinor
  // above is already membership revenue alone — no extra filtering needed
  // to keep the two figures apart.
  const productPurchasesMinor = purchases.reduce((sum, p) => sum + p.finalAmountMinor, 0);
  // Thumbnails for the "Product purchases" section — same resolver the
  // Inventory list itself uses, only ever run when that section will
  // actually render (staff/trainer see a note instead, not the list).
  const ltvCurrency = payments[0]?.currency ?? purchases[0]?.currency ?? ctx.organization.default_currency;
  const memberName = `${member.first_name} ${member.last_name ?? ""}`.trim();
  // The member's term *today* — not simply the first row that happens to
  // say "active", which on a member with a renewal already booked was the
  // upcoming term rather than the one they're actually using. A frozen term
  // counts as live here too (paused, not gone). Resolved in the branch's
  // own timezone, same as every other count in the app.
  const todayIso = todayIsoInTimeZone(ctx.currentBranch?.timezone ?? ctx.organization.default_timezone);
  const currentSub = pickCurrentTerm(subscriptions, todayIso);

  const joinedLabel = new Date(member.joined_on).toLocaleDateString("en-GB", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  // The full day for the compact "Member details" section below — the
  // header's own joinedLabel stays abbreviated (month + year) on purpose,
  // it's a byline, not a record.
  const joinedFullLabel = formatIsoDate(member.joined_on, true);

  const membershipStatus = deriveMemberStatus(subscriptions, todayIso);
  const bookedStart = bookedStartDate(subscriptions, todayIso);
  const coverageEnd = membershipCoverageEndDate(subscriptions, todayIso);
  // The day a membership ends reads "Expiring today" on screen; the status itself stays Expired.
  const expiringToday = isExpiringToday(membershipStatus, coverageEnd, todayIso);
  // Mirrors the members_update RLS policy (owner + staff, not trainer) — see
  // CLAUDE.md's roles decision on why trainers stay read-only on members.
  const canManageMember = ctx.role !== "trainer";

  // Both ends always carry a year — a bare "15 Aug" read as truncated even
  // though it wasn't, and a period spanning a year boundary needs it on the
  // start date too, not just the end.
  const periodLabel = currentSub
    ? `${formatIsoDate(currentSub.start_date, true)} → ${formatIsoDate(currentSub.end_date, true)}`
    : null;
  // A one-line "so what" under the raw date range — the pill already says
  // Expired/Expiring/Frozen, this says *when*, in terms a person at the desk
  // can act on without doing date math themselves.
  const periodNote = currentSub
    ? (() => {
        if (coverageEnd && coverageEnd > currentSub.end_date) {
          return `Renewed · active through ${formatIsoDate(coverageEnd, true)}`;
        }
        if (expiringToday) return "Expires today";
        if (membershipStatus === "Expired") {
          const daysAgo = daysBetweenIso(currentSub.end_date, todayIso);
          return `Expired · ${daysAgo === 1 ? "1 day ago" : `${daysAgo} days ago`}`;
        }
        if (membershipStatus === "Expiring") {
          const daysLeft = daysBetweenIso(todayIso, currentSub.end_date);
          return daysLeft <= 0 ? "Expires today" : daysLeft === 1 ? "Expires tomorrow" : `Expires in ${daysLeft} days`;
        }
        if (membershipStatus === "Frozen") return "Paused — the clock is stopped";
        if (bookedStart) {
          const daysUntil = daysBetweenIso(todayIso, bookedStart);
          return daysUntil === 1 ? "Starts tomorrow" : `Starts in ${daysUntil} days`;
        }
        return null;
      })()
    : null;
  // Receipt rows are documents, not the accounting source of truth. Resolve
  // every subscription through paymentContext's database aggregate so a
  // filtered, failed or later-bounded receipt query can never manufacture a
  // false due. Null means unavailable and stays null all the way to the UI.
  const authoritativeTerms = paymentContext?.terms ?? [];
  const authoritativeTermBySubscriptionId = new Map(authoritativeTerms.map((term) => [term.id, term]));
  if (paymentContext?.currentTerm) {
    authoritativeTermBySubscriptionId.set(paymentContext.currentTerm.id, paymentContext.currentTerm);
  }
  const currentPaymentTerm = currentSub
    ? paymentContext?.currentTerm?.id === currentSub.id
      ? paymentContext.currentTerm
      : authoritativeTermBySubscriptionId.get(currentSub.id) ?? null
    : null;
  const amountPaidForCurrentTermMinor = currentPaymentTerm?.paidMinor ?? null;
  const balanceDueForCurrentTermMinor = currentPaymentTerm?.outstandingMinor ?? null;

  // Periods the member holds now or has booked ahead — shown as a list so a
  // second period added by a renewal is visible, and so an owner can cancel
  // one nothing has paid for. Payment figures follow the same role gate as
  // the due badge.
  const isOwner = ctx.role === "owner";
  const membershipPeriods =
    canSeePayments && paymentContext
      ? paymentContext.terms
          .filter((t) => (t.status === "active" || t.status === "frozen") && t.endDate >= todayIso)
          .sort((a, b) => a.startDate.localeCompare(b.startDate))
          .map((t) => ({
            id: t.id,
            planName: t.planName,
            startDate: t.startDate,
            endDate: t.endDate,
            status: t.status,
            agreedPriceMinor: t.agreedPriceMinor,
            currency: t.currency,
            paidMinor: t.paidMinor,
            outstandingMinor: t.outstandingMinor,
          }))
      : [];

  const branchTimeZone = ctx.currentBranch.timezone;
  // `payments` is already ordered paid_at desc, created_at desc (see
  // listPaymentsForMember), so the first succeeded row is genuinely the most
  // recent one — no extra sort needed.
  const lastSucceededPayment = payments.find((p) => p.status === "succeeded") ?? null;
  // The fourth summary card, replacing what used to be a second "Member ID"
  // tile (already shown right by the member's name above it) — the most
  // useful thing to surface instead depends on where this membership
  // actually stands: a reservation already holding their next term, how long
  // ago a lapsed one ran out, or when money last came in.
  const stateCard: { label: string; value: string } | null = !currentSub
    ? null
    : paymentContext?.pendingRenewal
      ? { label: "Next renewal", value: formatIsoDate(paymentContext.pendingRenewal.startDate, true) }
      : membershipStatus === "Expired" && !expiringToday
        ? { label: "Expired since", value: formatIsoDate(currentSub.end_date, true) }
        : lastSucceededPayment
          ? { label: "Last payment", value: paymentDateLabel(lastSucceededPayment.paid_at, branchTimeZone, true) }
          : { label: "Member ID", value: member.member_code };
  // Server-resolved, exactly as on the Payments screen: whether this gym has
  // automatic WhatsApp receipts available at all, and what happened to each
  // of these payments' own receipt.
  // Smart Access (0113): only an ACTIVE gym gets enrollment controls and the
  // attendance calendar. RLS enforces the same gate on the rows themselves.
  const paymentEntries: PaymentHistoryEntry[] = payments.map((p) => {
    const coveringSub = p.subscription_id ? subscriptions.find((s) => s.id === p.subscription_id) : null;
    const paymentDay = paymentDateLabel(p.paid_at, branchTimeZone, true);
    // Recorded date only surfaces here when it's genuinely different
    // information — a payment entered the same day it was received doesn't
    // need its date repeated twice in one line.
    const dateSegment = differsByDay(p.paid_at, p.created_at, branchTimeZone)
      ? `${paymentDay} (recorded ${paymentDateLabel(p.created_at, branchTimeZone, true)})`
      : paymentDay;
    return {
      id: p.id,
      autoReceiptStatus: autoReceiptStatuses.get(p.id) ?? null,
      title: coveringSub ? `${coveringSub.plan_name_snapshot} renewal` : `${methodLabel(p.method)} payment`,
      subtitle: `${dateSegment} · ${methodLabel(p.method)}${p.edited_at ? " · Edited" : ""}${p.status === "voided" ? " · Voided" : ""}`,
      amountMinor: p.amount_minor,
      currency: p.currency,
      method: p.method,
      status: p.status,
      reference: p.reference,
      note: p.note,
      editedAt: p.edited_at,
      voidReason: p.void_reason,
      paidAt: p.paid_at,
      createdAt: p.created_at,
      covers: coveringSub
        ? `${formatIsoDate(coveringSub.start_date, false)} – ${formatIsoDate(coveringSub.end_date, true)}`
        : null,
      branchName: branchNamesById.get(p.branch_id) ?? null,
      collectedByName: p.recorded_by ? staffNamesById.get(p.recorded_by) ?? null : null,
      provider: p.provider,
      providerMetadata: p.provider_metadata,
      invoiceNumber: p.invoice_number,
      baseAmountMinor: p.base_amount_minor,
      gstPercent: p.gst_percent,
      gstAmountMinor: p.gst_amount_minor,
      paymentLinkUrl: p.payment_link_url,
      planName: coveringSub?.plan_name_snapshot ?? null,
      nextExpiryOn: coveringSub?.end_date ?? null,
      // The receipt supplies document details only. Its subscription balance
      // comes from the same authoritative aggregate as the summary above.
      balanceDueMinor: coveringSub
        ? authoritativeTermBySubscriptionId.get(coveringSub.id)?.outstandingMinor ?? null
        : null,
    };
  });

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      {/* Scoped to this one member — a payment recorded against them from
          another session (front desk on a different device, say) should
          update this page's history and lifetime value without a reload. */}
      <RealtimeRefresher
        subscriptions={[
          { table: "payments", filter: `member_id=eq.${member.id}` },
          { table: "member_subscriptions", filter: `member_id=eq.${member.id}` },
          { table: "members", filter: `id=eq.${member.id}` },
          ...(enrollmentPanel ? [{ table: "biometric_device_enrollments", filter: `member_id=eq.${member.id}` }] : []),
        ]}
      />
      <Link
        href={`/dashboard/members?branch=${ctx.currentBranch.id}`}
        prefetch={false}
        className="group flex w-fit items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute transition-colors hover:text-ink"
      >
        <BackIcon size={12} aria-hidden className="transition-transform group-hover:-translate-x-0.5" />
        All members
      </Link>

      <div className="flex flex-col gap-4 bg-ink p-4 text-paper md:p-5">
        <div className="flex min-w-0 items-start gap-3">
          <Avatar url={avatarDisplayUrl} name={memberName} size={56} />
          <div className="flex min-w-0 flex-1 flex-col gap-1 pt-0.5">
            <h1 className="truncate font-display text-[22px] leading-tight tracking-[-0.02em] text-paper md:text-[26px]">
              {memberName}
            </h1>
            <span className="truncate text-[11.5px] text-paper/65">
              {member.member_code} · member since {joinedLabel}
              {member.gender ? ` · ${member.gender === "male" ? "Male" : "Female"}` : ""}
            </span>
          </div>
          <div className="flex shrink-0 flex-col items-end">
            <span
              className={`inline-flex min-h-7 items-center whitespace-nowrap px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ring-1 ring-inset ring-paper/20 ${statusPillClass(expiringToday ? "Expiring" : membershipStatus)}`}
            >
              {bookedStart ? `Starts ${formatIsoDate(bookedStart, false)}` : expiringToday ? "Expiring today" : membershipStatus}
            </span>
            <MemberDetailMenu
              memberId={member.id}
              memberName={memberName}
              firstName={member.first_name}
              lastName={member.last_name}
              phone={member.phone_e164}
              email={member.email}
              gender={member.gender}
              whatsappOptOut={member.whatsapp_opt_out ?? false}
              whatsappPermissionStatus={member.whatsapp_permission_status ?? (member.whatsapp_opt_out ? "opted_out" : "unknown")}
              avatarUrl={avatarDisplayUrl}
              idCardUrl={idCardDisplayUrl}
              idCardDisplayUrl={idCardDisplayUrl}
              idCardIsPdf={idCardIsPdf}
              branchId={ctx.currentBranch.id}
              outstandingMinor={paymentContext?.terms.reduce((sum, term) => sum + Math.max(0, term.outstandingMinor ?? 0), 0) ?? 0}
              currency={paymentContext?.currency ?? ctx.currentBranch.currency}
              canManageMember={canManageMember}
              currentSubscriptionId={currentSub?.id ?? null}
              currentSubscriptionStatus={currentSub?.status ?? null}
              subscriptionEndsOn={currentSub?.end_date ?? null}
              defaultOpenEdit={sp.edit === "1"}
              enrollment={
                smartAccess.active
                  ? { enrollmentId, enrollHref: `/dashboard/members/${member.id}/enroll?branch=${ctx.currentBranch.id}` }
                  : null
              }
            />
          </div>
        </div>

        {/* trainer-roles audit #2: a trainer gets no payment data at all, so
            this figure must not render for them. For owner/staff, only render
            a due badge when the authoritative aggregate is available. */}
        {canSeePayments &&
        currentSub &&
        balanceDueForCurrentTermMinor !== null &&
        balanceDueForCurrentTermMinor > 0 ? (
          <span className="w-fit max-w-full truncate bg-hi px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] text-ink">
            {formatMinor(balanceDueForCurrentTermMinor, currentSub.currency)} due
          </span>
        ) : null}

        {member.phone_e164 ? (
          <div className="flex flex-wrap justify-end gap-2">
            <a
              href={`tel:${member.phone_e164}`}
              className="press-scale flex min-h-[40px] items-center justify-center gap-1.5 border-[1.5px] border-paper/30 px-3 text-[11.5px] font-bold text-paper transition-colors hover:border-paper"
            >
              <CallIcon size={13} aria-hidden /> {formatE164ForDisplay(member.phone_e164)}
            </a>
            <a
              href={`https://wa.me/${member.phone_e164.replace("+", "")}`}
              target="_blank"
              rel="noreferrer"
              className="press-scale flex min-h-[40px] items-center justify-center gap-1.5 bg-hi px-3 text-[11.5px] font-bold text-ink transition-colors hover:bg-paper"
            >
              <WhatsAppIcon size={13} aria-hidden /> WhatsApp
            </a>
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-3.5">
        {currentSub ? (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <Detail label="Plan" value={currentSub.plan_name_snapshot} />
            {/* Same role gate as the due badge. Unknown aggregate data is
                explicit instead of becoming a false ₹0-paid/full-price-due. */}
            {canSeePayments ? (
              <Detail
                label={
                  balanceDueForCurrentTermMinor !== null && balanceDueForCurrentTermMinor > 0
                    ? "Amount paid (partial)"
                    : "Amount paid"
                }
                value={
                  amountPaidForCurrentTermMinor === null || balanceDueForCurrentTermMinor === null
                    ? "Unavailable"
                    : balanceDueForCurrentTermMinor > 0
                      ? `${formatMinor(amountPaidForCurrentTermMinor, currentSub.currency)} of ${formatMinor(currentSub.agreed_price_minor, currentSub.currency)}`
                      : formatMinor(amountPaidForCurrentTermMinor, currentSub.currency)
                }
              />
            ) : null}
            <Detail label="Membership period" value={periodLabel ?? "—"} sub={periodNote} wrap />
            {stateCard ? <Detail label={stateCard.label} value={stateCard.value} /> : null}
          </div>
        ) : null}

        {currentSub ? (
          <>
            {/* One entry point for taking money from this member, not two —
                a "Renew" button used to sit here, opening the exact same
                sheet as "Record payment" below, just with "Renew / extend
                their membership" pre-selected. The form's own "What is this
                payment for?" picker already covers that (same plan or, via
                its "Package" dropdown, a different one), so a second button
                to the identical form was a duplicate door, not a distinct
                action. Record payment's own default target already resolves
                to a renewal the moment there's nothing outstanding on the
                current term — the common "time to renew" case — so nothing
                is lost by collapsing to one button. */}
            {/* A balance on the current period gets its own button, so paying
                it is never confused with renewing — Renew adds a new period
                after this one and leaves the balance owing. */}
            {paymentContext && canRecordPayment && balanceDueForCurrentTermMinor !== null && balanceDueForCurrentTermMinor > 0 ? (
              <>
                <RecordPaymentSheet
                  context={paymentContext}
                  label={`Pay ${formatMinor(balanceDueForCurrentTermMinor, currentSub.currency)} balance`}
                  variant="primary"
                  icon={CardIcon}
                  title="Pay the balance"
                  initialTarget="current"
                />
                <RecordPaymentSheet context={paymentContext} label="Record another payment" variant="secondary" icon={CardIcon} />
              </>
            ) : paymentContext && canRecordPayment ? (
              <RecordPaymentSheet context={paymentContext} label="Record payment" variant="primary" icon={CardIcon} />
            ) : null}
            <SellMembershipSheet
              memberId={member.id}
              plans={plans}
              label="Change plan"
              variant="link"
              icon={PlansIcon}
              eyebrow="Membership"
              title="Change plan"
              currentPlanId={currentSub.plan_id}
              currentPlanName={currentSub.plan_name_snapshot}
              currentPlanDetail={`${formatMinor(currentSub.agreed_price_minor, currentSub.currency)} · ${periodLabel}`}
              // Defaults to the day after the member's last owned day rather
              // than today, so changing plan schedules after the current term
              // instead of colliding with it and offering to cancel it.
              defaultStartDate={paymentContext?.renewal.startDate ?? null}
              chainedFromEndDate={
                paymentContext?.renewal.basis === "extend" ? paymentContext.renewal.anchorEndDate : null
              }
              submitLabel="Change plan"
              pendingLabel="Changing plan…"
            />
          </>
        ) : (
          <>
            <p className="text-[12.5px] text-mute">No active membership.</p>
            <SellMembershipSheet
              memberId={member.id}
              plans={plans}
              label="Sell a membership"
              variant="primary"
              defaultStartDate={paymentContext?.renewal.startDate ?? null}
              chainedFromEndDate={
                paymentContext?.renewal.basis === "extend" ? paymentContext.renewal.anchorEndDate : null
              }
            />
            {paymentContext && canRecordPayment ? (
              <RecordPaymentSheet
                context={paymentContext}
                label="Record payment"
                variant="secondary"
                icon={CardIcon}
              />
            ) : null}
          </>
        )}
      </div>

      {membershipPeriods.length >= 2 || (isOwner && membershipPeriods.some((p) => p.paidMinor === 0)) ? (
        <MembershipPeriodsSection periods={membershipPeriods} todayIso={todayIso} canCancel={isOwner} />
      ) : null}

      <div className="flex flex-col gap-2.5">
        <SectionHeading label="Member details" />
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <Detail label="Phone" value={member.phone_e164 ? formatE164ForDisplay(member.phone_e164) : "—"} />
          <Detail label="Email" value={member.email ?? "—"} wrap />
          <Detail label="Branch" value={ctx.currentBranch.name} />
          <Detail label="Joined" value={joinedFullLabel} />
        </div>

        {idCardDisplayUrl ? (
          <IdCardViewer
            url={idCardDisplayUrl}
            isPdf={idCardIsPdf}
            label="View the full-size ID card"
            className="press-scale flex w-fit items-center gap-3 border-[1.5px] border-line p-2.5 text-left transition-colors hover:border-accent"
          >
            <span className="flex h-12 w-[72px] flex-shrink-0 items-center justify-center overflow-hidden border border-line bg-sand">
              {idCardIsPdf ? (
                <CardIcon size={18} className="text-mute" aria-hidden />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed R2 URL, not something next/image should cache
                <img src={idCardDisplayUrl} alt="Member ID card" className="h-full w-full object-cover" />
              )}
            </span>
            <span className="flex flex-col gap-0.5">
              <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-mute">ID card</span>
              <span className="text-[11.5px] font-bold text-accent">
                View full {idCardIsPdf ? "PDF" : "size"}
              </span>
            </span>
          </IdCardViewer>
        ) : null}
      </div>

      {enrollmentPanel ? (
        <EnrollBiometricCard
          href={`/dashboard/members/${member.id}/enroll?branch=${ctx.currentBranch.id}`}
          panel={enrollmentPanel}
          timeZone={ctx.currentBranch.timezone}
        />
      ) : null}

      {smartAccess.active ? (
        <AttendanceSection
          memberId={member.id}
          todayIso={initialAttendance?.todayIso ?? todayIso}
          weekStart={ctx.organization.week_start}
          initial={initialAttendance?.attendance ?? null}
        />
      ) : null}

      <EnrolledClassesSection
        subscriptions={subscriptions}
        groupNames={groupNamesById}
        todayIso={todayIso}
      />

      <div className="flex flex-col gap-2.5">
        <SectionHeading label="Payment history" />

        {paymentEntries.length === 0 ? (
          <p className="border-[1.5px] border-line px-4 py-6 text-center text-[12px] text-mute">
            No payments recorded yet.
          </p>
        ) : (
          <>
            {/* One outer border around the whole table — rows, pager and
                the value summary below them — so it reads as a single,
                well-defined section rather than a loose list of rows. */}
            <div className="border-[1.5px] border-line p-3.5">
              <PaymentHistoryList
                entries={paymentEntries}
                autoOpenPaymentId={openPaymentId}
                memberName={memberName}
                memberPhone={member.phone_e164}
                timeZone={ctx.currentBranch.timezone}
                gatewayConnected={paymentGateway?.status === "connected"}
                autoWhatsAppReceipts={autoWhatsApp.enabled && autoWhatsApp.receiptsEnabled}
                canEditPayments={ctx.paymentPermissions.canEdit}
                canVoidPayments={ctx.paymentPermissions.canVoid}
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
              />
              {showFinancials ? (
                <MemberValueSummary
                  membershipRevenueMinor={lifetimeValueMinor}
                  productPurchasesMinor={productPurchasesMinor}
                  currency={ltvCurrency}
                />
              ) : (
                <p className="border-t border-line pt-2.5 text-[11px] leading-relaxed text-mute">
                  Complete receipt history for your assigned branch. Financial summaries and reports are available to
                  the gym owner.
                </p>
              )}
            </div>
          </>
        )}
      </div>

      {showFinancials ? (
        <MemberPurchaseHistory purchases={purchases} imageUrls={purchaseImageUrls} />
      ) : (
        <div className="flex flex-col gap-2.5">
          <SectionHeading label="Product purchases" />
          <p className="border-[1.5px] border-line px-4 py-6 text-center text-[12px] text-mute">
            Ask an owner to see this member&apos;s product purchases.
          </p>
        </div>
      )}

      {/* Edit / View ID / Freeze / Delete all live in the "More" menu by the
          member's name now (see MemberDetailMenu above) — the only thing
          left down here is moving a member to another branch, an owner-only,
          infrequent action that doesn't need to compete for space up top.
          TransferMemberSheet itself renders nothing when there's nowhere
          else to move a member to. */}
      {ctx.role === "owner" ? (
        <div className="flex border-t border-line pt-4">
          <TransferMemberSheet
            memberId={member.id}
            memberName={memberName}
            currentBranchId={member.branch_id}
            branches={ctx.branches
              .filter((b) => b.status === "active")
              .map((b) => ({ id: b.id, name: b.name }))}
          />
        </div>
      ) : null}
    </div>
  );
}

function Detail({
  label,
  value,
  sub,
  wrap = false,
}: {
  label: string;
  value: string;
  /** A small secondary line under the value — used for the membership
   * period's "Expired · 8 days ago" style context. */
  sub?: string | null;
  /** Lets the value wrap onto a second line instead of truncating with an
   * ellipsis — used for content that must stay fully readable (full dates,
   * an email address) rather than clipped. */
  wrap?: boolean;
}) {
  return (
    <div className="flex flex-col gap-0.5 border-[1.5px] border-line p-2.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-mute">{label}</span>
      <span className={`text-[12.5px] font-bold ${wrap ? "break-words leading-snug" : "truncate"}`}>
        {value}
      </span>
      {sub ? <span className="text-[10px] leading-snug text-mute">{sub}</span> : null}
    </div>
  );
}
