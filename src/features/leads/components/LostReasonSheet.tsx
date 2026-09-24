"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/Sheet";
import { markLeadLost } from "../actions";
import { LOST_REASONS, type LostReasonValue } from "../labels";
import { ButtonLabel } from "@/components/ButtonLabel";
import { ConfirmIcon } from "@/core/ui/icons";
import { BTN_PRIMARY } from "@/core/ui/button-styles";

/**
 * Phase 6: "Lost" never flips straight from the status row — this opens
 * first, and `markLeadLost` (which the plain status control refuses to
 * accept `'lost'` for) is what actually records it.
 */
export function LostReasonSheet({
  leadId,
  open,
  onClose,
}: {
  leadId: string;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [reason, setReason] = useState<LostReasonValue | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    if (!reason) {
      setError("Choose a reason.");
      return;
    }
    setError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("leadId", leadId);
      fd.set("reason", reason);
      if (note.trim()) fd.set("note", note.trim());
      try {
        await markLeadLost(fd);
        setReason(null);
        setNote("");
        onClose();
        router.refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Couldn't mark this lead lost.");
      }
    });
  }

  return (
    <Sheet
      open={open}
      onClose={() => {
        setReason(null);
        setNote("");
        setError(null);
        onClose();
      }}
      eyebrow="Mark lost"
      title="Why was this lead lost?"
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          {LOST_REASONS.map((r) => (
            <button
              key={r.value}
              type="button"
              onClick={() => setReason(r.value)}
              className={`press-scale flex min-h-[42px] items-center justify-between border-[1.5px] px-3 text-left text-[12.5px] font-bold transition-colors ${
                reason === r.value ? "border-ink bg-ink text-paper" : "border-line text-ink hover:border-ink"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>

        {reason === "other" ? (
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Say more (optional)"
            rows={2}
            className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
          />
        ) : null}

        {error ? (
          <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
            {error}
          </p>
        ) : null}

        <button
          type="button"
          onClick={submit}
          disabled={pending}
          className={`${BTN_PRIMARY} w-full min-h-[46px] py-3 text-[12px] uppercase tracking-[0.12em]`}
        >
          <ButtonLabel icon={ConfirmIcon} pending={pending}>
            {pending ? "Saving…" : "Mark lost"}
          </ButtonLabel>
        </button>
      </div>
    </Sheet>
  );
}
