import { redirect } from "next/navigation";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { formatBillingDate } from "@/features/billing/access";
import { getOrganizationSubscription } from "@/features/billing/queries";
import { OnboardingShell, OnboardingHeading } from "@/components/onboarding/OnboardingShell";
import { OverviewIcon } from "@/core/ui/icons";
import { Button } from "@/components/Button";

/**
 * Screen 5 — "Setup Complete". Reached either from the subscription screen's
 * checkout success (BillingCheckoutButton/PlanCheckoutButton's
 * activatedHref) or its "Continue with my 14-day free trial" link — never
 * directly, since getSessionContext() itself redirects anyone without an org
 * membership yet back to /onboarding/finish.
 */
export default async function OnboardingCompletePage() {
  const ctx = await getSessionContext();

  if (ctx.role !== "owner") {
    redirect("/dashboard");
  }

  const supabase = await createClient();
  const subscription = await getOrganizationSubscription(supabase, ctx.organization.id);
  const timeZone = ctx.organization.default_timezone;

  const isTrial = !subscription || subscription.status === "trialing";
  const periodEndDate = subscription ? new Date(subscription.currentPeriodEnd) : ctx.billing.periodEnd;
  const periodEndLabel = periodEndDate && !Number.isNaN(periodEndDate.getTime()) ? formatBillingDate(periodEndDate, timeZone) : null;

  const location = [ctx.organization.city, ctx.organization.state].filter(Boolean).join(", ");
  const initials = ctx.organization.name
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <OnboardingShell current={4}>
      <div className="flex flex-col items-center gap-5 pt-3 text-center">
        <div className="flex h-[88px] w-[88px] items-center justify-center overflow-hidden border border-[#d9cfc3] bg-white p-1.5">
          {ctx.organization.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={ctx.organization.logo_url} alt="" className="max-h-full max-w-full object-contain" />
          ) : (
            <span className="text-[30px] font-bold text-accent">{initials}</span>
          )}
        </div>

        <OnboardingHeading title="You're all set">{ctx.organization.name} is ready to take members.</OnboardingHeading>

        <div className="w-full max-w-[420px] border border-[#e4dbcf] bg-white text-left">
          <SummaryRow
            label="Plan"
            value={isTrial ? "14-day free trial" : (subscription?.packageName ?? "Active")}
          />
          {periodEndLabel ? <SummaryRow label={isTrial ? "Trial ends" : "Renews"} value={periodEndLabel} /> : null}
          {location ? <SummaryRow label="Location" value={location} /> : null}
        </div>

        <Button variant="primary" fullWidth icon={OverviewIcon} href="/dashboard" className="max-w-[420px]">
          Go to dashboard
        </Button>
      </div>
    </OnboardingShell>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 border-b border-[#e4dbcf] px-4 py-3.5 text-sm last:border-b-0">
      <span className="text-mute2">{label}</span>
      <span className="text-right font-semibold">{value}</span>
    </div>
  );
}
