"use client";

import { useState } from "react";
import { Button } from "@/components/Button";
import { useToast } from "@/components/Toast";
import { DownloadIcon, PrintIcon, WhatsAppIcon } from "@/core/ui/icons";
import { invoiceShareMessage, whatsAppDigits, type SaleInvoiceView } from "../invoice-model";

/** Prints just the invoice, whatever the app chrome around it is.
 *
 * Hiding the page and revealing one element with CSS breaks as soon as an
 * ancestor scrolls, clips or is positioned, and this app's dashboard shell does
 * all three. Instead the invoice is cloned into a root-level node, everything
 * else is hidden for the duration (see `.is-printing` in globals.css), and the
 * clone is removed again afterwards. */
function printInvoice(): boolean {
  const source = document.querySelector("[data-invoice-document]");
  if (!source) return false;
  const root = document.createElement("div");
  root.id = "print-root";
  root.appendChild(source.cloneNode(true));
  document.body.appendChild(root);
  document.documentElement.classList.add("is-printing");
  const cleanup = () => {
    document.documentElement.classList.remove("is-printing");
    root.remove();
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup);
  window.print();
  return true;
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * What can be done with a finished sale's invoice. Download and Print work for
 * everyone. Share puts the actual PDF into WhatsApp: on a phone through the
 * share sheet (which attaches the file), and on a desktop — where browsers
 * cannot attach a file to a chat — by downloading it and opening the
 * customer's chat with the message already written, ready for the file to be
 * dropped in.
 */
export function InvoiceActions({ view }: { view: SaleInvoiceView }) {
  const toast = useToast();
  const [sharing, setSharing] = useState(false);
  const pdfHref = `/api/inventory-invoices/${view.id}`;
  const fileName = `${view.invoiceNumber}.pdf`;

  async function share() {
    setSharing(true);
    try {
      const response = await fetch(pdfHref, { credentials: "same-origin" });
      if (!response.ok) throw new Error("fetch failed");
      const blob = await response.blob();
      const message = invoiceShareMessage(view);
      const file = new File([blob], fileName, { type: "application/pdf" });
      const digits = whatsAppDigits(view.customer.phone);

      // The system share sheet can attach the PDF but cannot choose the
      // recipient, so it is only used when there is no customer number to open.
      if (!digits && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], text: message, title: view.invoiceNumber });
          return;
        } catch (error) {
          // Closing the share sheet is a choice, not a failure.
          if (error instanceof DOMException && error.name === "AbortError") return;
        }
      }

      // A web page cannot attach a file to a WhatsApp chat, so the PDF is saved
      // and the customer's chat opens with the message ready; attach and send.
      saveBlob(blob, fileName);
      window.open(`https://wa.me/${digits ?? ""}?text=${encodeURIComponent(message)}`, "_blank", "noopener");
      toast.success("Invoice downloaded. Attach it in the WhatsApp chat that just opened, then send.");
    } catch {
      toast.error("Couldn't prepare the invoice. Try again.");
    } finally {
      setSharing(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2.5 [&>*]:flex-1 [&>*:first-child]:max-sm:basis-full sm:[&>*]:flex-none">
      <Button variant="primary" icon={WhatsAppIcon} onClick={share} pending={sharing} pendingLabel="Preparing…">
        Share on WhatsApp
      </Button>
      <Button variant="secondary" icon={DownloadIcon} href={pdfHref} native download={fileName}>
        Download PDF
      </Button>
      <Button
        variant="secondary"
        icon={PrintIcon}
        onClick={() => {
          if (!printInvoice()) toast.error("Couldn't open the print view.");
        }}
      >
        Print
      </Button>
    </div>
  );
}
