import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { listExpenses, listRecurringExpenses } from "@/features/expenses/queries";
import { ExpensesBoard } from "@/features/expenses/components/ExpensesBoard";
import { todayIsoInTimeZone } from "@/core/membership/status";

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; range?: string }>;
}) {
  const params = await searchParams;
  const ctx = await getSessionContext(resolveBranchParam(params));

  if (!ctx.currentBranch) {
    return <div className="px-4 py-10 text-center text-sm text-mute">No branch to list expenses for yet.</div>;
  }

  if (ctx.role !== "owner") {
    return (
      <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
        <h1 className="font-display text-[22px] tracking-[-0.02em]">Expenses</h1>
        <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
          <span className="font-display text-base">Owner-only</span>
          <p className="text-[12px] text-mute">Expenses are visible to the gym owner only.</p>
        </div>
      </div>
    );
  }

  const timezone = ctx.currentBranch.timezone;
  const todayIso = todayIsoInTimeZone(timezone);
  const monthStartIso = `${todayIso.slice(0, 7)}-01`;
  const range: "month" | "all" = params.range === "all" ? "all" : "month";

  const supabase = await createClient();
  const [expenses, recurringExpenses] = await Promise.all([
    listExpenses(
      supabase,
      ctx.organization.id,
      ctx.currentBranch.id,
      range === "month" ? { fromIso: monthStartIso, toIso: todayIso } : null,
    ),
    listRecurringExpenses(supabase, ctx.organization.id, ctx.currentBranch.id),
  ]);

  const monthLabel = new Date(`${monthStartIso}T00:00:00Z`).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const base = `?branch=${ctx.currentBranch.id}`;

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <h1 className="font-display text-[22px] tracking-[-0.02em]">Expenses</h1>
      <ExpensesBoard
        expenses={expenses}
        recurringExpenses={recurringExpenses}
        currency={ctx.organization.default_currency}
        isOwner
        range={range}
        monthLabel={monthLabel}
        monthHref={`${base}&range=month`}
        allHref={`${base}&range=all`}
      />
    </div>
  );
}
