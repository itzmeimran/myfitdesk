import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { formatMinor } from "@/core/money/format";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { statusPillClass } from "@/core/ui/status-style";
import type { BillingAccess } from "@/features/billing/access";
import {
  listActivePackages,
  getOrganizationSubscription,
  listPlatformPayments,
} from "@/features/billing/queries";
import { isPlatformBillingConfigured } from "@/features/billing/server/platform-gateway";
import { BillingCheckoutButton } from "@/features/billing/components/BillingCheckoutButton";

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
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
function statusSentence(access: BillingAccess, planName: string, periodEndIso: string | null): string {
  const periodEnd = formatDate(periodEndIso);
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
  const [packages, subscription, history] = await Promise.all([
    listActivePackages(supabase),
    getOrganizationSubscription(supabase, ctx.organization.id),
    listPlatformPayments(supabase, ctx.organization.id),
  ]);

  const access = ctx.billing;
  const configured = isPlatformBillingConfigured();
  const planName = subscription?.packageName ?? "MyFitDesk";
  const periodEndIso = subscription?.currentPeriodEnd ?? null;

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      {/* ── Expired: prominent, clean notice ────────────────────────────── */}
      {access.state === "read_only" ? (
        <section className="flex flex-col gap-1.5 border-[1.5px] border-accent bg-accent/10 px-4 py-3.5">
          <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-accent">
            Subscription expired
          </span>
          <p className="text-[13.5px] font-bold text-ink">
            Your subscription expired on {formatDate(periodEndIso)}.
          </p>
          <p className="text-[12px] text-mute">
            Your account is in read-only mode — you can still see every member, payment and report.
            Adding, editing or deleting anything is paused until you renew. Nothing has been deleted.
          </p>
        </section>
      ) : null}

      {/* ── Current plan ─────────────────────────────────────────────── */}
      <section className="flex flex-col gap-3 border-[1.5px] border-line p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Your package</span>
            <span className="font-display text-lg">
              {subscription?.packageName ?? "No package selected"}
            </span>
          </div>
          <span className={statusPillClass(access.state === "read_only" ? "expired" : "active")}>
            {STATE_LABEL[access.state] ?? access.state}
          </span>
        </div>

        <p className="text-[13px] font-medium text-ink">{statusSentence(access, planName, periodEndIso)}</p>

        <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-[12.5px]">
          <Field
            label={access.state === "read_only" ? "Expired on" : "Renews on"}
            value={formatDate(periodEndIso)}
          />
          <Field
            label="Read-only from"
            value={access.readOnlyFrom ? formatDate(access.readOnlyFrom.toISOString()) : "—"}
          />
        </div>

        {access.state === "grace" ? (
          <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
            Your package has expired. You keep full access for{" "}
            {access.daysUntilReadOnly ?? 0} more {access.daysUntilReadOnly === 1 ? "day" : "days"},
            then the dashboard becomes read-only until you renew.
          </p>
        ) : null}
        {access.state === "trialing" ? (
          <p className="text-[12px] text-mute">
            You&apos;re on the free trial. Pick a package below to keep full access after{" "}
            {formatDate(periodEndIso)}.
          </p>
        ) : null}
      </section>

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
        ) : packages.length === 0 ? (
          <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-10 text-center">
            <span className="font-display text-base">No packages available yet</span>
            <p className="text-[12px] text-mute">
              MyFitDesk hasn&apos;t published any packages. Your access is unaffected in the meantime.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3 md:grid md:grid-cols-3">
            {packages.map((p) => {
              const isCurrent = subscription?.packageId === p.id;
              return (
                <div
                  key={p.id}
                  className={`flex h-full flex-col gap-3 border-[1.5px] p-3.5 ${isCurrent ? "border-ink" : "border-line"}`}
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-base">{p.name}</span>
                      {isCurrent ? (
                        <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
                          Current
                        </span>
                      ) : null}
                    </div>
                    <span className="font-display text-xl">{formatMinor(p.priceMinor, p.currency)}</span>
                    <span className="text-[11.5px] text-mute">
                      per {p.billingPeriod === "yearly" ? "year" : "month"} · {p.durationDays} days
                    </span>
                  </div>

                  {p.description ? <p className="text-[12px] text-mute">{p.description}</p> : null}

                  <ul className="flex flex-col gap-1 border-b-[1.5px] border-line pb-3 text-[12px]">
                    <Limit label="Branches" value={p.maxBranches} />
                    <Limit label="Members" value={p.maxMembers} />
                    <Limit label="Staff logins" value={p.maxStaff} />
                  </ul>

                  {p.features.length > 0 ? (
                    <ul className="flex flex-1 flex-col gap-1.5 text-[12px]">
                      {p.features.map((feature) => (
                        <li key={feature} className="flex items-start gap-1.5 leading-snug">
                          <span aria-hidden className="mt-[3px] text-accent">✓</span>
                          <span>{feature}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  <BillingCheckoutButton
                    packageId={p.id}
                    label={isCurrent ? "Renew" : "Choose"}
                    variant={isCurrent ? "primary" : "secondary"}
                  />
                </div>
              );
            })}
          </div>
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
                    {formatDate(h.paidAt ?? h.createdAt)}
                    {h.invoiceNumber ? ` · ${h.invoiceNumber}` : ""}
                    {h.periodEnd ? ` · until ${formatDate(h.periodEnd)}` : ""}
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

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">{label}</span>
      <span>{value}</span>
    </div>
  );
}

function Limit({ label, value }: { label: string; value: number | null }) {
  return (
    <li className="flex items-center justify-between gap-2">
      <span className="text-mute">{label}</span>
      <span className="font-bold">{value === null ? "Unlimited" : value}</span>
    </li>
  );
}
