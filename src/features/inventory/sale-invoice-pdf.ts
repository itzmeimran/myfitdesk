import { jsPDF } from "jspdf";
import { INVOICE_MONEY_FONT, invoiceAmountLabel, registerMoneyFont } from "@/features/billing/invoice-pdf";
import {
  SALE_INVOICE_STATUS_LABEL,
  customerLabel,
  lineGrossMinor,
  saleDateLabel,
  salePaymentLabel,
  sellerMonogram,
  type SaleInvoiceStatus,
  type SaleInvoiceView,
} from "./invoice-model";

type Rgb = [number, number, number];

const INK: Rgb = [27, 21, 18];
const MUTE: Rgb = [112, 101, 92];
const FAINT: Rgb = [163, 153, 143];
const LINE: Rgb = [226, 218, 208];
const RULE: Rgb = [58, 50, 44];
const PAPER: Rgb = [247, 242, 234];
const GREEN: Rgb = [47, 106, 61];

/** Pill fill and text per status — the label always carries the meaning. */
const PILL: Record<SaleInvoiceStatus, { fill: Rgb; text: Rgb }> = {
  paid: { fill: [222, 243, 236], text: [10, 120, 96] },
  partly_refunded: { fill: [250, 238, 205], text: [140, 96, 8] },
  refunded: { fill: [248, 222, 212], text: [170, 52, 18] },
};

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN = 18;
const RIGHT = PAGE_W - MARGIN;
const FOOTER_RESERVE = 30;

// Column anchors for the items table (right edges are the numeric columns').
const COL_QTY = 128;
const COL_PRICE = 158;
const COL_AMOUNT = RIGHT;
const ITEM_W = 92;

/**
 * The product-sale invoice as an A4 PDF, laid out like the on-screen invoice.
 * jsPDF's built-in Helvetica has no glyph for U+20B9, so any string carrying
 * the rupee sign is drawn in the app's Space Grotesk instead (the same switch
 * the subscription invoice makes); everything else stays Helvetica. That font
 * has a single weight, so amounts are not bold.
 */
export function renderSaleInvoicePdf(view: SaleInvoiceView,logoPng?: Uint8Array | null): ArrayBuffer {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  registerMoneyFont(doc);
  const money = (minor: number) => invoiceAmountLabel(minor, view.currency);
  const familyFor = (value: string) => (value.includes("₹") ? INVOICE_MONEY_FONT : "helvetica");

  const text = (value: string, x: number, y: number, opts: { size?: number; bold?: boolean; color?: Rgb; align?: "left" | "right" } = {}) => {
    doc.setFont(familyFor(value), opts.bold ? "bold" : "normal");
    doc.setFontSize(opts.size ?? 9);
    doc.setTextColor(...(opts.color ?? INK));
    doc.text(value, x, y, { align: opts.align ?? "left" });
  };
  const rule = (y: number, color: Rgb = LINE, width = 0.25) => {
    doc.setDrawColor(...color);
    doc.setLineWidth(width);
    doc.line(MARGIN, y, RIGHT, y);
  };
  const wrap = (value: string, width: number, size: number, bold = false): string[] => {
    doc.setFont(familyFor(value), bold ? "bold" : "normal");
    doc.setFontSize(size);
    return doc.splitTextToSize(value, width) as string[];
  };
  const spaced = (value: string) => value.toUpperCase();

  // ── Header: gym block on the left, status and invoice number on the right ──
  let y = MARGIN;
  if(logoPng)doc.addImage(logoPng,"PNG",MARGIN,y,15,15);
  else {
  doc.setFillColor(...INK);
  doc.rect(MARGIN, y, 15, 15, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...PAPER);
  doc.text(sellerMonogram(view.seller.name), MARGIN + 7.5, y + 9.2, { align: "center" });
  }

  const sellerX = MARGIN + 19;
  const sellerW = 84;
  let sellerY = y + 4;
  for (const line of wrap(view.seller.name, sellerW, 12, true)) {
    text(line, sellerX, sellerY, { size: 12, bold: true });
    sellerY += 5;
  }
  if (view.seller.tagline) {
    for (const line of wrap(view.seller.tagline, sellerW, 9)) {
      text(line, sellerX, sellerY, { size: 9 });
      sellerY += 4.2;
    }
    sellerY += 0.6;
  }
  for (const address of view.seller.addressLines) {
    for (const line of wrap(address, sellerW, 8)) {
      text(line, sellerX, sellerY, { size: 8, color: MUTE });
      sellerY += 3.7;
    }
  }
  if (view.seller.contactLine) {
    for (const line of wrap(view.seller.contactLine, sellerW, 8)) {
      text(line, sellerX, sellerY, { size: 8, color: MUTE });
      sellerY += 3.7;
    }
  }

  const pill = PILL[view.status];
  const pillLabel = spaced(SALE_INVOICE_STATUS_LABEL[view.status]);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  const pillW = doc.getTextWidth(pillLabel) + 9;
  doc.setFillColor(...pill.fill);
  doc.roundedRect(RIGHT - pillW, y, pillW, 6.4, 3.2, 3.2, "F");
  doc.setTextColor(...pill.text);
  doc.text(pillLabel, RIGHT - pillW / 2, y + 4.3, { align: "center" });

  text(`Invoice # ${view.invoiceNumber}`, RIGHT, y + 13, { size: 10.5, bold: true, align: "right" });
  text(`Date: ${saleDateLabel(view.saleDate)}`, RIGHT, y + 18.2, { size: 8.5, color: MUTE, align: "right" });

  y = Math.max(sellerY, y + 22) + 5;
  rule(y);

  // ── Billed to / payment ────────────────────────────────────────────────────
  y += 8;
  text(spaced("Billed to"), MARGIN, y, { size: 7, bold: true, color: FAINT });
  text(spaced("Payment"), 108, y, { size: 7, bold: true, color: FAINT });
  y += 6;
  text(customerLabel(view.customer), MARGIN, y, { size: 11, bold: true });
  text(`${salePaymentLabel(view.paymentMethod)} · ${money(view.totalMinor)} paid`, 108, y, { size: 9, color: MUTE });
  const contact = [view.customer.code, view.customer.phone].filter(Boolean).join(" · ");
  if (contact) {
    y += 5;
    text(contact, MARGIN, y, { size: 8.5, color: MUTE });
  }

  // ── Items ──────────────────────────────────────────────────────────────────
  y += 12;
  const tableHeader = () => {
    text(spaced("Item"), MARGIN, y, { size: 7, bold: true });
    text(spaced("Qty"), COL_QTY, y, { size: 7, bold: true, align: "right" });
    text(spaced("Unit price"), COL_PRICE, y, { size: 7, bold: true, align: "right" });
    text(spaced("Amount"), COL_AMOUNT, y, { size: 7, bold: true, align: "right" });
    y += 2.5;
    rule(y, RULE, 0.5);
    y += 6;
  };
  tableHeader();

  for (const line of view.lines) {
    const nameLines = wrap(line.productName, ITEM_W, 9.5, true);
    const notes: string[] = [];
    if (line.discountMinor > 0) notes.push(`Discount -${money(line.discountMinor)}`);
    if (line.gstAmountMinor > 0) {
      notes.push(`${line.gstPercent !== null ? `GST ${line.gstPercent}%` : "GST"} ${money(line.gstAmountMinor)}`);
    }
    const rowHeight = nameLines.length * 4.6 + (notes.length ? 4 : 0) + 4.5;
    if (y + rowHeight > PAGE_H - FOOTER_RESERVE) {
      doc.addPage();
      y = MARGIN;
      tableHeader();
    }
    const top = y;
    nameLines.forEach((part, i) => text(part, MARGIN, top + i * 4.6, { size: 9.5, bold: true }));
    text(String(line.quantity), COL_QTY, top, { size: 9.5, align: "right" });
    text(money(line.unitPriceMinor), COL_PRICE, top, { size: 9.5, align: "right" });
    text(money(lineGrossMinor(line)), COL_AMOUNT, top, { size: 9.5, align: "right" });
    let bottom = top + (nameLines.length - 1) * 4.6;
    if (notes.length) {
      bottom += 4;
      text(notes.join("  ·  "), MARGIN, bottom, { size: 7.5, color: MUTE });
    }
    y = bottom + 3.5;
    rule(y);
    y += 6;
  }

  // ── Totals ─────────────────────────────────────────────────────────────────
  const totals: { label: string; value: string; emphasis?: boolean; muted?: boolean }[] = [
    { label: "Subtotal", value: money(view.subtotalMinor), muted: true },
  ];
  if (view.discountMinor > 0) {
    totals.push({ label: "Discount", value: `-${money(view.discountMinor)}`, muted: true });
    totals.push({ label: "Amount after discount", value: money(view.subtotalMinor - view.discountMinor), muted: true });
  }
  if (view.gstMinor > 0) totals.push({ label: "GST", value: money(view.gstMinor), muted: true });
  const blockHeight = totals.length * 6 + 28 + (view.refundedMinor > 0 ? 6 : 0);
  if (y + blockHeight > PAGE_H - FOOTER_RESERVE) {
    doc.addPage();
    y = MARGIN;
  }
  const labelX = 118;
  for (const row of totals) {
    text(row.label, labelX, y, { size: 9, color: MUTE });
    text(row.value, RIGHT, y, { size: 9, align: "right", color: MUTE });
    y += 6;
  }
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.25);
  doc.line(labelX, y - 3.2, RIGHT, y - 3.2);
  y += 2;
  text("Total Paid", labelX, y, { size: 10.5, bold: true });
  text(money(view.totalMinor), RIGHT, y, { size: 13, color: GREEN, align: "right" });
  y += 7;
  if (view.refundedMinor > 0) {
    text("Refunded", labelX, y, { size: 9, color: MUTE });
    text(`-${money(view.refundedMinor)}`, RIGHT, y, { size: 9, color: MUTE, align: "right" });
    y += 6;
  }
  text("Balance remaining", labelX, y, { size: 8.5, color: MUTE });
  text(money(0), RIGHT, y, { size: 8.5, color: MUTE, align: "right" });
  y += 12;

  if (view.notes) {
    for (const part of wrap(`Note: ${view.notes}`, RIGHT - MARGIN, 8)) {
      if (y > PAGE_H - FOOTER_RESERVE) {
        doc.addPage();
        y = MARGIN;
      }
      text(part, MARGIN, y, { size: 8, color: MUTE });
      y += 3.8;
    }
  }

  // ── Footer, on every page ──────────────────────────────────────────────────
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    rule(PAGE_H - 24);
    text(`Thank you for shopping with ${view.seller.name}.`, MARGIN, PAGE_H - 17.5, { size: 8.5, bold: true });
    text("Generated electronically with MyFitDesk. No signature required.", MARGIN, PAGE_H - 12.5, { size: 7.5, color: MUTE });
    if (pages > 1) text(`Page ${page} of ${pages}`, RIGHT, PAGE_H - 12.5, { size: 7.5, color: FAINT, align: "right" });
  }

  return doc.output("arraybuffer");
}
