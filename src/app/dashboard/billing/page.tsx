import Link from "next/link";
import { ConfirmIcon } from "@/core/ui/icons";
import { Button } from "@/components/Button";
import { getAutoPayView } from "@/features/billing/autopay-queries";
import { AutoPayPanel } from "@/features/billing/components/AutoPayPanel";
import { PageHeader } from "@/components/PageHeader";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { formatMinorRounded } from "@/core/money/format";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { DownloadIcon, SubscriptionIcon } from "@/core/ui/icons";
import type { BillingAccess } from "@/features/billing/access";
import { ActivateUpcomingPlanButton } from "@/features/billing/components/ActivateUpcomingPlanButton";
import { BillingCheckoutButton } from "@/features/billing/components/BillingCheckoutButton";
import { ChangeUpcomingPlan } from "@/features/billing/components/ChangeUpcomingPlan";
import { PackagePicker } from "@/features/billing/components/PackagePicker";
import { PlanCheckoutButton } from "@/features/billing/components/PlanCheckoutButton";
import { PlanPicker } from "@/features/billing/components/PlanPicker";
import { PlanUsagePanel } from "@/features/billing/components/PlanUsagePanel";
import { getPlanUsage } from "@/features/billing/plan-usage";
import {
  getBillingModel,
  getOrganizationSubscription,
  getRenewalPackage,
  listActivePackages,
  listActivePlans,
  listPlatformPayments,
  type PlatformPaymentEntry,
} from "@/features/billing/queries";
import { isPlatformBillingConfigured } from "@/features/billing/server/platform-gateway";

function formatDate(iso: string | null, timeZone: string): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone,
  }).format(date);
}

function periodNoun(period: string | null): string {
  const key = period?.trim().toLowerCase() ?? "";
  if (["yearly", "annual", "annually"].includes(key)) return "year";
  if (key === "monthly") return "month";
  if (key === "quarterly") return "quarter";
  if (["half-yearly", "half_yearly"].includes(key)) return "half-year";
  return key || "period";
}

function StatusBadge({ label, tone = "quiet" }: { label: string; tone?: "quiet" | "gold" | "dark" | "warn" }) {
  const classes =
    tone === "dark"
      ? "bg-ink text-paper"
      : tone === "gold"
        ? "bg-hi/45 text-ink"
        : tone === "warn"
          ? "bg-accent/10 text-accent"
          : "bg-sand text-ink";
  return (
    <span className={`inline-flex px-2.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.12em] ${classes}`}>
      {label}
    </span>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 px-0 py-2.5 sm:px-4 sm:first:pl-0">
      <dt className="text-[11px] font-medium text-mute">{label}</dt>
      <dd className="text-[14px] font-bold tabular-nums text-ink">{value}</dd>
    </div>
  );
}

function accessBadge(access: BillingAccess): { label: string; tone: "gold" | "dark" | "warn" | "quiet" } {
  if (access.state === "trialing") return { label: "Trial", tone: "gold" };
  if (access.state === "read_only") return { label: "Expired", tone: "dark" };
  if (access.state === "grace") return { label: "Past due", tone: "warn" };
  if (access.status === "cancelled") return { label: "Cancelled", tone: "quiet" };
  return { label: "Active", tone: "dark" };
}

function paymentStatus(entry: PlatformPaymentEntry): { label: string; tone: "dark" | "warn" | "quiet" } {
  if (entry.pricingReviewRequired) return { label: "Needs reconciliation", tone: "warn" };
  if (entry.status === "succeeded") return { label: "Paid", tone: "dark" };
  if (entry.status === "failed") return { label: "Failed", tone: "warn" };
  if (entry.status === "refunded") return { label: "Refunded", tone: "quiet" };
  if (entry.status === "cancelled") return { label: "Cancelled", tone: "quiet" };
  return { label: "Pending", tone: "warn" };
}

/**
 * "What happens next" for the current subscription card's side panel —
 * replaces the old static "You're exploring Premium" / "Your plan is in
 * place" copy, which said nothing an owner could act on. One function so
 * the card and the picker section below it can't describe the same
 * subscription two different ways (see the pending-aware note near
 * "Choose a plan" below, which reuses this same `pending` value).
 */
function subscriptionOutlook({
  access,
  pending,
  isTrial,
  timeZone,
}: {
  access: BillingAccess;
  pending: { packageName: string | null } | null;
  isTrial: boolean;
  timeZone: string;
}): { title: string; message: string } {
  const periodEndLabel = access.periodEnd ? formatDate(access.periodEnd.toISOString(), timeZone) : null;

  if (access.state === "read_only") {
    return {
      title: "Renew to restore full access",
      message: "Your records are safe. Choose a plan below to start adding and editing again.",
    };
  }

  if (access.state === "grace") {
    return {
      title: "Renew before access pauses",
      message: periodEndLabel
        ? `Your paid period ended on ${periodEndLabel}. Choose a plan below to keep full access without a gap.`
        : "Choose a plan below to keep full access without a gap.",
    };
  }

  if (pending) {
    return {
      title: `${pending.packageName ?? "Your next plan"} is already lined up`,
      message: `It switches on automatically the moment your ${isTrial ? "trial" : "current plan"} ends — nothing else to do.`,
    };
  }

  if (isTrial) {
    return {
      title: "Choose your plan",
      message: periodEndLabel
        ? `Your trial ends on ${periodEndLabel}. Pick a plan below before then to continue without interruption.`
        : "Pick a plan below before your trial ends to continue without interruption.",
    };
  }

  if (access.status === "cancelled") {
    return {
      title: "Your plan won't renew",
      message: periodEndLabel
        ? `You keep full access until ${periodEndLabel}. Choose a plan below any time to keep going without a gap.`
        : "Choose a plan below any time to keep going without a gap.",
    };
  }

  const daysLeft = access.daysUntilExpiry;
  if (daysLeft !== null && daysLeft <= 7) {
    return {
      title: "Renewal is coming up",
      message: periodEndLabel
        ? `Renewal is manual — renew by ${periodEndLabel} to avoid a gap in service.`
        : "Renewal is manual — renew soon to avoid a gap in service.",
    };
  }

  return {
    title: "You're all set",
    message: "Your subscription is active and your gym data is fully available. We'll let you know here before it's time to renew.",
  };
}

function BillingHistory({
  history,
  timeZone,
  totalPaidMinor,
  totalPaidCurrency,
  paidInvoices,
  pendingPackageId,
}: {
  history: PlatformPaymentEntry[];
  timeZone: string;
  totalPaidMinor: number;
  totalPaidCurrency: string;
  paidInvoices: number;
  /** When a succeeded entry funded the package now sitting in "Upcoming
   * plan", the row says so — otherwise a paid invoice sitting above a
   * still-on-trial current subscription reads like a billing mistake
   * ("I already paid, so why am I still on trial?"). */
  pendingPackageId: string | null;
}) {
  return (
    <section className="border-2 border-ink bg-paper" aria-labelledby="billing-history-title">
      <div className="flex items-start justify-between gap-4 border-b border-line px-4 py-3.5 sm:px-5">
        <div>
          <h2 id="billing-history-title" className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">
            Billing history
          </h2>
          <p className="mt-1 text-[11.5px] text-mute">
            <span className="sm:hidden">
              {history.length.toLocaleString("en-IN")} {history.length === 1 ? "payment" : "payments"}
            </span>
            <span className="hidden sm:inline">View and download your invoices.</span>
          </p>
        </div>
        <dl className="flex shrink-0 gap-5 text-right">
          <div>
            <dt className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute">Total paid</dt>
            <dd className="mt-0.5 text-[12.5px] font-bold text-ink">{formatMinorRounded(totalPaidMinor, totalPaidCurrency)}</dd>
          </div>
          <div className="hidden sm:block">
            <dt className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute">Invoices</dt>
            <dd className="mt-0.5 text-[12.5px] font-bold text-ink">{paidInvoices.toLocaleString("en-IN")}</dd>
          </div>
        </dl>
      </div>

      {history.length === 0 ? (
        <p className="px-4 py-8 text-center text-[12px] text-mute">No billing history yet.</p>
      ) : (
        <>
          <div className="hidden grid-cols-[0.9fr_0.9fr_2.1fr_1fr_0.9fr_0.9fr] bg-sand/55 px-5 py-2 text-[9.5px] font-bold text-ink md:grid">
            <span>Date</span>
            <span>Invoice</span>
            <span>Description</span>
            <span>Amount</span>
            <span>Status</span>
            <span className="text-right">Actions</span>
          </div>
          <div className="divide-y divide-line">
            {history.map((entry) => {
              const status = paymentStatus(entry);
              const invoiceHref = `/api/platform-invoices/${entry.id}`;
              const servicePeriod =
                entry.periodStart && entry.periodEnd
                  ? `${formatDate(entry.periodStart, timeZone)} – ${formatDate(entry.periodEnd, timeZone)}`
                  : null;
              const fundsUpcoming = entry.status === "succeeded" && pendingPackageId !== null && entry.packageId === pendingPackageId;
              return (
                <div key={entry.id}>
                  <div className="hidden grid-cols-[0.9fr_0.9fr_2.1fr_1fr_0.9fr_0.9fr] items-center gap-2 px-5 py-3 text-[11.5px] md:grid">
                    <span>{formatDate(entry.paidAt ?? entry.createdAt, timeZone)}</span>
                    <span className="font-bold">{entry.invoiceNumber ?? "—"}</span>
                    <span className="min-w-0">
                      <span className="block font-bold">{entry.packageName ?? "MyFitDesk plan"}</span>
                      {servicePeriod ? <span className="block text-[10.5px] font-medium text-mute">{servicePeriod}</span> : null}
                      {fundsUpcoming ? (
                        <span className="mt-0.5 inline-flex px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-accent">
                          Starts {formatDate(entry.periodStart, timeZone)}
                        </span>
                      ) : null}
                    </span>
                    <span className="font-bold tabular-nums">{formatMinorRounded(entry.amountMinor, entry.currency)}</span>
                    <span><StatusBadge label={status.label} tone={status.tone} /></span>
                    <span className="text-right">
                      {entry.invoiceNumber && entry.status === "succeeded" ? (
                        <a href={invoiceHref} className="inline-flex items-center gap-1.5 font-bold text-ink underline decoration-line underline-offset-4 hover:decoration-ink">
                          <DownloadIcon size={13} aria-hidden /> Download
                        </a>
                      ) : (
                        <span className="text-mute">—</span>
                      )}
                    </span>
                  </div>

                  <div className="px-4 py-3.5 md:hidden">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[13px] font-bold text-ink">{entry.packageName ?? "MyFitDesk plan"}</p>
                        <p className="mt-0.5 text-[11px] text-mute">
                          {formatDate(entry.paidAt ?? entry.createdAt, timeZone)}
                          {entry.invoiceNumber ? ` · ${entry.invoiceNumber}` : ""}
                        </p>
                        {servicePeriod ? <p className="mt-0.5 text-[10.5px] text-mute">Coverage · {servicePeriod}</p> : null}
                        {fundsUpcoming ? (
                          <p className="mt-1 text-[10.5px] font-bold uppercase tracking-[0.06em] text-accent">
                            Starts {formatDate(entry.periodStart, timeZone)}
                          </p>
                        ) : null}
                      </div>
                      <StatusBadge label={status.label} tone={status.tone} />
                    </div>
                    <div className="mt-3 flex min-h-7 items-center justify-between gap-3 border-t border-line pt-2.5">
                      <span className="text-[14px] font-bold tabular-nums text-ink">{formatMinorRounded(entry.amountMinor, entry.currency)}</span>
                      {entry.invoiceNumber && entry.status === "succeeded" ? (
                        <a href={invoiceHref} className="inline-flex items-center gap-1.5 text-[11.5px] font-bold text-ink underline decoration-line underline-offset-4 hover:decoration-ink">
                          <DownloadIcon size={13} aria-hidden /> Invoice
                        </a>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));

  if (ctx.role !== "owner") {
    return <div className="px-4 py-10 text-center text-sm text-mute md:px-8">Only an owner can see billing.</div>;
  }

  const supabase = await createClient();
  const [billingModel, packages, plans, subscription, history, usage] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        getBillingModel(client),
        listActivePackages(client),
        listActivePlans(client),
        getOrganizationSubscription(client, ctx.organization.id),
        listPlatformPayments(client, ctx.organization.id),
        getPlanUsage(client, ctx),
      ]),
    "dashboard/billing",
  );

  const access = ctx.billing;
  const autopay = await getAutoPayView(supabase, ctx.organization.id, billingModel);
  const configured = isPlatformBillingConfigured();
  const timeZone = ctx.organization.default_timezone;
  const pending = subscription?.pendingPackage ?? null;
  const paidHistory = history.filter((entry) => entry.status === "succeeded");
  const totalPaidMinor = paidHistory.reduce((sum, entry) => sum + entry.amountMinor, 0);
  const totalPaidCurrency = paidHistory[0]?.currency ?? ctx.organization.default_currency;
  const latestCurrentPayment = paidHistory.find((entry) => entry.packageId === subscription?.packageId);
  const currentPriceMinor = latestCurrentPayment?.amountMinor ?? subscription?.packagePriceMinor ?? null;
  const currentCurrency = latestCurrentPayment?.currency ?? subscription?.packageCurrency ?? ctx.organization.default_currency;
  const currentPackageId = access.state === "trialing" ? null : (subscription?.packageId ?? null);
  // With the next plan already bought, renewing the current one has nothing left to do.
  const canRenewCurrent =
    !pending &&
    access.state !== "trialing" &&
    (access.state !== "active" || access.status === "cancelled" || (access.daysUntilExpiry ?? 999) <= 30);

  const currentInLegacyList = packages.some((p) => p.id === currentPackageId);
  const currentInDynamicList = plans.some((p) => p.cycles.some((cycle) => cycle.id === currentPackageId));
  const currentInActiveList = billingModel === "dynamic" ? currentInDynamicList : currentInLegacyList;
  const renewalPackage = currentPackageId && !currentInActiveList
    ? await getRenewalPackage(supabase, currentPackageId)
    : null;

  const badge = accessBadge(access);
  const daysRemaining = Math.max(0, access.daysUntilExpiry ?? 0);
  const isTrial = access.state === "trialing";
  const currentTitle = isTrial ? "Free Trial" : (subscription?.packageName ?? "MyFitDesk access");
  const outlook = autopay.subscription?.enabled
    ? { title: "Automatic renewal", message: "Your mandate is authorized. View AutoPay below for your next charge and renewal status." }
    : subscriptionOutlook({ access, pending, isTrial, timeZone });

  const catalogue = (
    <>
      {renewalPackage && !pending ? (
        <div className="flex flex-col gap-3 border-[1.5px] border-ink p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Your current plan</p>
            <p className="mt-1 font-display text-lg">{renewalPackage.name}</p>
          </div>
          <div className="sm:w-44">
            {canRenewCurrent ? (
              renewalPackage.isDynamic ? (
                <PlanCheckoutButton cycleId={renewalPackage.id} label="Renew plan" variant="primary" />
              ) : (
                <BillingCheckoutButton packageId={renewalPackage.id} label="Renew plan" variant="primary" />
              )
            ) : (
              <Button variant="secondary" fullWidth icon={ConfirmIcon} disabled>
                Current plan
              </Button>
            )}
          </div>
        </div>
      ) : null}

      {billingModel === "dynamic" ? (
        plans.length === 0 ? (
          <div className="border-[1.5px] border-line px-6 py-9 text-center text-[12px] text-mute">No plans are available yet.</div>
        ) : (
          <PlanPicker
            plans={plans}
            currentPackageId={currentPackageId}
            upcomingPackageId={pending?.packageId ?? null}
            canRenewCurrent={canRenewCurrent}
          />
        )
      ) : packages.length === 0 ? (
        <div className="border-[1.5px] border-line px-6 py-9 text-center text-[12px] text-mute">No plans are available yet.</div>
      ) : (
        <PackagePicker
          packages={packages}
          currentPackageId={currentPackageId}
          upcomingPackageId={pending?.packageId ?? null}
          canRenewCurrent={canRenewCurrent}
        />
      )}
    </>
  );

  return (
    <div className="flex flex-col gap-4 px-4 py-5 md:px-8 md:py-7">
      <PageHeader
        eyebrow="Account"
        title="Subscription & Billing"
        subtitle="Manage your subscription, plan usage and billing."
      />

      {access.state === "read_only" ? (
        <section className="border-[1.5px] border-accent bg-accent/8 px-4 py-3.5" aria-label="Subscription expired">
          <p className="text-[10px] font-bold uppercase tracking-[0.13em] text-accent">Subscription expired</p>
          <p className="mt-1 text-[13px] font-bold text-ink">Your account is currently read-only.</p>
          <p className="mt-1 text-[11.5px] leading-relaxed text-mute">
            Your records are safe. Activate or renew a plan to add and edit information again.
          </p>
        </section>
      ) : null}

      <section className="grid border-2 border-ink bg-paper p-4 sm:p-5 md:grid-cols-[minmax(0,1fr)_270px] md:gap-7" aria-labelledby="current-subscription-title">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">Current subscription</p>
          <div className="mt-2 flex flex-wrap items-center gap-2.5">
            <h2 id="current-subscription-title" className="font-display text-[26px] leading-none tracking-[-0.03em] sm:text-[30px]">
              {currentTitle}
            </h2>
            <StatusBadge label={badge.label} tone={badge.tone} />
          </div>

          {isTrial ? (
            <>
              <p className="mt-2 text-[16px] font-bold text-ink">
                {daysRemaining} {daysRemaining === 1 ? "day" : "days"} remaining
              </p>
              <p className="mt-1 text-[12px] text-mute">Premium features are available during your trial.</p>
              <dl className="mt-3 grid border-t border-line sm:grid-cols-2 sm:divide-x sm:divide-line">
                <Detail label="Trial ends on" value={formatDate(subscription?.currentPeriodEnd ?? null, timeZone)} />
                <Detail label="Days remaining" value={`${daysRemaining} ${daysRemaining === 1 ? "day" : "days"}`} />
              </dl>
            </>
          ) : (
            <>
              {currentPriceMinor !== null ? (
                <p className="mt-2 text-[16px] font-bold text-ink">
                  {formatMinorRounded(currentPriceMinor, currentCurrency)} / {periodNoun(subscription?.packageBillingPeriod ?? null)}
                </p>
              ) : null}
              <p className="mt-1 text-[12px] text-mute">
                {access.state === "grace"
                  ? "Your paid period has ended, but full access remains available during the grace period."
                  : access.status === "cancelled"
                    ? "Your plan remains active until the current period ends and will not renew automatically."
                    : "Your plan is active and your gym data remains fully available."}
              </p>
              <dl className="mt-3 grid border-t border-line sm:grid-cols-2 sm:divide-x sm:divide-line">
                <Detail
                  label={subscription?.currentPeriodStart ? "Current period" : "Access through"}
                  value={
                    subscription?.currentPeriodStart
                      ? `${formatDate(subscription.currentPeriodStart, timeZone)} → ${formatDate(subscription.currentPeriodEnd, timeZone)}`
                      : formatDate(subscription?.currentPeriodEnd ?? null, timeZone)
                  }
                />
                <Detail
                  label={subscription?.autoRenew ? "Next renewal" : access.status === "cancelled" ? "Ends on" : "Plan ends"}
                  value={formatDate(subscription?.currentPeriodEnd ?? null, timeZone)}
                />
              </dl>
            </>
          )}
        </div>

        <aside className="mt-4 flex gap-3 bg-sand/65 p-4 md:mt-0 md:flex-col md:justify-center" aria-label="What happens next">
          <SubscriptionIcon size={27} className="shrink-0 text-accent" aria-hidden />
          <div>
            <p className="text-[13px] font-bold text-ink">{outlook.title}</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-mute">{outlook.message}</p>
          </div>
        </aside>
      </section>

      {pending ? (
        <section className="grid border-2 border-ink bg-paper p-4 sm:p-5 md:grid-cols-[minmax(0,1fr)_270px] md:gap-7" aria-labelledby="upcoming-plan-title">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">Upcoming plan</p>
            <div className="mt-2 flex flex-wrap items-center gap-2.5">
              <h2 id="upcoming-plan-title" className="font-display text-[24px] leading-none tracking-[-0.03em] sm:text-[28px]">
                {pending.packageName ?? "MyFitDesk plan"}
              </h2>
              <StatusBadge label="Upcoming" tone="gold" />
            </div>
            {pending.priceMinor !== null ? (
              <p className="mt-2 text-[16px] font-bold text-ink">
                {formatMinorRounded(pending.priceMinor, pending.currency ?? ctx.organization.default_currency)} / {periodNoun(pending.billingPeriod)}
              </p>
            ) : null}
            <dl className="mt-3 grid border-t border-line sm:grid-cols-2 sm:divide-x sm:divide-line">
              <Detail label="Starts on" value={formatDate(pending.periodStart, timeZone)} />
              <Detail label="Next renewal" value={formatDate(pending.periodEnd, timeZone)} />
            </dl>
          </div>

          <aside className="mt-4 flex flex-col items-start justify-center border-t border-line pt-4 md:mt-0 md:border-l md:border-t-0 md:pl-7 md:pt-0">
            <p className="text-[12.5px] leading-relaxed text-mute">
              Your {pending.packageName ?? "upcoming"} plan will automatically start when your {isTrial ? "trial" : "current plan"} ends.
            </p>
            <div className="mt-3 w-full">
              <ActivateUpcomingPlanButton
                packageName={pending.packageName ?? "plan"}
                currentPeriodLabel={isTrial ? "free trial" : "current plan"}
              />
            </div>
          </aside>
        </section>
      ) : null}

      <PlanUsagePanel usage={usage} />
      <AutoPayPanel view={autopay} timeZone={timeZone} />

      <section className="flex flex-col gap-3 pt-2" aria-labelledby="change-plan-title">
        <div>
          <h2 id="change-plan-title" className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">
            {currentPackageId || pending ? "Change plan" : "Choose a plan"}
          </h2>
          {pending ? null : (
            <p className="mt-1 text-[11.5px] text-mute">Compare billing periods and choose what fits your gym.</p>
          )}
        </div>

        {!configured ? (
          <div className="flex items-start gap-2.5 border-[1.5px] border-line bg-sand/40 px-4 py-3">
            <SubscriptionIcon size={18} className="mt-0.5 shrink-0 text-mute" aria-hidden />
            <div>
              <p className="text-[12.5px] font-bold text-ink">Online plan purchase is currently unavailable</p>
              <p className="mt-0.5 text-[11.5px] text-mute">
                {pending
                  ? "Your next plan is already scheduled above. Contact MyFitDesk support if you'd like to change it."
                  : "Contact MyFitDesk support if you'd like to change your subscription."}
              </p>
            </div>
          </div>
        ) : (
          pending ? (
            <ChangeUpcomingPlan
              message={`${pending.packageName ?? "Your next plan"} is scheduled to start on ${formatDate(pending.periodStart, timeZone)}. If you pick a different plan, it will replace the scheduled one as your next plan.`}
            >
              {catalogue}
            </ChangeUpcomingPlan>
          ) : (
            catalogue
          )
        )}
      </section>

      <BillingHistory
        history={history}
        timeZone={timeZone}
        totalPaidMinor={totalPaidMinor}
        totalPaidCurrency={totalPaidCurrency}
        paidInvoices={paidHistory.length}
        pendingPackageId={pending?.packageId ?? null}
      />

      <Link href="/dashboard/settings" className="py-1 text-center text-[11.5px] font-bold text-accent underline underline-offset-2">
        Back to settings
      </Link>
    </div>
  );
}
