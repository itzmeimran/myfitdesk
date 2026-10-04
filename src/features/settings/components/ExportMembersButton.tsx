"use client";

import { AsyncButton } from "@/components/AsyncButton";
import { useToast } from "@/components/Toast";
import { ExportIcon } from "@/core/ui/icons";

function filenameFromContentDisposition(header: string | null, fallback: string): string {
  const match = header?.match(/filename="([^"]+)"/);
  return match?.[1] ?? fallback;
}

/** A real file download, but with the same pending/disable/prevent-double-
 * click feedback every other async action in the app now gets — the plain
 * `<a href>` this used to be gave no indication anything was happening
 * while the CSV was being generated. */
export function ExportMembersButton({ branchId }: { branchId: string | null }) {
  const toast = useToast();

  const handleExport = async () => {
    if (!branchId) return;
    try {
      const response = await fetch(`/dashboard/settings/export-members?branch=${branchId}`);
      if (!response.ok) {
        toast.error("Couldn't export members right now. Try again.");
        return;
      }
      const blob = await response.blob();
      const filename = filenameFromContentDisposition(
        response.headers.get("Content-Disposition"),
        "members.csv",
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success("Members exported.");
    } catch {
      toast.error("Couldn't export members right now. Try again.");
    }
  };

  return (
    <AsyncButton
      onClick={handleExport}
      disabled={!branchId}
      icon={ExportIcon}
      pendingLabel="Exporting…"
      className="min-h-[44px] w-full border-[1.5px] border-ink px-[18px] text-[14px] font-medium text-ink hover:bg-ink hover:text-paper sm:w-auto sm:self-start"
    >
      Export member list (CSV)
    </AsyncButton>
  );
}
