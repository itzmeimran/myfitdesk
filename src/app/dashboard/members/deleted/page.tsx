import Link from "next/link";
import { EmptyState } from "@/components/EmptyState";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { listDeletedMembers } from "@/features/members/queries";
import { restoreMember } from "@/features/members/actions";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { SubmitButton } from "@/components/SubmitButton";
import { RestoreIcon, BackIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

export default async function DeletedMembersPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await getSessionContext(resolveBranchParam(sp));

  if (!ctx.currentBranch) {
    return (
      <div className="px-4 py-10 text-center text-sm text-mute">No branch to list members for yet.</div>
    );
  }

  const supabase = await createClient();
  const deleted = await withTransientRetry(
    supabase,
    (client) => listDeletedMembers(client, ctx.organization.id, ctx.currentBranch!.id),
    "dashboard/members/deleted",
  );
  const branchSuffix = `?branch=${ctx.currentBranch.id}`;

  return (
    <div className="flex flex-col gap-4 px-4 py-5 md:px-8 md:py-8">
      <div className="flex items-center justify-between">
        <Link
          href={`/dashboard/members${branchSuffix}`}
          className="flex items-center gap-2 text-[11px] font-bold text-accent transition-colors hover:text-ink"
        >
          <BackIcon size={ICON_SIZE.button} aria-hidden />
          Members
        </Link>
      </div>
      <h1 className="font-display text-xl tracking-[-0.02em]">Archived members</h1>

      {deleted.length === 0 ? (
        <EmptyState title="Nothing here" body="Archived members will show up here and can be restored." />
      ) : (
        <div className="flex flex-col">
          {deleted.map((m) => (
            <div key={m.id} className="flex items-center gap-3 border-b border-line py-3">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[13px] font-bold">{m.name}</span>
                <span className="text-[10.5px] text-mute">
                  {m.phone ?? "no phone"} · archived{" "}
                  {new Date(m.deletedAt).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" })}
                </span>
              </div>
              <form action={restoreMember}>
                <input type="hidden" name="memberId" value={m.id} />
                <SubmitButton
                  icon={RestoreIcon}
                  pendingLabel="Restoring…"
                  className="flex-shrink-0 border-[1.5px] border-ink px-3 py-2 text-[11px] font-bold uppercase tracking-[0.08em] text-ink transition hover:bg-ink hover:text-hi disabled:pointer-events-none disabled:opacity-60"
                >
                  Restore
                </SubmitButton>
              </form>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
