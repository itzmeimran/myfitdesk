"use client";
import { Button } from "@/components/Button";
import { Select } from "@/components/Select";


import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/Sheet";
import { BranchesIcon, CancelIcon } from "@/core/ui/icons";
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
      <Button variant="secondary" icon={BranchesIcon} onClick={() => setOpen(true)} className="flex-1">
        Move branch
      </Button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Members" title="Move to another branch">
        <p className="text-[12.5px] leading-relaxed text-mute">
          {memberName} and their memberships move to the branch you pick. Payments already recorded
          stay with the branch that collected them, so neither branch&apos;s takings change.
        </p>

        <form action={formAction} className="flex flex-col gap-3">
          <input type="hidden" name="memberId" value={memberId} />

          <label className="flex flex-col gap-1.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Branch</span>
            <Select name="branchId"
defaultValue={String(others[0].id)}
aria-label={"branchId"}
options={[...(others.map((branch) => (
                ({ value: String(branch.id), label: String(branch.name) })
              )))]} />
          </label>

          {state.error ? (
            <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              {state.error}
            </p>
          ) : null}

          <div className="flex gap-2">
            <Button variant="secondary" icon={CancelIcon} onClick={() => setOpen(false)} className="flex-1">
              Cancel
            </Button>
            <Button type="submit" variant="primary" icon={BranchesIcon} pending={pending} pendingLabel="Moving…" className="flex-1">
              Move member
            </Button>
          </div>
        </form>
      </Sheet>
    </>
  );
}
