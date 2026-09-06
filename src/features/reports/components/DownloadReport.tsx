"use client";

import { AsyncButton } from "@/components/AsyncButton";
import { useToast } from "@/components/Toast";
import { CsvIcon, PdfIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import type { FinancialReport } from "../types";

/**
 * The two export routes out of this page.
 *
 * **PDF** is generated in the browser from the same `FinancialReport` the
 * page rendered, so the document can never disagree with the screen, and
 * the ~350KB PDF library only loads when someone actually asks for a file
 * (`downloadReportPdf` is behind a dynamic `import`). Doing it server-side
 * would mean either a headless browser or a second layout implementation on
 * the server; neither buys anything here, since the data is already
 * aggregated server-side and it is only the drawing that happens on the
 * client.
 *
 * **CSV** is a Route Handler rather than a client-side blob: a plain link
 * gets the browser's own download UI (the same call already made for the
 * members export), it re-authorises the request server-side, and it can
 * stream a larger table than a client should hold in memory.
 */
export function DownloadReport({
  report,
  csvHref,
  logoUrl,
}: {
  report: FinancialReport;
  csvHref: string;
  logoUrl: string | null;
}) {
  const toast = useToast();

  const downloadPdf = async () => {
    try {
      const { downloadReportPdf } = await import("../report-pdf");
      const logo = logoUrl ? await loadLogo(logoUrl) : null;
      await downloadReportPdf(report, logo);
      toast.success("Report downloaded.");
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? `Couldn't build the report: ${error.message}`
          : "Couldn't build the report. Please try again.",
      );
    }
  };

  return (
    <div className="flex flex-shrink-0 items-center gap-2">
      <AsyncButton
        onClick={downloadPdf}
        icon={PdfIcon}
        pendingLabel="Preparing…"
        className="flex min-h-[38px] items-center justify-center bg-ink px-3.5 text-[11px] font-bold text-paper hover:bg-ink2"
      >
        Download report
      </AsyncButton>
      <a
        href={csvHref}
        className="flex min-h-[38px] items-center justify-center gap-2 border-[1.5px] border-line px-3 text-[11px] font-bold text-mute transition-colors hover:border-ink hover:text-ink"
      >
        <CsvIcon size={ICON_SIZE.button} className="flex-shrink-0" aria-hidden />
        Export CSV
      </a>
    </div>
  );
}

/**
 * Fetches the gym's logo as a data URL for embedding in the PDF.
 *
 * Returns null on any failure rather than throwing — a logo that will not
 * load (offline, moved, a CORS-restricted host) must never be the reason an
 * owner cannot download their financial report. The PDF falls back to a
 * text-only header.
 */
async function loadLogo(url: string): Promise<string | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const blob = await response.blob();
    if (blob.size > 2_000_000) return null;
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}
