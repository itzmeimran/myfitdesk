"use client";

import { useActionState, useState } from "react";
import { updateGstSettings, type UpdateGstSettingsState } from "@/features/settings/actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SaveIcon } from "@/core/ui/icons";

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
      <label className="flex items-center gap-2.5 text-[12.5px] font-bold">
        <input
          type="checkbox"
          name="gstEnabled"
          defaultChecked={gstEnabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="h-4 w-4"
        />
        Apply GST to this gym&apos;s memberships and products
      </label>
      <p className="text-[11.5px] leading-relaxed text-mute">
        Off by default. A plan or product can also set its own GST rate — this is only the default they fall back
        to when they have GST on but no rate of their own.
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
      ) : null}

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
