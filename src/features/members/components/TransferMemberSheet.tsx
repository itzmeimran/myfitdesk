"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/Sheet";
import { ButtonLabel } from "@/components/ButtonLabel";
import { BranchesIcon, CancelIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { transferMemberToBranch, type TransferMemberState } from "@/features/members/actions";

const initialState: TransferMemberState = { error: null };

/**
 * Moves a member to another branch of the same gym (audit finding M-13 —
 * before this there was no way at all, short of deleting them and starting
 * again, which threw away their membership and payment history).
 *
 * Owner-only at the call site and again in the action. Rendered only when
 * the gym actually has somewhere to move them to.
 */
export function TransferMemberSheet({
  memberId,
  memberName,
  currentBranchId,
  branches,
}: {
  memberId: string;
  memberName: string;
  currentBranchId: string;
  branches: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(transferMemberToBranch, initialState);
  const router = useRouter();
  const wasPending = useRef(false);

  const others = branches.filter((b) => b.id !== currentBranchId);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      setOpen(false);
      // The active branch in the URL still points at the branch they just
      // left, and this page is scoped by it — send the reader to the
      // Members list of the branch they now belong to instead of a detail
      // page that no longer matches its own ?branch=.
      router.push("/dashboard/members");
      router.refresh();
    }
    wasPending.current = pending;
  }, [pending, state.error, router]);

  if (others.length === 0) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="press-scale flex min-h-[46px] flex-1 items-center justify-center gap-2 border-[1.5px] border-line text-[12px] font-bold uppercase tracking-[0.06em] text-ink transition-colors hover:border-ink hover:bg-sand"
      >
        <BranchesIcon size={ICON_SIZE.button} aria-hidden />
        Move branch
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Members" title="Move to another branch">
        <p className="text-[12.5px] leading-relaxed text-mute">
          {memberName} and their memberships move to the branch you pick. Payments already recorded
          stay with the branch that collected them, so neither branch&apos;s takings change.
        </p>

        <form action={formAction} className="flex flex-col gap-3">
          <input type="hidden" name="memberId" value={memberId} />

          <label className="flex flex-col gap-1.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Branch</span>
            <select
              name="branchId"
              defaultValue={others[0].id}
              className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
            >
              {others.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          </label>

          {state.error ? (
            <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              {state.error}
            </p>
          ) : null}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="press-scale flex-1 border-[1.5px] border-line py-3 text-[12px] font-bold uppercase tracking-[0.12em]"
            >
              <ButtonLabel icon={CancelIcon}>Cancel</ButtonLabel>
            </button>
            <button
              type="submit"
              disabled={pending}
              className="press-scale flex-1 bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi disabled:pointer-events-none disabled:opacity-60"
            >
              <ButtonLabel icon={BranchesIcon} pending={pending}>
                {pending ? "Moving…" : "Move member"}
              </ButtonLabel>
            </button>
          </div>
        </form>
      </Sheet>
    </>
  );
}
