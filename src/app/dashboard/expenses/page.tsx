import { EmptyState } from "@/components/EmptyState";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { listExpenses, listRecurringExpenses } from "@/features/expenses/queries";
import { ExpensesBoard } from "@/features/expenses/components/ExpensesBoard";
import { AddExpenseSheet } from "@/features/expenses/components/AddExpenseSheet";
import { MonthNav } from "@/components/MonthNav";
import { PageHeader } from "@/components/PageHeader";
import { BTN_PRIMARY } from "@/core/ui/button-styles";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { isValidMonthIso, clampMonthIso, lastDayOfMonthIso, monthLabelFromIso } from "@/core/dates/month";
import { listStaffDirectory } from "@/features/staff/queries";
import { realName } from "@/core/text/display-name";

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; month?: string }>;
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
        <EmptyState title="Owner-only" body="Expenses are visible to the gym owner only." />
      </div>
    );
  }

  const timezone = ctx.currentBranch.timezone;
  const todayIso = todayIsoInTimeZone(timezone);
  const currentMonthIso = todayIso.slice(0, 7);
  // A hand-edited `?month=` can name a month that hasn't happened yet, or
  // isn't a real month at all — clamp/fall back rather than trust it, same
  // "degrade to a sensible default" rule every other filter param here
  // already follows.
  const monthIso = clampMonthIso(isValidMonthIso(params.month) ? params.month : currentMonthIso, currentMonthIso);
  const monthStartIso = `${monthIso}-01`;
  // The current month's own range stops at today, not the 30th/31st — a
  // gym hasn't recorded next week's expenses yet, so showing an empty tail
  // of the month would just look like missing data.
  const monthEndIso = monthIso === currentMonthIso ? todayIso : lastDayOfMonthIso(monthIso);
  const monthLabel = monthLabelFromIso(monthIso);

  const supabase = await createClient();
  const [expenses, recurringExpenses, staffDirectory] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        listExpenses(client, ctx.organization.id, ctx.currentBranch!.id, {
          fromIso: monthStartIso,
          toIso: monthEndIso,
        }),
        listRecurringExpenses(client, ctx.organization.id, ctx.currentBranch!.id),
        listStaffDirectory(client, ctx.organization.id),
      ]),
    "dashboard/expenses",
  );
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

  const base = `?branch=${ctx.currentBranch.id}`;

  const activeRecurring = recurringExpenses.filter((r) => r.active).length;
  const summary = [
    `${expenses.length} ${expenses.length === 1 ? "entry" : "entries"} in ${monthLabel}`,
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
            <MonthNav monthIso={monthIso} maxMonthIso={currentMonthIso} hrefBase={base} ariaLabel="Expenses month" />
          </>
        }
      />
      <ExpensesBoard
        expenses={expenses}
        recurringExpenses={recurringExpenses}
        currency={ctx.organization.default_currency}
        isOwner
        monthLabel={monthLabel}
        todayIso={todayIso}
        staffOptions={staffOptions}
        receiptUrls={receiptUrls}
      />
    </div>
  );
}
