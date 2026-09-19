import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { listExpenses, listRecurringExpenses } from "@/features/expenses/queries";
import { ExpensesBoard } from "@/features/expenses/components/ExpensesBoard";
import { AddExpenseSheet } from "@/features/expenses/components/AddExpenseSheet";
import { PageHeader } from "@/components/PageHeader";
import { BTN_PRIMARY } from "@/core/ui/button-styles";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { listStaffDirectory } from "@/features/staff/queries";
import { realName } from "@/core/text/display-name";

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
      <div className="flex flex-col gap-6 px-4 py-6 md:px-8 md:py-9">
        <PageHeader eyebrow="Operations" title="Expenses" />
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
  const [expenses, recurringExpenses, staffDirectory] = await Promise.all([
    listExpenses(
      supabase,
      ctx.organization.id,
      ctx.currentBranch.id,
      range === "month" ? { fromIso: monthStartIso, toIso: todayIso } : null,
    ),
    listRecurringExpenses(supabase, ctx.organization.id, ctx.currentBranch.id),
    listStaffDirectory(supabase, ctx.organization.id),
  ]);
  // Stable same-origin links, not signed URLs: the route signs on click, so
  // a page left open past the 10-minute TTL never holds a dead link.
  const receiptUrls: Record<string, string> = {};
  for (const e of expenses) {
    if (e.receipt_path) receiptUrls[e.id] = `/dashboard/expenses/receipt/${e.id}`;
  }

  // Loaded once, here, on the initial render — never re-fetched per
  // keystroke in the "Paid to" search box (req 3/4 of the salary-picker
  // spec). Owner and staff/trainer, not deactivated — a "currently
  // enrolled/active" roster.
  const staffOptions = staffDirectory
    .filter((s) => s.role === "staff" || s.role === "trainer")
    .map((s) => ({
      value: s.id,
      label: realName({ firstName: s.first_name, lastName: s.last_name }) ?? "Unnamed",
      hint: s.role === "trainer" ? "Trainer" : "Staff",
    }))
    .sort((a, b) => a.label.localeCompare(b.label));

  const monthLabel = new Date(`${monthStartIso}T00:00:00Z`).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const base = `?branch=${ctx.currentBranch.id}`;

  const activeRecurring = recurringExpenses.filter((r) => r.active).length;
  const summary = [
    `${expenses.length} ${expenses.length === 1 ? "entry" : "entries"} ${
      range === "month" ? "this month" : "recorded"
    }`,
    `${activeRecurring} recurring charge${activeRecurring === 1 ? "" : "s"} active`,
  ].join(" · ");

  return (
    <div className="flex flex-col gap-6 px-4 py-6 md:gap-7 md:px-8 md:py-9">
      <PageHeader
        eyebrow="Operations"
        title="Expenses"
        subtitle={summary}
        actions={
          <>
            <AddExpenseSheet label="Record expense" className={BTN_PRIMARY} staffOptions={staffOptions} />
            {/* The period switch lives in the URL, so it is a pair of real
                links — linkable and back-button-able like every other filter
                in this app. */}
            <div className="flex w-full border-[1.5px] border-line sm:w-auto">
              <Link
                href={`${base}&range=month`}
                className={`flex min-h-[44px] flex-1 items-center justify-center px-4 text-[12.5px] transition-colors sm:flex-none sm:px-5 ${
                  range === "month" ? "bg-ink font-bold text-paper" : "text-mute hover:text-ink"
                }`}
              >
                {monthLabel}
              </Link>
              <Link
                href={`${base}&range=all`}
                className={`flex min-h-[44px] flex-1 items-center justify-center px-4 text-[12.5px] transition-colors sm:flex-none sm:px-5 ${
                  range === "all" ? "bg-ink font-bold text-paper" : "text-mute hover:text-ink"
                }`}
              >
                All time
              </Link>
            </div>
          </>
        }
      />
      <ExpensesBoard
        expenses={expenses}
        recurringExpenses={recurringExpenses}
        currency={ctx.organization.default_currency}
        isOwner
        range={range}
        monthLabel={monthLabel}
        todayIso={todayIso}
        staffOptions={staffOptions}
        receiptUrls={receiptUrls}
      />
    </div>
  );
}
