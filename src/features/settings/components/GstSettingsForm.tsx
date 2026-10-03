"use client";

import { useActionState, useState } from "react";
import { updateGstSettings, type UpdateGstSettingsState } from "@/features/settings/actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SaveIcon } from "@/core/ui/icons";
import { Toggle } from "@/components/Toggle";

const initialState: UpdateGstSettingsState = { error: null };

/** Org-level GST switch (Phase 4) — off by default, never mandatory. A
 * membership plan or inventory product with its own gst_enabled falls back
 * to gstDefaultPercent here only when its own gst_percent is null; turning
 * this off does not disable GST on anything that already had it explicitly
 * turned on. */
export function GstSettingsForm({
  gstEnabled,
  gstDefaultPercent,
}: {
  gstEnabled: boolean;
  gstDefaultPercent: number;
}) {
  const [state, formAction, pending] = useActionState(updateGstSettings, initialState);
  const [enabled, setEnabled] = useState(gstEnabled);

  return (
    <form action={formAction} className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">GST</span>
      <Toggle name="gstEnabled" checked={enabled} onChange={setEnabled} label="Use the gym's default GST rate" disabled={pending} />
      <p className="text-[11.5px] leading-relaxed text-mute">
        Applies to GST-enabled plans and products without their own rate. Turning this off does not switch off GST on items with an explicit rate. Existing payments keep their recorded tax.
      </p>

      {enabled ? (
        <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
          Default GST %
          <input
            name="gstDefaultPercent"
            type="number"
            step="0.01"
            min="0"
            max="100"
            defaultValue={gstDefaultPercent}
            className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] normal-case tracking-normal outline-none focus:border-ink"
          />
        </label>
      ) : <input type="hidden" name="gstDefaultPercent" value={gstDefaultPercent} />}

      {state.ok && !pending ? <p role="status" className="text-[12px] font-bold text-positive">GST settings saved.</p> : null}
      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="mt-0.5 flex items-center justify-center border-[1.5px] border-ink bg-ink py-2.5 text-[12px] font-bold uppercase tracking-[0.12em] text-hi disabled:opacity-60"
      >
        <ButtonLabel icon={SaveIcon} pending={pending}>
          {pending ? "Saving…" : "Save GST settings"}
        </ButtonLabel>
      </button>
    </form>
  );
}
