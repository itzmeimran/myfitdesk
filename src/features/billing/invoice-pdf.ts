import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";
import { jsPDF } from "jspdf";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { realName } from "@/core/text/display-name";
import { MYFITDESK_SUPPORT_EMAIL, MYFITDESK_WEBSITE_URL } from "@/core/brand/contact";

/**
 * The MyFitDesk invoice PDF — what a gym owner receives for anything they
 * pay MyFitDesk for: a subscription package, or a pack of WhatsApp credits.
 * One drawing routine for both, because the two Claude Design files ("MyFitDesk
 * Invoice" and "MyFitDesk WhatsApp Credits Invoice") are the same document
 * with a different title, line-item columns and totals block; keeping them in
 * one place is what stops them drifting apart.
 *
 * Layout is the design's A4 page (794 x 1123 px): a white page, the logo and
 * title top-left, the PAID pill / invoice number / invoice date top-right, a
 * "Total paid" hero, Billed to + Payment details side by side, a line-item
 * table, a totals block and a footer. The design's coordinates are CSS pixels,
 * so everything below is written in those numbers and scaled once, by `K`,
 * when it reaches jsPDF (which works in points).
 *
 * Every value comes from data that already exists, never invented. Two things
 * are deliberately absent and always will be until they exist for real:
 * MyFitDesk's own GSTIN and office address (this business has neither — see
 * CLAUDE.md's "Decisions already made") and any GST charged on the purchase
 * (platform billing has no tax logic; `organizations.gst_enabled` governs what
 * a GYM charges its OWN members, not what MyFitDesk charges the gym).
 */

const PAGE_W_PX = 794;
const PAGE_H_PX = 1123;
const K = 595.28 / PAGE_W_PX; // px -> pt

const INK: [number, number, number] = [27, 21, 18]; // #1b1512
const BODY: [number, number, number] = [74, 63, 55]; // #4a3f37
const MUTE: [number, number, number] = [111, 98, 89]; // #6f6259
const RULE: [number, number, number] = [236, 230, 221]; // #ece6dd
const GREEN: [number, number, number] = [47, 106, 61]; // #2f6a3d
const GREEN_BG: [number, number, number] = [232, 242, 234]; // #e8f2ea
const MARK_INK: [number, number, number] = [36, 30, 27]; // #241E1B
const MARK_RUST: [number, number, number] = [196, 69, 30]; // #C4451E

const PAD_X = 72;
const PAD_Y = 64;
const CONTENT_W = PAGE_W_PX - PAD_X * 2;
const BODY_FONT_FILE = "MyFitDesk-SpaceGrotesk.ttf";
const BODY_FONT_FAMILY = "MyFitDesk Space Grotesk";
const BODY_FONT_BASE64 = readFileSync(
  path.join(process.cwd(), "src/features/payments/server-fonts/SpaceGrotesk-Variable.ttf"),
).toString("base64");

/** The font family any string containing the rupee sign must be drawn in. */
export const INVOICE_MONEY_FONT = BODY_FONT_FAMILY;

/** Registers the rupee-capable font on a document; call once per document. */
export function registerMoneyFont(doc: jsPDF): void {
  doc.addFileToVFS(BODY_FONT_FILE, BODY_FONT_BASE64);
  doc.addFont(BODY_FONT_FILE, BODY_FONT_FAMILY, "normal");
  doc.addFont(BODY_FONT_FILE, BODY_FONT_FAMILY, "bold");
}

/** "08 Oct 2026". ICU renders September as "Sept"; taking three letters of
 * the month keeps every month the same width, as the rest of the app does. */
export function invoiceDateLabel(iso: string | null, timeZone: string): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone,
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${value("day")} ${value("month").slice(0, 3)} ${value("year")}`;
}

/** INR uses the real rupee sign. The renderer switches only amount strings
 * to the app's committed Space Grotesk font, which contains U+20B9; the rest
 * of the established invoice typography remains unchanged. */
export function invoiceAmountLabel(minor: number, currency: string): string {
  const symbol = currency.toUpperCase() === "INR" ? "₹" : currency.toUpperCase();
  return `${symbol}${symbol === "₹" ? "" : " "}${new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(minor / 100)}`;
}

type Weight = "normal" | "bold";
type Rgb = [number, number, number];

export type InvoiceView = {
  /** "Subscription Invoice" / "WhatsApp Credits Invoice". */
  title: string;
  invoiceNumber: string;
  invoiceDate: string;
  paidOn: string;
  total: string;
  subtotal: string;
  discount: string | null;
  /** Subscription invoices: the price after the discount, shown only with one. */
  afterDiscount?: string | null;
  /**
   * Subscription invoices: what the owner accepted less than the discounted
   * price, so the invoice still settles to a zero balance. Null hides the row.
   */
  waiver?: string | null;
  gymName: string;
  billingContact: string | null;
  addressLines: string[];
  phone: string | null;
  email: string | null;
  paymentRows: Array<[label: string, value: string, positive?: boolean]>;
  /**
   * The single line-item row. `widths` has one entry per column; `null` is
   * the flexible first column. The last column is the right-aligned amount.
   */
  table: { headers: string[]; cells: string[]; widths: Array<number | null> };
  /** The credits design adds a "Balance Due" line after "Amount Paid". */
  totals: "subscription" | "credits";
  balanceDue: string;
};

/** Thin px-based drawing helpers over a jsPDF doc. Every y is a line-box top. */
function pen(doc: jsPDF) {
  const font = (size: number, weight: Weight, color: Rgb, charSpacePx = 0, value = "") => {
    doc.setFont(value.includes("₹") ? BODY_FONT_FAMILY : "helvetica", weight);
    doc.setFontSize(size * K);
    doc.setTextColor(...color);
    return charSpacePx * K;
  };

  /** Width of `value` in px at this size/weight. */
  const width = (value: string, size: number, weight: Weight, charSpacePx = 0) => {
    doc.setFont(value.includes("₹") ? BODY_FONT_FAMILY : "helvetica", weight);
    doc.setFontSize(size * K);
    return doc.getTextWidth(value) / K + charSpacePx * value.length;
  };

  /**
   * Draw one line in a line box of height `lh`. Returns the box bottom.
   * `x` is the left edge, or the right edge when `align` is "right".
   */
  const line = (
    value: string,
    x: number,
    top: number,
    o: { size: number; weight?: Weight; color: Rgb; lh: number; align?: "left" | "right"; charSpace?: number },
  ) => {
    const weight = o.weight ?? "normal";
    const charSpace = font(o.size, weight, o.color, o.charSpace ?? 0, value);
    // Helvetica's cap-height/ascent sit ~0.72em above the baseline; centring
    // the glyph box in the line box reproduces CSS's half-leading.
    const baseline = top + (o.lh - o.size * 0.93) / 2 + o.size * 0.72;
    if (o.align === "right" && charSpace) {
      // jsPDF counts the letter-space after the last glyph, so a tracked
      // string aligned right would hang past the margin. Place it by hand.
      const w = width(value, o.size, weight, o.charSpace ?? 0) - (o.charSpace ?? 0);
      font(o.size, weight, o.color, 0, value);
      doc.text(value, (x - w) * K, baseline * K, { charSpace });
    } else {
      doc.text(value, x * K, baseline * K, {
        align: o.align ?? "left",
        ...(charSpace ? { charSpace } : {}),
      });
    }
    return top + o.lh;
  };

  /** Wrapped paragraph; returns the bottom of the last line. */
  const para = (
    value: string,
    x: number,
    top: number,
    maxWidth: number,
    o: { size: number; weight?: Weight; color: Rgb; lh: number },
  ) => {
    font(o.size, o.weight ?? "normal", o.color, 0, value);
    const lines = doc.splitTextToSize(value, maxWidth * K) as string[];
    let y = top;
    for (const l of lines) y = line(l, x, y, o);
    return y;
  };

  const hRule = (y: number, x1: number, x2: number, color: Rgb) => {
    doc.setDrawColor(...color);
    doc.setLineWidth(1 * K);
    doc.line(x1 * K, y * K, x2 * K, y * K);
  };

  return { font, width, line, para, hRule };
}

/**
 * The logo, drawn as vectors: the barbell mark and the MYFIT / DESK wordmark
 * in a 176 x 28.8 px box (the design shows its 220 x 36 PNG at 176px wide).
 * Mark geometry is the brand's own myfitdesk-mark.svg (viewBox 100: two 18 x
 * 44 bars joined by a 52 x 14 crossbar).
 */
function drawLogo(doc: jsPDF, x: number, top: number) {
  const boxH = 28.8;
  const s = boxH / 44;
  const ox = x - 6 * s;
  const oy = top - 28 * s;
  const rect = (rx: number, ry: number, rw: number, rh: number, color: Rgb) => {
    doc.setFillColor(...color);
    doc.rect((ox + rx * s) * K, (oy + ry * s) * K, rw * s * K, rh * s * K, "F");
  };
  rect(6, 28, 18, 44, MARK_INK);
  rect(76, 28, 18, 44, MARK_INK);
  rect(24, 43, 52, 14, MARK_RUST);

  const markW = 88 * s;
  const textX = x + markW + 14;
  const targetW = 176 - markW - 14;
  doc.setFont("helvetica", "bold");
  const probe = 20;
  doc.setFontSize(probe * K);
  const natural = doc.getTextWidth("MYFITDESK") / K;
  const size = (probe * targetW) / natural;
  const baseline = top + boxH / 2 + size * 0.36; // vertical centre of the caps
  doc.setFontSize(size * K);
  doc.setTextColor(...MARK_INK);
  doc.text("MYFIT", textX * K, baseline * K);
  const myfitW = doc.getTextWidth("MYFIT") / K;
  doc.setTextColor(...MARK_RUST);
  doc.text("DESK", (textX + myfitW) * K, baseline * K);
}

/** Lays the whole page out from `top`; returns the bottom y of the content. */
function renderInvoice(doc: jsPDF, v: InvoiceView, top: number): number {
  const p = pen(doc);
  const left = PAD_X;
  const right = PAD_X + CONTENT_W;
  const eyebrow = { size: 12, weight: "bold" as const, color: MUTE, lh: 15, charSpace: 1.68 };

  // ── Header ──────────────────────────────────────────────────────────
  drawLogo(doc, left, top);
  const titleBottom = p.line(v.title, left, top + 28.8 + 14, {
    size: 18,
    weight: "bold",
    color: INK,
    lh: 24,
  });

  // PAID pill: 5 / 13 padding, 6px dot, 13px bold, tracking .12em.
  const pillLabel = "PAID";
  const labelW = p.width(pillLabel, 13, "bold", 1.56) - 1.56; // no trailing space
  const pillW = 13 + 6 + 6 + labelW + 13;
  const pillH = 26;
  doc.setFillColor(...GREEN_BG);
  doc.roundedRect((right - pillW) * K, top * K, pillW * K, pillH * K, (pillH / 2) * K, (pillH / 2) * K, "F");
  doc.setFillColor(...GREEN);
  doc.circle((right - pillW + 13 + 3) * K, (top + pillH / 2) * K, 3 * K, "F");
  p.line(pillLabel, right - pillW + 13 + 6 + 6, top, {
    size: 13,
    weight: "bold",
    color: GREEN,
    lh: pillH,
    charSpace: 1.56,
  });
  let ry = top + pillH + 8;
  ry = p.line(`Invoice # ${v.invoiceNumber}`, right, ry, { size: 15, weight: "bold", color: INK, lh: 22, align: "right" });
  ry = p.line(`Invoice date: ${v.invoiceDate}`, right, ry + 8, { size: 15, color: BODY, lh: 22, align: "right" });

  let y = Math.max(titleBottom, ry);

  // ── Total paid ──────────────────────────────────────────────────────
  y += 52;
  y = p.line("TOTAL PAID", left, y, eyebrow);
  y = p.line(v.total, left, y + 6, { size: 40, weight: "bold", color: INK, lh: 44, charSpace: -0.8 });
  y = p.line(`Paid on ${v.paidOn}`, left, y + 6, { size: 14, color: MUTE, lh: 21 });

  y += 36;
  p.hRule(y, left, right, RULE);
  y += 1 + 36;

  // ── Billed to / Payment details ─────────────────────────────────────
  const colW = (CONTENT_W - 40) / 2;
  const rightColX = left + colW + 40;

  let ly = p.line("BILLED TO", left, y, eyebrow) + 10;
  ly = p.para(v.gymName, left, ly, colW, { size: 16, weight: "bold", color: INK, lh: 24 });
  const lines: Array<[string, Rgb]> = [];
  if (v.billingContact) lines.push([`Billing Contact: ${v.billingContact}`, INK]);
  for (const a of v.addressLines) lines.push([a, BODY]);
  if (v.phone) lines.push([v.phone, BODY]);
  if (v.email) lines.push([v.email, BODY]);
  for (const [text, color] of lines) {
    ly = p.para(text, left, ly + 3, colW, { size: 15, color, lh: 22.5 });
  }

  let pyy = p.line("PAYMENT DETAILS", rightColX, y, eyebrow) + 10;
  const labelColW = Math.max(...v.paymentRows.map(([label]) => p.width(label, 15, "normal"))) + 20;
  for (const [label, value, positive] of v.paymentRows) {
    p.line(label, rightColX, pyy, { size: 15, color: MUTE, lh: 22.5 });
    p.font(15, positive ? "bold" : "normal", positive ? GREEN : INK);
    const wrapped = doc.splitTextToSize(value, (colW - labelColW) * K) as string[];
    let vy = pyy;
    for (const w of wrapped) {
      vy = p.line(w, rightColX + labelColW, vy, {
        size: 15,
        weight: positive ? "bold" : "normal",
        color: positive ? GREEN : INK,
        lh: 22.5,
      });
    }
    pyy = vy + 6;
  }
  y = Math.max(ly, pyy - 6);

  // ── Line items ──────────────────────────────────────────────────────
  y += 48;
  const gap = 16;
  const fixed = v.table.widths.reduce<number>((sum, w) => sum + (w ?? 0), 0);
  const flexW = CONTENT_W - fixed - gap * (v.table.widths.length - 1);
  const xs: number[] = [];
  const ws: number[] = v.table.widths.map((w) => w ?? flexW);
  let cursor = left;
  for (const w of ws) {
    xs.push(cursor);
    cursor += w + gap;
  }
  const last = ws.length - 1;

  const th = { size: 12, weight: "bold" as const, color: MUTE, lh: 15, charSpace: 1.68 };
  v.table.headers.forEach((header, i) => {
    if (i === last) p.line(header.toUpperCase(), right, y, { ...th, align: "right" });
    else p.line(header.toUpperCase(), xs[i], y, th);
  });
  y += 15 + 10;
  p.hRule(y, left, right, INK);
  y += 1 + 18;

  const rowTop = y;
  let rowBottom = rowTop + 24;
  v.table.cells.forEach((cell, i) => {
    if (i === 0) {
      rowBottom = Math.max(rowBottom, p.para(cell, xs[i], rowTop, ws[i], { size: 16, weight: "bold", color: INK, lh: 24 }));
    } else if (i === last) {
      p.line(cell, right, rowTop, { size: 15, color: INK, lh: 24, align: "right" });
    } else {
      rowBottom = Math.max(rowBottom, p.para(cell, xs[i], rowTop, ws[i], { size: 15, color: INK, lh: 24 }));
    }
  });
  y = rowBottom + 18;
  p.hRule(y, left, right, RULE);
  y += 1;

  // ── Totals ──────────────────────────────────────────────────────────
  y += 16;
  const totalsW = 320;
  const totalsX = right - totalsW;
  y += 7;
  p.line("Subtotal", totalsX, y, { size: 15, color: BODY, lh: 22 });
  p.line(v.subtotal, right, y, { size: 15, color: INK, lh: 22, align: "right" });
  y += 22 + 7;

  if (v.discount) {
    p.line("Discount", totalsX, y, { size: 15, color: BODY, lh: 22 });
    p.line(`-${v.discount}`, right, y, { size: 15, color: INK, lh: 22, align: "right" });
    y += 22 + 7;
  }

  if (v.totals === "credits") {
    // Subtotal / Amount Paid, then a ruled "Balance Due" with the big figure.
    p.line("Amount Paid", totalsX, y, { size: 15, weight: "bold", color: INK, lh: 22 });
    p.line(v.total, right, y, { size: 15, weight: "bold", color: INK, lh: 22, align: "right" });
    y += 22 + 7 + 6;
    p.hRule(y, totalsX, right, INK);
    y += 1 + 12;
    p.line("Balance Due", totalsX, y, { size: 16, weight: "bold", color: INK, lh: 26 });
    y = p.line(v.balanceDue, right, y, { size: 20, weight: "bold", color: INK, lh: 26, align: "right" });
  } else {
    // Each row appears only when it says something the rows above do not:
    // the discounted price when there was a discount, the waiver and the
    // resulting payable only when the owner accepted less than that price.
    if (v.discount && v.afterDiscount) {
      p.line("Amount after discount", totalsX, y, { size: 15, color: BODY, lh: 22 });
      p.line(v.afterDiscount, right, y, { size: 15, color: INK, lh: 22, align: "right" });
      y += 22 + 7;
    }
    if (v.waiver) {
      p.line("Settlement waiver", totalsX, y, { size: 15, color: BODY, lh: 22 });
      p.line(`-${v.waiver}`, right, y, { size: 15, color: INK, lh: 22, align: "right" });
      y += 22 + 7;
      p.line("Final payable", totalsX, y, { size: 15, color: BODY, lh: 22 });
      p.line(v.total, right, y, { size: 15, color: INK, lh: 22, align: "right" });
      y += 22 + 7;
    }
    y += 6 - 7;
    p.hRule(y, totalsX, right, RULE);
    y += 1 + 12;
    p.line("Total Paid", totalsX, y, { size: 16, weight: "bold", color: INK, lh: 26 });
    y = p.line(v.total, right, y, { size: 20, weight: "bold", color: GREEN, lh: 26, align: "right" });
    y += 6;
    p.line("Balance remaining", totalsX, y, { size: 14, color: MUTE, lh: 21 });
    y = p.line(v.balanceDue, right, y, { size: 14, color: MUTE, lh: 21, align: "right" });
  }

  // ── Footer ──────────────────────────────────────────────────────────
  y += 64;
  p.hRule(y, left, right, RULE);
  y += 1 + 22;
  y = p.line("Thank you for choosing MyFitDesk.", left, y, { size: 15, weight: "bold", color: INK, lh: 23 });
  y = p.line("This document was generated electronically and does not require a signature.", left, y + 6, {
    size: 14,
    color: BODY,
    lh: 21.7,
  });
  const linkTop = y + 6;
  const websiteUrl = process.env.MYFITDESK_APP_BASE_URL ?? MYFITDESK_WEBSITE_URL;
  let websiteLabel = "myfitdesk.app";
  try {
    websiteLabel = new URL(websiteUrl).hostname.replace(/^www\./, "");
  } catch {
    // Keep the canonical fallback label if an invalid optional value reaches this point.
  }
  const supportW = p.width(MYFITDESK_SUPPORT_EMAIL, 14, "normal");
  const dotW = p.width("•", 14, "normal");
  p.line(MYFITDESK_SUPPORT_EMAIL, left, linkTop, { size: 14, color: INK, lh: 21.7 });
  doc.link(left * K, linkTop * K, supportW * K, 21.7 * K, { url: `mailto:${MYFITDESK_SUPPORT_EMAIL}` });
  p.line("•", left + supportW + 8, linkTop, { size: 14, color: BODY, lh: 21.7 });
  const siteX = left + supportW + 8 + dotW + 8;
  const siteW = p.width(websiteLabel, 14, "normal");
  y = p.line(websiteLabel, siteX, linkTop, { size: 14, color: INK, lh: 21.7 });
  doc.link(siteX * K, linkTop * K, siteW * K, 21.7 * K, { url: websiteUrl });

  return y;
}

/** Renders the invoice to PDF bytes. */
export function renderInvoicePdf(view: InvoiceView): ArrayBuffer {
  // The design centres the content block on the page. Layout is only known
  // by running it, so measure on a throwaway document first, then draw for
  // real at the offset that centres it (never closer to the top than the
  // design's own page padding).
  const measure = new jsPDF({ unit: "pt", format: "a4" });
  registerMoneyFont(measure);
  const contentHeight = renderInvoice(measure, view, 0);
  const top = Math.max(PAD_Y, (PAGE_H_PX - contentHeight) / 2);

  const doc = new jsPDF({ unit: "pt", format: "a4", compress: true });
  registerMoneyFont(doc);
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, 595.28, 841.89, "F");
  renderInvoice(doc, view, top);
  return doc.output("arraybuffer");
}

export type InvoiceParty = {
  gymName: string;
  timeZone: string;
  billingContact: string | null;
  addressLines: string[];
  phone: string | null;
  email: string | null;
};

/**
 * Who the invoice is billed to: the gym (name, address, contact details) and
 * the owner who actually paid, when we can name them. The owner is omitted
 * rather than guessed — an email-derived fallback like "Ikik790" has no place
 * on a document a customer reads, the same rule the receipt email follows.
 * Works with either the RLS-scoped client (the download routes) or the
 * service client (the receipt email, which has no signed-in user).
 */
export async function loadInvoiceParty(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  initiatedBy: string | null,
): Promise<InvoiceParty | null> {
  const { data: org } = await supabase
    .from("organizations")
    .select("name, default_timezone, address_line, city, state, postal_code, country, contact_phone, contact_email")
    .eq("id", organizationId)
    .maybeSingle();
  if (!org) return null;

  let owner: { email: string | null; first_name: string | null; last_name: string | null; phone_e164: string | null } | null = null;
  if (initiatedBy) {
    const { data } = await supabase
      .from("staff_memberships")
      .select("email, first_name, last_name, phone_e164")
      .eq("organization_id", organizationId)
      .eq("user_id", initiatedBy)
      .maybeSingle();
    owner = data;
  }

  const addressLines = [
    org.address_line,
    [org.city, org.state].filter(Boolean).join(", "),
    [org.postal_code, org.country].filter(Boolean).join(" "),
  ].filter((part): part is string => Boolean(part && part.trim().length > 0));

  return {
    gymName: org.name,
    timeZone: org.default_timezone,
    billingContact: owner ? realName({ firstName: owner.first_name, lastName: owner.last_name }) : null,
    addressLines,
    // The gym's own contact details first; the paying owner's as a fallback
    // so a gym that never filled Settings in still has a way to be reached.
    phone: org.contact_phone ?? owner?.phone_e164 ?? null,
    email: org.contact_email ?? owner?.email ?? null,
  };
}
