import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { formatMinor } from "@/core/money/format";
import { listActivePackages } from "@/features/billing/queries";
import { isPlatformBillingConfigured } from "@/features/billing/server/platform-gateway";
import { OnboardingCheckoutButton } from "@/features/onboarding/components/OnboardingCheckoutButton";

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * Onboarding step 2 of "Onboarding → Select Subscription → Payment/Trial →
 * Dashboard" — reached only from completeGymSignup's redirect
 * (features/onboarding/actions.ts), i.e. only by the gym owner who just
 * created this organization. A staff or trainer never lands here: they are
 * created through the invite-accept flow, not complete_gym_signup, so this
 * route simply never appears in their path — the same "use the existing
 * role system, don't build a second one" rule as the rest of this app.
 *
 * The 14-day trial (migration 0028's create_default_subscription trigger)
 * already started the moment complete_gym_signup created the organization
 * row, a moment ago. This screen doesn't start anything — it just lets the
 * new owner either buy a package now or continue on the trial they already
 * have, reusing the exact same package list and checkout as
 * /dashboard/billing (no duplicate subscription logic).
 */
export default async function OnboardingSubscriptionPage() {
  const ctx = await getSessionContext();

  // Defensive only: staff/trainers reach the dashboard through a different
  // path entirely and should never hit this URL, but if one does, this is
  // not their screen.
  if (ctx.role !== "owner") {
    redirect("/dashboard");
  }

  const supabase = await createClient();
  const packages = await listActivePackages(supabase);
  const configured = isPlatformBillingConfigured();
  const trialEnds = ctx.billing.periodEnd ? formatDate(ctx.billing.periodEnd.toISOString()) : null;

  return (
    <div className="flex min-h-screen flex-col items-center px-4 py-10">
      <div className="flex w-full max-w-4xl flex-col gap-6">
        <div className="flex flex-col gap-2 text-center">
          <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
            {ctx.organization.name}
          </span>
          <h1 className="font-display text-[26px] leading-[1.05] tracking-[-0.03em]">
            Choose your MyFitDesk package
          </h1>
          <p className="mx-auto max-w-md text-[13px] leading-relaxed text-mute">
            {trialEnds
              ? `Your 14-day free trial is already running and ends on ${trialEnds}. Pick a package now, or continue on the trial and choose later from Subscription in the dashboard.`
              : "Pick a package to get started, or continue on your free trial and choose later."}
          </p>
        </div>

        {!configured ? (
          <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-10 text-center">
            <span className="font-display text-base">Online payment isn&apos;t set up yet</span>
            <p className="text-[12px] text-mute">
              You can still use your free trial — packages can be bought from Subscription once
              online payment is configured.
            </p>
          </div>
        ) : packages.length === 0 ? (
          <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-10 text-center">
            <span className="font-display text-base">No packages available yet</span>
            <p className="text-[12px] text-mute">Continue on your free trial for now.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-3 md:grid md:grid-cols-3">
            {packages.map((p) => (
              <div key={p.id} className="flex h-full flex-col gap-3 border-[1.5px] border-line p-4">
                <div className="flex flex-col gap-1">
                  <span className="font-display text-base">{p.name}</span>
                  <span className="font-display text-2xl">{formatMinor(p.priceMinor, p.currency)}</span>
                  <span className="text-[11.5px] text-mute">
                    per {p.billingPeriod === "yearly" ? "year" : "month"} · {p.durationDays} days
                  </span>
                </div>

                {p.description ? <p className="text-[12px] text-mute">{p.description}</p> : null}

                <ul className="flex flex-col gap-1 border-b-[1.5px] border-line pb-3 text-[12px]">
                  <li className="flex items-center justify-between gap-2">
                    <span className="text-mute">Branches</span>
                    <span className="font-bold">{p.maxBranches ?? "Unlimited"}</span>
                  </li>
                  <li className="flex items-center justify-between gap-2">
                    <span className="text-mute">Members</span>
                    <span className="font-bold">{p.maxMembers ?? "Unlimited"}</span>
                  </li>
                  <li className="flex items-center justify-between gap-2">
                    <span className="text-mute">Staff logins</span>
                    <span className="font-bold">{p.maxStaff ?? "Unlimited"}</span>
                  </li>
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

                <OnboardingCheckoutButton packageId={p.id} label="Choose this package" />
              </div>
            ))}
          </div>
        )}

        <Link
          href="/dashboard"
          className="press-scale w-full border-[1.5px] border-ink py-3 text-center text-[12.5px] font-bold text-ink transition hover:bg-ink hover:text-sand"
        >
          Continue with my 14-day free trial
        </Link>
      </div>
    </div>
  );
}
