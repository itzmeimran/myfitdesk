"use client";

/**
 * The on-screen "Download PDF" control. Carries `br-no-print` so it is absent
 * from the printed document itself.
 *
 * `window.print()` rather than a generated file: the brochure is a designed,
 * text-heavy layout, and the browser's own print pipeline renders it with real
 * fonts and selectable, searchable text at full vector quality. The app's
 * existing jsPDF export (`features/reports/report-pdf.ts`) draws charts with
 * primitives — the right tool for a data report, the wrong one for this.
 */

export function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="br-no-print press-scale flex min-h-[44px] items-center justify-center gap-2 border-none bg-accent px-5 text-[12.5px] font-bold text-paper transition-colors hover:bg-ink"
    >
      Download as PDF
    </button>
  );
}
