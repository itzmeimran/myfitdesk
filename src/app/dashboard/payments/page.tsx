import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { listPaymentsForBranch } from "@/features/payments/queries";
import { confirmPayment, cancelPendingPayment } from "@/features/payments/actions";
import { ReceiptSheet } from "@/features/payments/components/ReceiptSheet";
import { getRevenueSummary } from "@/features/dashboard/queries";
import { formatMinor } from "@/core/money/format";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { SubmitButton } from "@/components/SubmitButton";
import { listStaffMemberships } from "@/features/staff/queries";
import { displayName } from "@/core/text/display-name";

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));

  if (!ctx.currentBranch) {
    return (
      <div className="px-4 py-10 text-center text-sm text-mute">
        No branch to list payments for yet.
      </div>
    );
  }

  const supabase = await createClient();
  const [payments, revenue, staff] = await Promise.all([
    listPaymentsForBranch(supabase, ctx.organization.id, ctx.currentBranch.id),
    getRevenueSummary(supabase, ctx.organization.id, ctx.currentBranch.id),
    listStaffMemberships(supabase, ctx.organization.id),
  ]);

  const memberIds = [...new Set(payments.map((p) => p.member_id))];
  const { data: memberRows } =
    memberIds.length > 0
      ? await supabase.from("members").select("id, first_name, last_name, phone_e164").in("id", memberIds)
      : { data: [] as { id: string; first_name: string; last_name: string | null; phone_e164: string | null }[] };
  const memberNames = new Map(
    (memberRows ?? []).map((m) => [m.id, `${m.first_name} ${m.last_name ?? ""}`.trim()]),
  );
  const memberPhones = new Map((memberRows ?? []).map((m) => [m.id, m.phone_e164]));
  const branchNamesById = new Map(ctx.branches.map((b) => [b.id, b.name]));
  const staffNamesById = new Map(
    staff.map((s) => [s.user_id, displayName({ firstName: s.first_name, lastName: s.last_name, email: s.email })]),
  );

  const isOwner = ctx.role === "owner";

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <h1 className="font-display text-2xl tracking-[-0.025em]">Transactions</h1>

      <div className="flex gap-2.5 sm:max-w-sm">
        <div className="flex flex-1 flex-col gap-1 border-[1.5px] border-line p-2.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">Collected</span>
          <span className="font-display text-[17px] tracking-[-0.02em]">
            {formatMinor(revenue.collectedMinor, revenue.currency)}
          </span>
        </div>
        <div className="flex flex-1 flex-col gap-1 border-[1.5px] border-line p-2.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">Pending</span>
          <span className="font-display text-[17px] tracking-[-0.02em] text-accent">
            {formatMinor(revenue.pendingMinor, revenue.currency)}
          </span>
        </div>
      </div>

      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        {payments.length} payment{payments.length === 1 ? "" : "s"}
      </span>

      {payments.length === 0 ? (
        <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
          <span className="font-display text-base">No payments yet</span>
          <p className="text-[12px] text-mute">
            Record one from a member&apos;s page.
          </p>
        </div>
      ) : (
        <div className="flex flex-col">
          {payments.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-3 border-b border-line py-3">
              <ReceiptSheet
                className="flex min-w-0 flex-1 flex-col gap-0.5 text-left transition-colors hover:text-accent"
                memberName={memberNames.get(p.member_id) ?? "Member"}
                memberPhone={memberPhones.get(p.member_id) ?? null}
                amountMinor={p.amount_minor}
                currency={p.currency}
                method={p.method}
                status={p.status}
                reference={p.reference}
                paidAt={p.paid_at}
                branchName={branchNamesById.get(p.branch_id) ?? null}
                collectedByName={p.recorded_by ? staffNamesById.get(p.recorded_by) ?? null : null}
              >
                <span className="truncate text-[13px] font-bold">
                  {memberNames.get(p.member_id) ?? "Member"}
                </span>
                <span className="text-[10.5px] text-mute">
                  {formatMinor(p.amount_minor, p.currency)} · {p.method} ·{" "}
                  {new Date(p.paid_at).toLocaleDateString("en-GB")}
                </span>
              </ReceiptSheet>

              <div className="flex flex-shrink-0 items-center gap-2">
                <span className="bg-sand px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] text-ink">
                  {p.status.replace("_", " ")}
                </span>

                {p.status === "pending_confirmation" && isOwner ? (
                  <>
                    <form action={confirmPayment}>
                      <input type="hidden" name="paymentId" value={p.id} />
                      <SubmitButton
                        pendingLabel="Confirming…"
                        className="border-[1.5px] border-ink bg-ink px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-hi transition hover:bg-hi hover:text-ink active:scale-[0.97]"
                      >
                        Confirm
                      </SubmitButton>
                    </form>
                    <form action={cancelPendingPayment}>
                      <input type="hidden" name="paymentId" value={p.id} />
                      <SubmitButton
                        pendingLabel="Rejecting…"
                        className="border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-accent hover:text-accent active:scale-[0.97]"
                      >
                        Reject
                      </SubmitButton>
                    </form>
                  </>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
