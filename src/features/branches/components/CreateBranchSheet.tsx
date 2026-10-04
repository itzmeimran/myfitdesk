"use client";

import { Button } from "@/components/Button";
import { AddIcon } from "@/core/ui/icons";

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
      <Button
        variant="secondary"
        icon={AddIcon}
        disabled
        title="Branch creation is currently managed by MyFitDesk Admin."
      >
        Add branch
      </Button>
      <span className="text-[10px] text-mute">Managed by MyFitDesk Admin</span>
    </span>
  );
}
