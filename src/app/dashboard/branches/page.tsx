import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { CreateBranchForm } from "@/features/branches/components/CreateBranchForm";
import { resolveBranchParam } from "@/core/navigation/branch-param";

export default async function BranchesPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));
  const isOwner = ctx.role === "owner";

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      {isOwner ? <CreateBranchForm /> : null}

      <div className="flex flex-col">
        <span className="mb-2 text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
          {ctx.branches.length} branch{ctx.branches.length === 1 ? "" : "es"}
        </span>

        <div className="flex flex-col">
          {ctx.branches.map((b) => (
            <div key={b.id} className="flex items-center justify-between gap-3 border-b border-line py-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-[13px] font-bold">{b.name}</span>
                <span className="text-[10.5px] text-mute">
                  {b.timezone} · {b.currency}
                </span>
              </div>
              {b.id === ctx.currentBranch?.id ? (
                <span className="flex-shrink-0 bg-sand px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] text-ink">
                  Current
                </span>
              ) : (
                <Link
                  href={`/dashboard/branches?branch=${b.id}`}
                  className="flex-shrink-0 border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-ink hover:text-ink active:scale-[0.97]"
                >
                  Switch
                </Link>
              )}
            </div>
          ))}
        </div>

        {ctx.branches.length > 1 ? (
          <p className="mt-4 text-[11.5px] leading-relaxed text-mute">
            You&apos;re working from {ctx.currentBranch?.name}. Switch above, or from the branch
            name in the header — every screen follows the active branch.
          </p>
        ) : null}
      </div>
    </div>
  );
}
