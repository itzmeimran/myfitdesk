import Link from "next/link";
import { EmptyState } from "@/components/EmptyState";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { Suspense } from "react";
import { ListRevision } from "@/features/dashboard/ListRevision";
import { listRevision, listScope } from "@/features/dashboard/list-revision";
import { getExpiryWatchAutomationSummary } from "@/features/expiry-watch/queries";
import { expirySections } from "@/features/expiry-watch/sections";
import { ExpirySection } from "@/features/expiry-watch/components/ExpirySection";

export default async function ExpiryWatchPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; focus?: string }>;
}) {
  const params = await searchParams;
  const ctx = await getSessionContext(resolveBranchParam(params));
  const branch = ctx.currentBranch;

  if (!branch) {
    return <div className="px-4 py-10 text-center text-sm text-mute">No branch to show expiry alerts for yet.</div>;
  }

  // The nav link is hidden for trainers and the page refuses a direct URL too.
  if (ctx.role === "trainer") {
    return (
      <div className="px-4 py-10">
        <EmptyState title="Owner or staff only" body="Expiry Watch is visible to an owner or staff member only." />
      </div>
    );
  }

  const scope = listScope(ctx);
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-1 px-4 py-5 md:px-8 md:py-8">
      <h1 className="font-display text-[22px] tracking-[-0.02em]">Expiry Watch</h1>

      <Suspense fallback={null}><AutomationBanner org={ctx.organization.id} owner={ctx.role === "owner"} /></Suspense>
      <ListRevision key={scope} scope={scope} branch={branch.id} timezone={branch.timezone}
        view="expiry" initial={listRevision(branch.id, "expiry")}>
        {expirySections.map((section) => (
          <ExpirySection key={scope + section.id + (params.focus ?? "")} section={section}
            scope={scope} branchId={branch.id} gymName={ctx.organization.name} focus={params.focus} />
        ))}
      </ListRevision>
    </div>
  );
}

async function AutomationBanner({ org, owner }: { org: string; owner: boolean }) {
  const supabase = await createClient();
  const automation = await withTransientRetry(
    supabase, (client) => getExpiryWatchAutomationSummary(client, org), "expiry-watch/banner",
  ).catch(() => null);
  const autoOn = Boolean(
    automation?.connected &&
      automation.autoNotificationsEnabled &&
      (automation.expiredReminderEnabled || automation.expiryReminderEnabled),
  );

  return (
      <div className="mt-3 flex items-start justify-between gap-3 border-b-[1.5px] border-line pb-4">
        <div className="flex min-w-0 items-start gap-2.5">
          <span aria-hidden className={`mt-1.5 inline-block h-2 w-2 flex-shrink-0 ${autoOn ? "bg-positive" : "bg-mute3"}`} />
          <span className="flex flex-col gap-0.5">
            <span className="text-[13px] font-bold">{autoOn ? "Auto WhatsApp is on" : "Auto WhatsApp is off"}</span>
            <span className="text-[11.5px] leading-snug text-mute">
              {autoOn
                ? "Expired members get a message automatically."
                : "Open each prefilled WhatsApp chat with the button below."}
            </span>
          </span>
        </div>
        {owner ? (
          <Link
            href="/dashboard/whatsapp?tab=automations"
            className="flex-shrink-0 text-[12px] font-bold text-accent underline-offset-2 hover:underline"
          >
            Change
          </Link>
        ) : null}
      </div>
  );
}
