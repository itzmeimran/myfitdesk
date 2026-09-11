"use client";

import { useActionState, useEffect, useRef } from "react";
import { useToast } from "@/components/Toast";
import { SubmitButton } from "@/components/SubmitButton";
import { SaveIcon } from "@/core/ui/icons";
import { saveBulkMessageTemplates, type SaveTemplatesState } from "@/features/communications/actions";
import type { BulkMessageTemplates } from "@/features/communications/queries";

const initialState: SaveTemplatesState = { error: null };

const FIELDS: { key: keyof BulkMessageTemplates; name: string; label: string }[] = [
  { key: "due", name: "due", label: "Due Members" },
  { key: "expiring_soon", name: "expiringSoon", label: "Expiring Soon" },
  { key: "expired", name: "expired", label: "Expired" },
];

/** Owner-editable overrides of the standard message text (req 5 — "keep
 * templates configurable"). Applies to the confirmation preview and the
 * audit trail; the actual wording a provider transmits is still governed by
 * its own pre-approved external template (see the note in templates.ts). */
export function TemplatesEditor({ templates }: { templates: BulkMessageTemplates }) {
  const [state, formAction, pending] = useActionState(saveBulkMessageTemplates, initialState);
  const toast = useToast();
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && state.error === null) {
      toast.success("Message templates saved.");
    }
    wasPending.current = pending;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, state]);

  return (
    <form action={formAction} className="flex flex-col gap-3.5 border-[1.5px] border-line p-4">
      <div className="flex flex-col gap-1">
        <h2 className="font-display text-[15px]">Message templates</h2>
        <p className="text-[11.5px] text-mute">
          {"{{member_name}}, {{gym_name}}, {{branch_name}}, {{expiry_date}} and {{plan_name}} are filled in per member."}
        </p>
      </div>

      {FIELDS.map((f) => (
        <label key={f.key} className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">{f.label}</span>
          <textarea
            name={f.name}
            defaultValue={templates[f.key]}
            rows={3}
            maxLength={500}
            className="resize-none border-[1.5px] border-line bg-paper px-3 py-2.5 text-[12.5px] leading-relaxed outline-none focus:border-ink"
          />
        </label>
      ))}

      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <SubmitButton
        pendingLabel="Saving…"
        icon={SaveIcon}
        className="min-h-[42px] self-start border-[1.5px] border-ink px-4 text-[12px] font-bold text-ink hover:bg-ink hover:text-paper"
      >
        Save templates
      </SubmitButton>
    </form>
  );
}
