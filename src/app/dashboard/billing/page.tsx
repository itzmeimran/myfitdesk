import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { formatMinor } from "@/core/money/format";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { statusPillClass } from "@/core/ui/status-style";
import { formatBillingDate, type BillingAccess } from "@/features/billing/access";
import {
  listActivePackages,
  getOrganizationSubscription,
  listPlatformPayments,
  getBillingModel,
  listActivePlans,
  getRenewalPackage,
} from "@/features/billing/queries";
import { isPlatformBillingConfigured } from "@/features/billing/server/platform-gateway";
import { PackagePicker } from "@/features/billing/components/PackagePicker";
import { PlanPicker } from "@/features/billing/components/PlanPicker";
import { BillingCheckoutButton } from "@/features/billing/components/BillingCheckoutButton";
import { PlanCheckoutButton } from "@/features/billing/components/PlanCheckoutButton";
import { PlanUsagePanel } from "@/features/billing/components/PlanUsagePanel";
import { getPlanUsage } from "@/features/billing/plan-usage";

/** Dates here are formatted in the gym's own timezone, not the server's —
 * see formatBillingDate. `current_period_end` is a timestamptz, so an IST
 * gym reads a day early for the last 5½ hours of every day otherwise, and
 * would disagree with the header's own subscription pill. */
function formatDate(iso: string | null, timeZone: string): string {
  if (!iso) return "—";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "—" : formatBillingDate(date, timeZone);
}

const STATE_LABEL: Record<string, string> = {
  trialing: "Free trial",
  active: "Active",
  grace: "Payment overdue",
  read_only: "Expired — read-only",
};

/** The one-sentence status line (req: "Active" / "Free Trial" / "Expiring
 * Soon" / "Expired" — always built from the real subscription dates, never
 * a hardcoded label). */
function statusSentence(
  access: BillingAccess,
  planName: string,
  periodEndIso: string | null,
  timeZone: string,
): string {
  const periodEnd = formatDate(periodEndIso, timeZone);
  if (access.state === "read_only") {
    return `Your subscription expired on ${periodEnd}. Your account is currently in read-only mode.`;
  }
  if (access.state === "grace") {
    const d = access.daysUntilReadOnly ?? 0;
    return `Your subscription expired on ${periodEnd}. You have ${d} more ${d === 1 ? "day" : "days"} of full access before read-only mode begins.`;
  }
  if (access.state === "trialing") {
    const d = access.daysUntilExpiry ?? 0;
    return d <= 0 ? "Your free trial ends today." : `Your free trial ends in ${d} ${d === 1 ? "day" : "days"}.`;
  }
  // Cancelled but still inside the paid period: fully active, yet it will
  // not renew. Saying "active until" without saying why it stops there
  // reads as a renewal date, which is the one thing it isn't.
  if (access.status === "cancelled") {
    return `Your ${planName} plan is cancelled and stays active until ${periodEnd}. It won't renew after that.`;
  }
  const d = access.daysUntilExpiry;
  if (d !== null && d <= 7) {
    return `Your ${planName} plan expires in ${d} ${d === 1 ? "day" : "days"}.`;
  }
  return `Your ${planName} plan is active until ${periodEnd}.`;
}

/**
 * The gym owner's own billing screen: what package they are on, when it
 * runs out, and how to renew. This is MyFitDesk charging the gym — not the
 * gym charging its members, which lives at /dashboard/payments.
 *
 * Owner-only. Staff and trainers have no business seeing what the gym pays
 * for its software, matching the same rule that makes gym revenue
 * owner-only (migration 0025).
 */
export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));

  if (ctx.role !== "owner") {
    return (
      <div className="px-4 py-10 text-center text-sm text-mute md:px-8">
        Only an owner can see billing.
      </div>
    );
  }

  const supabase = await createClient();
  const [billingModel, packages, plans, subscription, history] = await Promise.all([
    getBillingModel(supabase),
    listActivePackages(supabase),
    listActivePlans(supabase),
    getOrganizationSubscription(supabase, ctx.organization.id),
    listPlatformPayments(supabase, ctx.organization.id),
  ]);

  const access = ctx.billing;
  const configured = isPlatformBillingConfigured();
  const planName = subscription?.packageName ?? "MyFitDesk";
  const usage = await getPlanUsage(supabase, ctx);
  const periodEndIso = subscription?.currentPeriodEnd ?? null;
  const timeZone = ctx.organization.default_timezone;

  // Renewal continuity: the buyer's own current package must stay
  // renewable no matter which catalogue is globally active right now. If
  // it isn't already present in whichever list is about to render below,
  // fetch it directly (works for a legacy or a dynamic row identically)
  // and show a dedicated renew affordance instead of the picker grid.
  const currentInLegacyList = packages.some((p) => p.id === subscription?.packageId);
  const currentInDynamicList = plans.some((p) => p.cycles.some((c) => c.id === subscription?.packageId));
  const currentInActiveList = billingModel === "dynamic" ? currentInDynamicList : currentInLegacyList;
  const renewalPackage =
    subscription?.packageId && !currentInActiveList
      ? await getRenewalPackage(supabase, subscription.packageId)
      : null;

  // "Lifetime paid to MyFitDesk" — the same figure the platform-admin card
  // shows (admin_myfitdesk's Subscription & Billing tab), computed from the
  // history this page already loaded rather than a second query.
  const succeededHistory = history.filter((h) => h.status === "succeeded");
  const lifetimePaidMinor = succeededHistory.reduce((sum, h) => sum + h.amountMinor, 0);
  const lifetimeCurrency = succeededHistory[0]?.currency ?? ctx.organization.default_currency;
  const averagePaidMinor =
    succeededHistory.length > 0 ? Math.round(lifetimePaidMinor / succeededHistory.length) : 0;

  const pending = subscription?.pendingPackage ?? null;

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      {/* ── Expired: prominent, clean notice ────────────────────────────── */}
      {access.state === "read_only" ? (
        <section className="flex flex-col gap-1.5 border-[1.5px] border-accent bg-accent/10 px-4 py-3.5">
          <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-accent">
            Subscription expired
          </span>
          <p className="text-[13.5px] font-bold text-ink">
            Your subscription expired on {formatDate(periodEndIso, timeZone)}.
          </p>
          <p className="text-[12px] text-mute">
            Your account is in read-only mode — you can still see every member, payment and report.
            Adding, editing or deleting anything is paused until you renew. Nothing has been deleted.
          </p>
        </section>
      ) : null}

      {/* ── Current plan — same card shape as the platform-admin "Current
          subscription" panel (admin_myfitdesk's Subscription & Billing
          tab): a bordered panel with the plan details on the left and a
          dark "lifetime paid" figure on the right. ─────────────────────── */}
      <section className="flex flex-col gap-4 border-2 border-ink bg-paper p-4 md:flex-row">
        <div className="flex flex-1 flex-col gap-2.5">
          <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Your package</span>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-display text-[26px] tracking-[-0.03em]">
              {subscription?.packageName ?? "No package selected"}
            </span>
            {/* A cancelled package inside its paid period resolves to state
                "active" — true of its access, misleading as a label, since
                nothing will renew. Named for what it is, matching the header
                pill. */}
            <span
              className={`px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ${statusPillClass(
                access.state === "read_only"
                  ? "expired"
                  : access.status === "cancelled" && access.state === "active"
                    ? "cancelled"
                    : "active",
              )}`}
            >
              {access.status === "cancelled" && access.state === "active"
                ? "Cancelled"
                : (STATE_LABEL[access.state] ?? access.state)}
            </span>
          </div>

          <p className="text-[13px] font-medium text-ink">
            {statusSentence(access, planName, periodEndIso, timeZone)}
          </p>

          <dl className="flex flex-col">
            <Detail
              k={
                access.state === "read_only"
                  ? "Expired on"
                  : access.status === "cancelled"
                    ? "Ends on"
                    : "Renews on"
              }
              v={formatDate(periodEndIso, timeZone)}
            />
            <Detail
              k="Read-only from"
              v={access.readOnlyFrom ? formatDate(access.readOnlyFrom.toISOString(), timeZone) : "—"}
            />
          </dl>

          {access.state === "grace" ? (
            <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              Your package has expired. You keep full access for{" "}
              {access.daysUntilReadOnly ?? 0} more {access.daysUntilReadOnly === 1 ? "day" : "days"},
              then the dashboard becomes read-only until you renew.
            </p>
          ) : null}
          {access.state === "trialing" && !pending ? (
            <p className="text-[12px] text-mute">
              You&apos;re on the free trial. Pick a package below to keep full access after{" "}
              {formatDate(periodEndIso, timeZone)}.
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-2 bg-ink p-4 text-paper md:w-[240px] md:flex-shrink-0">
          <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute3">
            Lifetime paid to MyFitDesk
          </span>
          <span className="font-display text-[32px] tracking-[-0.035em] text-hi">
            {formatMinor(lifetimePaidMinor, lifetimeCurrency)}
          </span>
          <span className="text-[12px] leading-relaxed text-mute3">
            {succeededHistory.length > 0
              ? `${succeededHistory.length.toLocaleString("en-IN")} invoice${succeededHistory.length === 1 ? "" : "s"} on file`
              : "No invoices yet"}
          </span>
          {succeededHistory.length > 0 ? (
            <span className="mt-auto border-t border-ink2 pt-2.5 text-[11.5px] text-mute3">
              Average {formatMinor(averagePaidMinor, lifetimeCurrency)} / invoice
            </span>
          ) : null}
        </div>
      </section>

      {/* ── Upcoming package — closes the gap between an admin assigning a
          package to a gym that's still mid-trial (or mid-period) and that
          package actually starting: it's queued, not applied, so it never
          touches today's access/price/caps, and this is the one place that
          says so. Cleared automatically once the activate-pending-
          subscriptions cron promotes it at periodStart. ─────────────────── */}
      {pending ? (
        <section className="flex flex-col gap-2 border-[1.5px] border-hi bg-hi/12 px-4 py-3.5">
          <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-ink2">Upcoming package</span>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="font-display text-lg">{pending.packageName ?? "Package"}</span>
            {pending.priceMinor != null ? (
              <span className="text-[13px] font-bold text-ink">
                {formatMinor(pending.priceMinor, pending.currency ?? "INR")}
                {pending.billingPeriod ? ` per ${pending.billingPeriod}` : ""}
              </span>
            ) : null}
          </div>
          <p className="text-[12px] leading-relaxed text-ink2">
            Starts automatically on {formatDate(pending.periodStart, timeZone)}, the day your{" "}
            {access.state === "trialing" ? "free trial" : `${planName} plan`} ends — it won&apos;t change your
            access, price or limits before then.
          </p>
        </section>
      ) : null}

      <PlanUsagePanel usage={usage} />

      {/* ── Packages ─────────────────────────────────────────────────── */}
      <section className="flex flex-col gap-3">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
          {subscription?.packageId ? "Change or renew" : "Choose a package"}
        </span>

        {!configured ? (
          <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-10 text-center">
            <span className="font-display text-base">Online payment isn&apos;t set up</span>
            <p className="text-[12px] text-mute">
              This deployment has no Razorpay keys configured, so packages can&apos;t be bought here yet.
            </p>
          </div>
        ) : (
          <>
            {renewalPackage ? (
              <div className="flex flex-col gap-2 border-[1.5px] border-ink p-4">
                <div className="flex flex-col gap-1">
                  <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
                    Your current plan
                  </span>
                  <span className="font-display text-lg">{renewalPackage.name}</span>
                </div>
                {renewalPackage.isDynamic ? (
                  <PlanCheckoutButton cycleId={renewalPackage.id} label="Renew" variant="primary" />
                ) : (
                  <BillingCheckoutButton packageId={renewalPackage.id} label="Renew" variant="primary" />
                )}
              </div>
            ) : null}

            {billingModel === "dynamic" ? (
              plans.length === 0 ? (
                <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-10 text-center">
                  <span className="font-display text-base">No plans available yet</span>
                  <p className="text-[12px] text-mute">
                    MyFitDesk hasn&apos;t published any plans. Your access is unaffected in the meantime.
                  </p>
                </div>
              ) : (
                <PlanPicker plans={plans} currentPackageId={subscription?.packageId ?? null} />
              )
            ) : packages.length === 0 ? (
              <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-10 text-center">
                <span className="font-display text-base">No packages available yet</span>
                <p className="text-[12px] text-mute">
                  MyFitDesk hasn&apos;t published any packages. Your access is unaffected in the meantime.
                </p>
              </div>
            ) : (
              <PackagePicker packages={packages} currentPackageId={subscription?.packageId ?? null} />
            )}
          </>
        )}
      </section>

      {/* ── History ──────────────────────────────────────────────────── */}
      <section className="flex flex-col gap-3">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Billing history</span>
        {history.length === 0 ? (
          <p className="border-[1.5px] border-line px-4 py-6 text-center text-[12px] text-mute">
            No payments yet.
          </p>
        ) : (
          <div className="flex flex-col">
            {history.map((h) => (
              <div
                key={h.id}
                className="flex items-center justify-between gap-3 border-b-[1.5px] border-line py-3 last:border-b-0"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="text-[13px] font-bold">{h.packageName ?? "Package"}</span>
                  <span className="text-[11.5px] text-mute">
                    {formatDate(h.paidAt ?? h.createdAt, timeZone)}
                    {h.invoiceNumber ? ` · ${h.invoiceNumber}` : ""}
                    {h.periodEnd ? ` · until ${formatDate(h.periodEnd, timeZone)}` : ""}
                  </span>
                </div>
                <div className="flex flex-col items-end gap-0.5">
                  <span className="text-[13px] font-bold">{formatMinor(h.amountMinor, h.currency)}</span>
                  {h.status !== "succeeded" ? (
                    <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-accent">
                      {h.status}
                    </span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <Link
        href="/dashboard/settings"
        className="py-1 text-center text-[11.5px] font-bold text-accent underline underline-offset-2"
      >
        Back to settings
      </Link>
    </div>
  );
}

/** A label/value row inside the current-package card — same dt/dd shape as
 * the platform-admin "Current subscription" panel this card is styled to
 * match. */
function Detail({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-line py-1.5 text-[12.5px]">
      <dt className="text-mute">{k}</dt>
      <dd className="text-right font-bold text-ink">{v}</dd>
    </div>
  );
}
