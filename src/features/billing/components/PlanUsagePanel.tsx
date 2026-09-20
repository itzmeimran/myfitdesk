import { MembersIcon, RolesIcon, SubscriptionIcon } from "@/core/ui/icons";
import type { ResourceUsage, PlanUsage } from "@/features/billing/plan-usage";

function plural(count: number, singular: string): string {
  return `${count.toLocaleString("en-IN")} ${count === 1 ? singular : `${singular}s`}`;
}

function ResourceCell({
  label,
  singular,
  usage,
  icon,
}: {
  label: string;
  singular: string;
  usage: ResourceUsage;
  icon: React.ReactNode;
}) {
  const over = usage.limit !== null && usage.used > usage.limit;
  return (
    <div className="flex min-w-0 gap-3 px-1 py-2 sm:px-4 sm:py-1">
      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center text-ink" aria-hidden>
        {icon}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-[12px] font-bold text-ink">{label}</span>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <span className="text-[12px] font-bold text-ink">{plural(usage.used, singular)}</span>
          <span className={`text-[11.5px] font-bold ${over ? "text-accent" : "text-ink"}`}>
            {usage.limit === null ? "Unlimited" : `${usage.limit.toLocaleString("en-IN")} allowed`}
          </span>
        </div>
        {usage.percent !== null ? (
          <div
            className="mt-1 h-1.5 w-full bg-line"
            role="progressbar"
            aria-label={`${label} usage`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(100, Math.max(0, usage.percent))}
          >
            <span
              className={`block h-full ${over ? "bg-accent" : "bg-ink"}`}
              style={{ width: `${Math.min(100, Math.max(0, usage.percent))}%` }}
            />
          </div>
        ) : (
          <span className="mt-1 block h-1.5 w-full bg-line" aria-hidden />
        )}
      </div>
    </div>
  );
}

export function PlanUsagePanel({ usage }: { usage: PlanUsage }) {
  return (
    <section className="border-2 border-ink bg-paper px-4 py-3.5 sm:px-5 sm:py-4" aria-labelledby="plan-usage-title">
      <h2 id="plan-usage-title" className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">
        Plan usage
      </h2>

      <div className="mt-2 grid divide-y divide-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <ResourceCell
          label="Members"
          singular="member"
          usage={usage.members}
          icon={<MembersIcon size={25} />}
        />
        <ResourceCell
          label="Staff"
          singular="staff member"
          usage={usage.staff}
          icon={<RolesIcon size={23} />}
        />
        <div className="flex min-w-0 gap-3 px-1 py-2 sm:px-4 sm:py-1">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center text-ink" aria-hidden>
            <SubscriptionIcon size={24} />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-[12px] font-bold text-ink">
              {usage.validity.kind === "trial" ? "Trial" : "Plan validity"}
            </span>
            <span className="text-[12px] font-bold text-ink">{usage.validity.detail}</span>
            <span
              className={`mt-1 block h-1.5 w-full ${
                usage.validity.level === "expired"
                  ? "bg-accent"
                  : usage.validity.level === "high"
                    ? "bg-hi"
                    : "bg-line"
              }`}
              aria-hidden
            />
          </div>
        </div>
      </div>

      {usage.members.level === "over" || usage.staff.level === "over" ? (
        <p className="mt-3 border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          You&apos;re over your plan limit for {usage.members.level === "over" && usage.staff.level === "over" ? "members and staff" : usage.members.level === "over" ? "members" : "staff"}. Existing records are safe, but adding more is paused until you upgrade.
        </p>
      ) : null}
    </section>
  );
}
