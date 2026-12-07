import { getSessionContext } from "@/core/auth/get-session-context";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { listScope, listRevision } from "@/features/dashboard/list-revision";
import { ListRevision } from "@/features/dashboard/ListRevision";
import { CachedDirectory } from "@/features/members/components/CachedDirectory";

export default async function MembersPage({
  searchParams,
}: {
  searchParams: Promise<{
    branch?: string;
    q?: string;
    status?: string;
    plan?: string;
    expiryFrom?: string;
    expiryTo?: string;
    joinFrom?: string;
    joinTo?: string;
    pay?: string;
    sort?: string;
    page?: string;
    pageSize?: string;
  }>;
}) {
  const sp = await searchParams;
  const ctx = await getSessionContext(resolveBranchParam(sp));

  if (!ctx.currentBranch) {
    return (
      <div className="px-4 py-10 text-center text-sm text-mute">
        No branch to list members for yet.
      </div>
    );
  }

  const branch = ctx.currentBranch;
  const scope = listScope(ctx);
  const query = new URLSearchParams({ branch: branch.id });
  for (const key of ["q", "status", "plan", "expiryFrom", "expiryTo", "joinFrom", "joinTo", "pay", "sort", "page", "pageSize"] as const) {
    if (typeof sp[key] === "string" && sp[key]) query.set(key, sp[key]);
  }
  return <ListRevision key={scope} scope={scope} branch={branch.id} timezone={branch.timezone}
    view="members" initial={listRevision(branch.id, "members")}>
    <CachedDirectory scope={scope} query={query.toString()} search={sp.q ?? ""} />
  </ListRevision>;
}
