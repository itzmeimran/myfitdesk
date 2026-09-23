import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { formatBillingDate } from "@/features/billing/access";
import { getOrganizationSubscription } from "@/features/billing/queries";
import { OnboardingProgress } from "@/components/onboarding/OnboardingProgress";
import { ConfirmIcon } from "@/core/ui/icons";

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

  return (
    <div className="flex min-h-[100dvh] flex-col items-center px-4 py-8 sm:px-6 sm:py-10">
      <div className="flex w-full max-w-sm flex-col gap-5 sm:max-w-md">
        <OnboardingProgress current={4} />

        <div className="flex flex-col items-center gap-4 border-[1.5px] border-ink bg-paper px-6 py-10 text-center sm:px-10">
          <span
            className="flex h-14 w-14 items-center justify-center border-[1.5px] border-ink bg-hi text-ink"
            aria-hidden
          >
            <ConfirmIcon size={26} />
          </span>

          <div className="flex flex-col gap-2">
            <h1 className="font-display text-[24px] leading-[1.05] tracking-[-0.03em]">Your gym is ready.</h1>
            <p className="text-[13px] leading-relaxed text-mute">
              {ctx.organization.name} is ready to use on MyFitDesk.
            </p>
          </div>

          <div className="flex w-full flex-col gap-2.5 border-[1.5px] border-line bg-sand px-4 py-4 text-left">
            <SummaryRow label="Gym" value={ctx.organization.name} />
            <SummaryRow
              label="Status"
              value={isTrial ? "14-day free trial" : (subscription?.packageName ?? "Active")}
            />
            {periodEndLabel ? (
              <SummaryRow label={isTrial ? "Trial ends" : "Renews"} value={periodEndLabel} />
            ) : null}
          </div>

          <Link
            href="/dashboard"
            className="press-scale mt-1 flex w-full items-center justify-center bg-ink py-3.5 text-[12px] font-bold uppercase tracking-[0.14em] text-hi transition hover:bg-hi hover:text-ink"
          >
            Go to dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-mute">{label}</span>
      <span className="text-[13px] font-semibold text-ink">{value}</span>
    </div>
  );
}
