import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { formatBillingDate } from "@/features/billing/access";
import { listActivePackages, listActivePlans, getBillingModel } from "@/features/billing/queries";
import { isPlatformBillingConfigured } from "@/features/billing/server/platform-gateway";
import { PackagePicker } from "@/features/billing/components/PackagePicker";
import { PlanPicker } from "@/features/billing/components/PlanPicker";

// Formatted in the gym's own timezone, not the server's — see
// formatBillingDate. `current_period_end` is a timestamptz, so an IST gym
// reads a day early for the last 5½ hours of every day otherwise.
function formatDate(date: Date | null, timeZone: string): string {
  return date ? formatBillingDate(date, timeZone) : "—";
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
  const [billingModel, packages, plans] = await Promise.all([
    getBillingModel(supabase),
    listActivePackages(supabase),
    listActivePlans(supabase),
  ]);
  const configured = isPlatformBillingConfigured();
  const trialEnds = ctx.billing.periodEnd
    ? formatDate(ctx.billing.periodEnd, ctx.organization.default_timezone)
    : null;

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
        ) : billingModel === "dynamic" ? (
          plans.length === 0 ? (
            <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-10 text-center">
              <span className="font-display text-base">No plans available yet</span>
              <p className="text-[12px] text-mute">Continue on your free trial for now.</p>
            </div>
          ) : (
            <PlanPicker plans={plans} mode="onboarding" />
          )
        ) : packages.length === 0 ? (
          <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-10 text-center">
            <span className="font-display text-base">No packages available yet</span>
            <p className="text-[12px] text-mute">Continue on your free trial for now.</p>
          </div>
        ) : (
          <PackagePicker packages={packages} mode="onboarding" />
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
