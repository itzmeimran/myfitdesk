"use client";

import { AddIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

/**
 * Branch creation is temporarily owner-disabled — new branches are now
 * provisioned from the MyFitDesk Admin side only. Deliberately kept as a
 * visible, explained, disabled control rather than removed outright: the
 * owner should understand the feature still exists and where it went, not
 * wonder why the button disappeared. Existing branch data and the branch
 * switcher are completely unaffected — this only gates the create sheet.
 */
export function CreateBranchSheet() {
  return (
    <span className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled
        title="Branch creation is currently managed by MyFitDesk Admin."
        className="flex min-h-[44px] flex-shrink-0 cursor-not-allowed items-center justify-center gap-2 border-[1.5px] border-line bg-paper px-4 text-[12.5px] font-bold text-mute3 opacity-60"
      >
        <AddIcon size={ICON_SIZE.button} aria-hidden />
        Add branch
      </button>
      <span className="text-[10px] text-mute">Managed by MyFitDesk Admin</span>
    </span>
  );
}
