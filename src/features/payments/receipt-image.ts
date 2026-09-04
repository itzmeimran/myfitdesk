import type { ReceiptData } from "@/features/payments/receipt-data";

/**
 * Renders the branded receipt in ReceiptData as a downloadable/shareable
 * PNG, using nothing but the browser's own Canvas 2D API — deliberately no
 * new dependency (no headless-browser/PDF/screenshot library). This is
 * client-only: it touches `document`/`HTMLCanvasElement`, so it must only
 * ever be called from a "use client" component, never at build/SSR time.
 *
 * System font stack, not this app's webfonts (Archivo Black/Space
 * Grotesk) — next/font's generated family names aren't reliably
 * addressable from a canvas `font` string, and getting that wrong silently
 * falls back to a blurry default. This is the same stack the email
 * templates already standardized on for the same "render outside our own
 * CSS" reason (see src/features/email/templates.ts).
 */
const FONT_STACK = '-apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

const COLOR = {
  ink: "#1b1512",
  paper: "#f7f2ea",
  sand: "#ede4d6",
  line: "#e4dacb",
  mute: "#6f6259",
  mute2: "#8a7e73",
  mute3: "#b3a99d",
  accent: "#bf3b15",
  hi: "#f2c14e",
} as const;

const WIDTH = 680;
const PAD = 40;
const CONTENT_WIDTH = WIDTH - PAD * 2;
/** Backing-store multiplier for a crisp image regardless of the viewing
 * device's own pixel ratio — fixed rather than `window.devicePixelRatio`
 * so the exported file is consistently high-resolution (WhatsApp
 * recompresses images, so starting soft looks worse there than anywhere
 * else this could be viewed). */
const SCALE = 3;

type Align = "left" | "center" | "right";
type Mode = "measure" | "draw";

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Greedy word-wrap using the context's currently-set font. Falls back to a
 * hard character split for a single "word" wider than maxWidth (a very
 * long unbroken name/email) so it still doesn't overflow the canvas. */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];

  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
    while (ctx.measureText(current).width > maxWidth && current.length > 1) {
      let cut = current.length - 1;
      while (cut > 1 && ctx.measureText(current.slice(0, cut)).width > maxWidth) cut--;
      lines.push(current.slice(0, cut));
      current = current.slice(cut);
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Loads a gym's uploaded logo for drawing into the canvas. Resolves to
 * null (never rejects) on any failure — a missing file, a network error,
 * or a cross-origin load Canvas won't let us read back — so a broken logo
 * URL degrades to the initials monogram instead of failing the whole
 * receipt. `crossOrigin` is required for `canvas.toBlob()` to be able to
 * read the pixels back afterward; Supabase Storage's public buckets (the
 * gym-logos bucket included — see migration 0018) serve permissive CORS
 * headers, which is what makes this work in practice. */
function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** Draws `img` centered in a `size`×`size` square at (x, y), scaled down
 * (never up) to fit within `size - inset * 2` on its longer side —
 * standard "object-fit: contain" behavior, since a gym's uploaded logo can
 * be any aspect ratio and shouldn't be stretched or cropped. */
function drawContainedImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  size: number,
  inset: number,
) {
  const box = size - inset * 2;
  const scale = Math.min(1, box / img.width, box / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  ctx.drawImage(img, x + size / 2 - w / 2, y + size / 2 - h / 2, w, h);
}

/** Renders the same layout twice — once to measure the total height, once
 * to actually draw at that height — so the exported canvas is exactly as
 * tall as its content, never clipped or padded with dead space. Both
 * passes run the identical sequence of layout calls; only `mode` differs.
 * `logoImage` is only ever read in the draw pass (the header badge is a
 * fixed-size slot either way, so it can't affect the measured height). */
function renderLayout(
  ctx: CanvasRenderingContext2D,
  data: ReceiptData,
  mode: Mode,
  logoImage: HTMLImageElement | null,
): number {
  let y = 0;
  const centerX = WIDTH / 2;
  const draw = mode === "draw";

  function setFont(size: number, weight: number) {
    ctx.font = `${weight} ${size}px ${FONT_STACK}`;
  }

  function space(px: number) {
    y += px;
  }

  function divider(strong = false) {
    if (draw) {
      ctx.strokeStyle = COLOR.line;
      ctx.lineWidth = strong ? 2 : 1.5;
      ctx.beginPath();
      ctx.moveTo(PAD, y);
      ctx.lineTo(WIDTH - PAD, y);
      ctx.stroke();
    }
    y += strong ? 2 : 1.5;
  }

  function text(
    value: string,
    opts: { size: number; weight?: number; color?: string; align?: Align; maxWidth?: number; tracked?: boolean },
  ): void {
    const weight = opts.weight ?? 500;
    const color = opts.color ?? COLOR.ink;
    const align: Align = opts.align ?? "left";
    const maxWidth = opts.maxWidth ?? CONTENT_WIDTH;
    setFont(opts.size, weight);
    const rendered = opts.tracked ? value.toUpperCase().split("").join("  ") : value;
    const lines = wrapText(ctx, rendered, maxWidth);
    const lineHeight = opts.size * 1.34;
    if (draw) {
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.textBaseline = "alphabetic";
      const x = align === "center" ? centerX : align === "right" ? WIDTH - PAD : PAD;
      lines.forEach((line, i) => ctx.fillText(line, x, y + opts.size + i * lineHeight));
    }
    y += lines.length * lineHeight;
  }

  /** One "label / value" line — label left, value right, on a shared
   * baseline (the receipt's line-item convention: plan/method/instrument
   * rows). Wraps the value below the label if both can't fit on one line. */
  function row(label: string, value: string): void {
    setFont(13, 600);
    const labelWidth = ctx.measureText(label).width;
    setFont(13, 700);
    const valueWidth = ctx.measureText(value).width;
    const fitsOneLine = labelWidth + valueWidth + 24 <= CONTENT_WIDTH;

    if (draw) {
      ctx.textBaseline = "alphabetic";
      setFont(13, 600);
      ctx.fillStyle = COLOR.mute;
      ctx.textAlign = "left";
      ctx.fillText(label, PAD, y + 13);
      setFont(13, 700);
      ctx.fillStyle = COLOR.ink;
      ctx.textAlign = fitsOneLine ? "right" : "left";
      ctx.fillText(value, fitsOneLine ? WIDTH - PAD : PAD, y + (fitsOneLine ? 13 : 33));
    }
    y += fitsOneLine ? 13 * 1.6 : 13 * 1.6 + 20;
  }

  /** Stacked "label above / value below", left-aligned — used for Member
   * details, matching the reference receipt's layout for that section. */
  function stacked(label: string, value: string): void {
    text(label, { size: 10, weight: 700, color: COLOR.mute, tracked: true });
    space(4);
    text(value, { size: 16, weight: 700, color: COLOR.ink, maxWidth: CONTENT_WIDTH });
  }

  // ── Header: logo (or initials monogram), gym name, address ───────────
  space(PAD);
  const badgeSize = 64;
  if (draw) {
    if (logoImage) {
      ctx.fillStyle = COLOR.paper;
      roundRectPath(ctx, centerX - badgeSize / 2, y, badgeSize, badgeSize, 10);
      ctx.fill();
      ctx.strokeStyle = COLOR.ink;
      ctx.lineWidth = 1.5;
      roundRectPath(ctx, centerX - badgeSize / 2, y, badgeSize, badgeSize, 10);
      ctx.stroke();
      ctx.save();
      roundRectPath(ctx, centerX - badgeSize / 2, y, badgeSize, badgeSize, 10);
      ctx.clip();
      drawContainedImage(ctx, logoImage, centerX - badgeSize / 2, y, badgeSize, 7);
      ctx.restore();
    } else {
      ctx.fillStyle = COLOR.ink;
      roundRectPath(ctx, centerX - badgeSize / 2, y, badgeSize, badgeSize, 10);
      ctx.fill();
      setFont(22, 800);
      ctx.fillStyle = COLOR.hi;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(data.gym.initials, centerX, y + badgeSize / 2 + 1);
      ctx.textBaseline = "alphabetic";
    }
  }
  space(badgeSize + 20);

  text(data.gym.name, { size: 26, weight: 800, align: "center" });
  space(4);

  if (data.gym.addressLabel) {
    text(data.gym.addressLabel, { size: 12.5, color: COLOR.mute2, align: "center" });
    space(2);
  }

  space(18);
  text("Payment Receipt", { size: 12.5, weight: 800, color: COLOR.accent, align: "center", tracked: true });
  space(22);
  divider();
  space(20);

  // ── Meta: receipt no / date ───────────────────────────────────────────
  if (data.payment.invoiceNumber) {
    text(`Receipt No: ${data.payment.invoiceNumber}`, { size: 13.5, weight: 700 });
    space(8);
  }
  text(`Date: ${data.payment.dateLabel}`, { size: 13.5, weight: 500, color: COLOR.mute });

  space(24);
  divider();
  space(22);

  // ── Member details ────────────────────────────────────────────────────
  text("Member Details", { size: 11, weight: 800, color: COLOR.mute, tracked: true });
  space(16);
  stacked("Name", data.member.name || "Walk-in member");
  if (data.member.phoneDisplay) {
    space(16);
    stacked("Mobile", data.member.phoneDisplay);
  }

  space(24);
  divider();
  space(22);

  // ── Payment details ───────────────────────────────────────────────────
  text("Payment Details", { size: 11, weight: 800, color: COLOR.mute, tracked: true });
  space(16);
  row(data.payment.planName ?? data.payment.methodLabel, data.payment.amountLabel);
  space(4);
  row("Payment Method", data.payment.methodLabel);
  if (data.payment.instrument) {
    space(4);
    row("Instrument", data.payment.instrument);
  }
  if (data.payment.paidFrom) {
    space(4);
    row("Paid From", data.payment.paidFrom);
  }
  if (data.payment.reference) {
    space(4);
    row(data.payment.method === "upi" ? "UPI Ref" : "Reference", data.payment.reference);
  }
  if (data.payment.branchName) {
    space(4);
    row("Branch", data.payment.branchName);
  }
  if (data.payment.collectedByName) {
    space(4);
    row("Collected By", data.payment.collectedByName);
  }
  if (data.payment.covers) {
    space(4);
    row("Covers", data.payment.covers);
  }

  space(20);
  divider(true);
  space(22);

  // ── Total + status ────────────────────────────────────────────────────
  if (draw) {
    setFont(13, 800);
    ctx.fillStyle = COLOR.ink;
    ctx.textAlign = "left";
    ctx.fillText("TOTAL PAID", PAD, y + 20);
    setFont(28, 800);
    ctx.textAlign = "right";
    ctx.fillText(data.payment.amountLabel, WIDTH - PAD, y + 24);
  }
  space(38);
  space(20);

  const badgeLabel =
    data.payment.status === "succeeded"
      ? "✓ PAID"
      : data.payment.status === "pending_confirmation"
        ? "PENDING CONFIRMATION"
        : data.payment.status === "refunded"
          ? "REFUNDED"
          : "CANCELLED";
  const badgeColor = data.payment.status === "succeeded" ? COLOR.ink : COLOR.accent;
  const badgeTextColor = data.payment.status === "succeeded" ? COLOR.hi : COLOR.accent;

  setFont(13, 800);
  const badgeTextWidth = ctx.measureText(badgeLabel.split("").join("  ")).width;
  const badgeW = badgeTextWidth + 48;
  const badgeH = 38;
  if (draw) {
    if (data.payment.status === "succeeded") {
      ctx.fillStyle = badgeColor;
      roundRectPath(ctx, centerX - badgeW / 2, y, badgeW, badgeH, badgeH / 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = badgeColor;
      ctx.lineWidth = 1.5;
      roundRectPath(ctx, centerX - badgeW / 2, y, badgeW, badgeH, badgeH / 2);
      ctx.stroke();
    }
    ctx.fillStyle = badgeTextColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(badgeLabel.split("").join("  "), centerX, y + badgeH / 2 + 1);
    ctx.textBaseline = "alphabetic";
  }
  space(badgeH);

  space(28);
  divider();
  space(24);

  // ── Footer ─────────────────────────────────────────────────────────────
  text("Thank you for choosing us!", { size: 13, color: COLOR.mute, align: "center" });
  space(6);
  text(data.gym.name, { size: 15, weight: 800, align: "center" });

  const contact = [data.gym.contactPhone, data.gym.contactEmail].filter(Boolean).join("  ·  ");
  if (contact) {
    space(10);
    text(contact, { size: 11.5, color: COLOR.mute2, align: "center" });
  }

  space(22);
  text("Generated by MyFitDesk", { size: 9.5, color: COLOR.mute3, align: "center" });
  space(PAD);

  return y;
}

export type RenderedReceipt = { blob: Blob; width: number; height: number; filename: string };

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 40);
}

/** Renders the receipt to a high-resolution PNG blob, entirely client-side.
 * Throws on failure (canvas unsupported, toBlob rejection) — callers
 * should catch and show a clean message, never expose the raw error. */
export async function renderReceiptPng(data: ReceiptData): Promise<RenderedReceipt> {
  if (typeof document === "undefined") {
    throw new Error("Receipt image generation is only available in the browser.");
  }

  const logoImage = data.gym.logoUrl ? await loadImage(data.gym.logoUrl) : null;

  const measureCanvas = document.createElement("canvas");
  const measureCtx = measureCanvas.getContext("2d");
  if (!measureCtx) throw new Error("Canvas 2D context is unavailable.");
  const height = Math.ceil(renderLayout(measureCtx, data, "measure", logoImage));

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH * SCALE;
  canvas.height = height * SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context is unavailable.");
  ctx.scale(SCALE, SCALE);

  ctx.fillStyle = COLOR.paper;
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.strokeStyle = COLOR.ink;
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, WIDTH - 2, height - 2);

  renderLayout(ctx, data, "draw", logoImage);

  const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, "image/png", 0.95));
  if (!blob) throw new Error("Couldn't export the receipt image.");

  const namePart = slugify(data.member.name || "member");
  const refPart = slugify(data.payment.invoiceNumber ?? data.payment.dateShortLabel);
  return { blob, width: canvas.width, height: canvas.height, filename: `receipt-${namePart}-${refPart}.png` };
}
