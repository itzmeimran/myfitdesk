import { SCALE } from "@/features/payments/receipt-image-core";
import type { RenderedReceipt } from "@/features/payments/receipt-image";

/**
 * PDF and print for a member payment receipt — both built from the PNG that
 * `renderReceiptPng` draws (the shared `renderLayout`), never from a second
 * layout. So the preview, the shared image, the PDF and the printout are the
 * same document at the same fixed dimensions, whatever the viewport was when
 * the button was pressed. Client-only.
 */

/** CSS px → PDF points (1px = 0.75pt at 96dpi). */
const PX_TO_PT = 0.75;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the receipt image."));
    reader.readAsDataURL(blob);
  });
}

/** A one-page PDF whose page is exactly the receipt's own size — no A4 margins
 * or rescaling, so it matches the image edge to edge. jsPDF is imported on
 * demand so it never lands in the sheet's initial bundle. */
export async function renderReceiptPdf(rendered: RenderedReceipt): Promise<File> {
  const { jsPDF } = await import("jspdf");
  const widthPt = (rendered.width / SCALE) * PX_TO_PT;
  const heightPt = (rendered.height / SCALE) * PX_TO_PT;
  const doc = new jsPDF({
    unit: "pt",
    format: [widthPt, heightPt],
    orientation: heightPt >= widthPt ? "portrait" : "landscape",
    compress: true,
  });
  doc.addImage(await blobToDataUrl(rendered.blob), "PNG", 0, 0, widthPt, heightPt, undefined, "FAST");
  const blob = doc.output("blob");
  return new File([blob], rendered.filename.replace(/\.png$/i, ".pdf"), { type: "application/pdf" });
}

/** Prints the receipt image on its own, using the same `#print-root` /
 * `.is-printing` mechanism the inventory invoice uses (see globals.css), so
 * the dashboard chrome never reaches the page. Waits for the image to decode
 * first — printing an unloaded <img> gives a blank page. */
export async function printReceipt(rendered: RenderedReceipt): Promise<void> {
  const url = URL.createObjectURL(rendered.blob);
  const img = document.createElement("img");
  img.alt = "Payment receipt";
  img.src = url;
  // Fixed print width, centred: the same document at the same proportions on
  // paper, regardless of the screen it was printed from.
  img.style.cssText = "display:block;width:120mm;max-width:100%;height:auto;margin:0 auto;";
  await img.decode();

  const root = document.createElement("div");
  root.id = "print-root";
  const frame = document.createElement("div");
  frame.appendChild(img);
  root.appendChild(frame);
  document.body.appendChild(root);
  document.documentElement.classList.add("is-printing");

  const cleanup = () => {
    document.documentElement.classList.remove("is-printing");
    root.remove();
    URL.revokeObjectURL(url);
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup);
  window.print();
}
